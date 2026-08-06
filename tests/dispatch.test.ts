import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { askOrMock, allowMock } from '../src/dispatch.ts';
import { clearHealthCache } from '../src/health.ts';
import type { RunResult } from '../src/runner.ts';

const CLI_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'cli');
const codexOut = readFileSync(join(CLI_DIR, 'codex.out.txt'), 'utf8');

const OK: RunResult = { ok: true, stdout: '', stderr: '', code: 0, ms: 5 };

/** runner ปลอมที่ตอบต่างกันระหว่างตอน probe (--version) กับตอนทำงานจริง */
function scripted(opts: { probe: Partial<RunResult>; work?: Partial<RunResult> }) {
  const calls: Array<{ cmd: string; args: string[] }> = [];
  const run = async (cmd: string, args: string[]): Promise<RunResult> => {
    calls.push({ cmd, args });
    const isProbe = args.length === 1 && args[0] === '--version';
    return { ...OK, ...(isProbe ? opts.probe : (opts.work ?? {})) };
  };
  return { run, calls };
}

const workCalls = (calls: Array<{ args: string[] }>) =>
  calls.filter((c) => !(c.args.length === 1 && c.args[0] === '--version'));

beforeEach(() => clearHealthCache());

describe('askOrMock — CLI ใช้งานได้', () => {
  it('เรียกของจริง และผลลัพธ์ต้องไม่ติดธง mock', async () => {
    const { run, calls } = scripted({ probe: { stdout: 'codex-cli 0.144.3' }, work: { stdout: codexOut } });
    const a = await askOrMock('presto', 'โจทย์', { run });
    expect(a).toMatchObject({ ok: true, text: 'pong' });
    expect(a.mock).toBeUndefined();
    expect(workCalls(calls).length).toBe(1);
  });
});

describe('askOrMock — CLI พัง แล้วอนุญาตให้ mock', () => {
  const broken = { ok: false, code: 3, stderr: 'panic(main thread): Segmentation fault' };

  it('คืนผล mock แทน โดยไม่เสียเวลา spawn ตัวจริง', async () => {
    const { run, calls } = scripted({ probe: broken });
    const a = await askOrMock('cadenza', 'โจทย์', { run, mock: true, delay: false });
    expect(a.mock).toBe(true);
    expect(a.ok).toBe(true);
    expect(workCalls(calls).length).toBe(0);
  });

  it('แนบเหตุผลจาก health มาด้วย เพื่อให้ UI ทำ tooltip ได้', async () => {
    const { run } = scripted({ probe: broken });
    const a = await askOrMock('cadenza', 'โจทย์', { run, mock: true, delay: false });
    expect(a.error).toContain('Segmentation fault');
  });

  it('CLI ที่ไม่ได้ติดตั้งก็ตกไป mock เหมือนกัน', async () => {
    const { run } = scripted({ probe: { ok: false, code: null, error: 'not_installed' } });
    const a = await askOrMock('tutti', 'โจทย์', { run, mock: true, delay: false });
    expect(a.mock).toBe(true);
    expect(a.error).toContain('agy');
  });
});

describe('askOrMock — CLI พัง แต่ห้าม mock', () => {
  it('คืน ok=false พร้อมเหตุผล ไม่ mock และไม่ spawn ทิ้งเปล่า', async () => {
    const { run, calls } = scripted({ probe: { ok: false, code: null, error: 'not_installed' } });
    const a = await askOrMock('tutti', 'โจทย์', { run, mock: false });
    expect(a.ok).toBe(false);
    expect(a.mock).toBeUndefined();
    expect(a.error).toContain('agy');
    expect(workCalls(calls).length).toBe(0);
  });
});

describe('allowMock — อ่านค่าจาก env', () => {
  it('เปิดเป็นค่าเริ่มต้นเมื่อไม่ได้ตั้งค่า', () => {
    expect(allowMock({})).toBe(true);
  });

  it("ปิดเมื่อ ALLOW_MOCK='false'", () => {
    expect(allowMock({ ALLOW_MOCK: 'false' })).toBe(false);
  });

  it("เปิดเมื่อ ALLOW_MOCK='true'", () => {
    expect(allowMock({ ALLOW_MOCK: 'true' })).toBe(true);
  });
});
