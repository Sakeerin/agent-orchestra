import { describe, it, expect } from 'vitest';
import { execSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { runCLI } from '../src/runner.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const EMIT = join(FIXTURES, 'emit.cjs');
const SHIM = join(FIXTURES, 'fakecli.cmd');
const HANG_SHIM = join(FIXTURES, 'hangcli.cmd');
const NO_HANG = join(FIXTURES, 'no-hang.ts');

describe('runCLI — เก็บ output', () => {
  it('คืน stdout ที่ถอดเป็น UTF-8 ถูกต้อง', async () => {
    const r = await runCLI('node', [EMIT]);
    expect(r.ok).toBe(true);
    expect(r.stdout).toBe('สวัสดี ชาวโลก');
  });

  it('ข้อความไทยยาวข้ามหลาย chunk ต้องไม่ขาดกลาง', async () => {
    const expected = 'กขคงจฉชซฌญฎฏฐฑฒณ'.repeat(20000);
    const r = await runCLI('node', [EMIT, 'thai-big']);
    expect(r.stdout.length).toBe(expected.length);
    expect(r.stdout).toBe(expected);
    // ตัวชี้ขาด: ถ้า decode ทีละ chunk จะโผล่ replacement character
    expect(r.stdout).not.toContain('�');
  });

  it('บันทึกเวลาที่ใช้ไว้ใน ms', async () => {
    const r = await runCLI('node', [EMIT]);
    expect(r.ms).toBeGreaterThan(0);
  });
});

describe('runCLI — สถานะและข้อผิดพลาด', () => {
  it('ok=true และ code=0 เมื่อคำสั่งสำเร็จ', async () => {
    const r = await runCLI('node', [EMIT]);
    expect(r).toMatchObject({ ok: true, code: 0 });
  });

  it('ok=false พร้อม exit code จริง และเก็บ stderr เมื่อคำสั่งล้มเหลว', async () => {
    const r = await runCLI('node', [EMIT, 'fail']);
    expect(r.ok).toBe(false);
    expect(r.code).toBe(3);
    expect(r.stderr).toContain('พังแล้วจ้า');
  });

  it("คืน error 'not_installed' แทนที่จะ throw เมื่อไม่มีคำสั่งนั้น", async () => {
    const r = await runCLI('definitely-not-a-real-command-xyz123', ['--version']);
    expect(r).toMatchObject({ ok: false, error: 'not_installed', stdout: '' });
  });

  it('ไม่ throw เมื่อ spawn ไฟล์ที่รันไม่ได้ — คืน ok=false เฉย ๆ', async () => {
    const r = await runCLI(join(process.cwd(), 'package.json'), []);
    expect(r.ok).toBe(false);
  });
});

describe('runCLI — ยกเลิกงาน', () => {
  it("ฆ่า process แล้วคืน error 'timeout' เมื่อเกินเวลา", async () => {
    const r = await runCLI('node', [EMIT, 'hang'], { timeoutMs: 800 });
    expect(r).toMatchObject({ ok: false, error: 'timeout' });
  }, 15_000);

  it('หยุดงานได้ทันทีเมื่อ AbortSignal ถูกยิง', async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 300);
    const r = await runCLI('node', [EMIT, 'hang'], { signal: ac.signal, timeoutMs: 60_000 });
    expect(r.ok).toBe(false);
    expect(r.error).toBe('aborted');
  }, 15_000);

  it('ไม่ spawn เลยถ้า signal ถูก abort มาก่อนแล้ว (เช่น client ปิดแท็บก่อนงานเริ่ม)', async () => {
    const r = await runCLI('node', [EMIT, 'hang'], { signal: AbortSignal.abort() });
    expect(r).toMatchObject({ ok: false, error: 'aborted' });
  });

  it('เคลียร์ timer หลังงานจบ — โปรเซสต้องไม่ค้างรอจน timeout', async () => {
    const started = Date.now();
    const code = await new Promise<number | null>((res, rej) => {
      const c = spawn('npx', ['tsx', NO_HANG], {
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: process.platform === 'win32',
      });
      c.on('error', rej);
      c.on('close', res);
    });
    expect(code).toBe(0);
    // timeout ที่ตั้งไว้คือ 180 วินาที — ถ้าไม่ clear จะไม่มีทางจบใน 30 วินาที
    expect(Date.now() - started).toBeLessThan(30_000);
  }, 45_000);
});

describe.skipIf(process.platform !== 'win32')('runCLI — .cmd shim บน Windows', () => {
  it('รัน .cmd shim ได้ และส่ง arg ภาษาไทยที่มีอักขระพิเศษถึงปลายทางครบ', async () => {
    const tricky = 'ทำ "auth" & rate-limit (100%) <ด่วน>';
    const r = await runCLI(SHIM, ['-p', tricky]);
    expect(r.ok).toBe(true);
    expect(JSON.parse(r.stdout).argv).toEqual(['-p', tricky]);
  }, 20_000);

  /**
   * เส้นทาง .cmd จะเป็น cmd.exe → node ซ้อนกันสองชั้น
   * ถ้า kill แค่ cmd.exe ตัว node ข้างในจะกลายเป็น orphan รันค้างกินเครื่องต่อ
   */
  it('timeout ต้องฆ่าโปรเซสลูกหลานให้ครบ ไม่เหลือ orphan', async () => {
    // ติดแท็กเฉพาะของเทสต์นี้ — vitest รันหลายไฟล์พร้อมกัน ถ้านับรวมจะไปชนกับ abort-chain.test.ts
    const countHangers = () =>
      Number(
        execSync(
          'powershell -NoProfile -Command "@(Get-CimInstance Win32_Process -Filter ' +
            '\\"Name=\'node.exe\'\\" | Where-Object { $_.CommandLine -like \'*emit.cjs*hang*runclitag*\' }).Count"',
        )
          .toString()
          .trim(),
      );

    const before = countHangers();
    const r = await runCLI(HANG_SHIM, ['runclitag'], { timeoutMs: 1500 });
    expect(r.error).toBe('timeout');

    await new Promise((s) => setTimeout(s, 2000));
    expect(countHangers()).toBe(before);
  }, 60_000);
});
