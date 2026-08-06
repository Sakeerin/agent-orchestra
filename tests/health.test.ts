import { describe, it, expect, beforeEach } from 'vitest';

import { clearHealthCache, probeAgent, probeAll } from '../src/health.ts';
import type { RunResult } from '../src/runner.ts';
import type { AgentKey } from '../src/types.ts';

function fakeRun(byCmd: Record<string, Partial<RunResult>>) {
  const calls: string[] = [];
  const run = async (cmd: string): Promise<RunResult> => {
    calls.push(cmd);
    const base: RunResult = { ok: true, stdout: '1.0.0', stderr: '', code: 0, ms: 10 };
    return { ...base, ...(byCmd[cmd] ?? {}) };
  };
  return { run, calls };
}

beforeEach(() => clearHealthCache());

describe('probeAgent — จำแนกสถานะ CLI', () => {
  it("exit 0 → 'ok'", async () => {
    const { run } = fakeRun({});
    await expect(probeAgent('maestro', { run })).resolves.toMatchObject({
      status: 'ok',
      cli: 'claude',
    });
  });

  it("resolveBin ไม่เจอ → 'missing'", async () => {
    const { run } = fakeRun({ agy: { ok: false, code: null, error: 'not_installed' } });
    const e = await probeAgent('tutti', { run });
    expect(e.status).toBe('missing');
    expect(e.detail).toContain('agy');
  });

  it("stderr มี Bun panic / Segmentation fault → 'broken'", async () => {
    const { run } = fakeRun({
      opencode: {
        ok: false,
        code: 3,
        stderr: 'panic(main thread): Segmentation fault at address 0x7FF',
      },
    });
    const e = await probeAgent('cadenza', { run });
    expect(e.status).toBe('broken');
    expect(e.detail).toContain('Segmentation fault');
  });

  it("stderr บอกว่ายังไม่ได้ login → 'unauthenticated'", async () => {
    const { run } = fakeRun({
      claude: { ok: false, code: 1, stderr: 'Error: Not logged in. Run `claude login` first.' },
    });
    await expect(probeAgent('maestro', { run })).resolves.toMatchObject({
      status: 'unauthenticated',
    });
  });

  it("probe แล้วค้างจน timeout → 'broken' ไม่ใช่ 'ok'", async () => {
    const { run } = fakeRun({ codex: { ok: false, code: null, error: 'timeout' } });
    const e = await probeAgent('presto', { run });
    expect(e.status).toBe('broken');
    expect(e.detail).toContain('timeout');
  });

  it("exit ไม่เป็นศูนย์แบบไม่มี pattern ที่รู้จัก → 'broken'", async () => {
    const { run } = fakeRun({ codex: { ok: false, code: 127, stderr: 'อะไรไม่รู้' } });
    await expect(probeAgent('presto', { run })).resolves.toMatchObject({ status: 'broken' });
  });
});

describe('probeAll', () => {
  it('รายงานครบทั้ง 4 ตัวพร้อมกัน', async () => {
    const { run } = fakeRun({
      opencode: { ok: false, code: 3, stderr: 'panic(main thread): Segmentation fault' },
      agy: { ok: false, code: null, error: 'not_installed' },
    });
    const report = await probeAll({ run });
    expect(report.maestro.status).toBe('ok');
    expect(report.presto.status).toBe('ok');
    expect(report.cadenza.status).toBe('broken');
    expect(report.tutti.status).toBe('missing');
  });

  it('จำผลไว้ ไม่ probe ซ้ำทุกครั้งที่ถาม', async () => {
    const { run, calls } = fakeRun({});
    await probeAll({ run });
    await probeAll({ run });
    expect(calls.length).toBe(4);
  });

  it('force=true บังคับ probe ใหม่ — ใช้ตอนผู้ใช้เพิ่งติดตั้ง CLI เพิ่ม', async () => {
    const { run, calls } = fakeRun({});
    await probeAll({ run });
    await probeAll({ run, force: true });
    expect(calls.length).toBe(8);
  });
});

describe('probeAll — ยิง CLI จริงบนเครื่องนี้', () => {
  it('คืนสถานะที่ถูกต้องตามชนิดให้ครบทุกตัว', async () => {
    const valid = ['ok', 'missing', 'broken', 'unauthenticated'];
    const report = await probeAll({ timeoutMs: 30_000 });
    for (const key of Object.keys(report) as AgentKey[]) {
      expect(valid, `${key} = ${report[key].status}`).toContain(report[key].status);
      expect(report[key].cli.length).toBeGreaterThan(0);
    }
  }, 90_000);
});
