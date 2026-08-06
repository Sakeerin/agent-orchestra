import { describe, it, expect, afterEach } from 'vitest';
import { execSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { createApp } from '../src/app.ts';
import { runCLI } from '../src/runner.ts';

/**
 * เกณฑ์ผ่าน P5 — พิสูจน์สายโซ่ทั้งเส้น:
 *   client ตัดการเชื่อมต่อ → req 'close' → sse abort → runCLI → killTree → CLI ตายจริง
 *
 * ใช้ fixture `hangcli.cmd` (cmd.exe → node emit.cjs hang) แทน CLI จริง เพื่อ
 *   1. ไม่ไปฆ่า process ของ claude/codex ตัวจริงที่อาจรันอยู่บนเครื่อง
 *   2. ได้เส้นทางเดียวกันเป๊ะ — .cmd shim ที่มี node ซ้อนอยู่ข้างใน
 */

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const HANG_SHIM = join(FIXTURES, 'hangcli.cmd');

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

/**
 * นับเฉพาะ process ที่ติดแท็กของเทสต์นี้ — vitest รันหลายไฟล์พร้อมกัน
 * ถ้านับ `emit.cjs hang` แบบรวม ๆ จะไปชนกับเทสต์ orphan ใน run-cli.test.ts
 */
function countTagged(tag: string): number {
  return Number(
    execSync(
      'powershell -NoProfile -Command "@(Get-CimInstance Win32_Process -Filter ' +
        `\\"Name='node.exe'\\" | Where-Object { $_.CommandLine -like '*emit.cjs*hang*${tag}*' }).Count"`,
    )
      .toString()
      .trim(),
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(process.platform !== 'win32')('เกณฑ์ผ่าน P5 — ยกเลิกแล้วต้องไม่เหลือ process ค้าง', () => {
  it('ปิดการเชื่อมต่อกลางคัน → CLI ที่กำลังรันต้องถูกฆ่าจนหมด', async () => {
    const TAG = 'aborttag';
    const baseline = countTagged(TAG);

    // pipeline ปลอมที่รัน CLI ค้างจริง ๆ แล้วรอ abort — จำลองงานที่ยังทำไม่เสร็จ
    const base = await new Promise<string>((resolve) => {
      const app = createApp({
        pipeline: async (_q, emit, deps) => {
          emit({ type: 'phase', phase: 'work' });
          await runCLI(HANG_SHIM, [TAG], {
            timeoutMs: 120_000,
            ...(deps.signal ? { signal: deps.signal } : {}),
          });
        },
      });
      const s = app.listen(0, '127.0.0.1', () => {
        servers.push(s);
        resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
      });
    });

    const ac = new AbortController();
    const res = await fetch(`${base}/api/run?q=ทดสอบ`, { signal: ac.signal });
    // อ่านหนึ่ง chunk เพื่อให้แน่ใจว่า pipeline เริ่มแล้วจริง
    await res.body!.getReader().read();

    await sleep(1200); // ให้ cmd.exe ได้ spawn node ลูกเสร็จก่อน
    expect(countTagged(TAG), 'process ต้องขึ้นมาจริงก่อนถึงจะทดสอบการฆ่าได้').toBeGreaterThan(
      baseline,
    );

    ac.abort();

    // killTree ยิงแบบ async — เผื่อเวลาให้ taskkill ทำงาน
    await sleep(3000);
    expect(countTagged(TAG)).toBe(baseline);
  }, 60_000);

  it('งานจบเองตามปกติก็ต้องไม่ทิ้ง process ค้างเช่นกัน', async () => {
    const TAG = 'normaltag';
    const baseline = countTagged(TAG);

    const base = await new Promise<string>((resolve) => {
      const app = createApp({
        pipeline: async (_q, emit, deps) => {
          emit({ type: 'phase', phase: 'work' });
          // timeout สั้น — ให้ runCLI ฆ่าเองแล้วจบงานตามปกติ
          await runCLI(HANG_SHIM, [TAG], {
            timeoutMs: 1500,
            ...(deps.signal ? { signal: deps.signal } : {}),
          });
          emit({ type: 'done' });
        },
      });
      const s = app.listen(0, '127.0.0.1', () => {
        servers.push(s);
        resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
      });
    });

    const res = await fetch(`${base}/api/run?q=ทดสอบ`);
    await res.text(); // อ่านจนจบ stream

    await sleep(2500);
    expect(countTagged(TAG)).toBe(baseline);
  }, 60_000);
});
