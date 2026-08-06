import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  AGENTS,
  MAX_CMDLINE_PROMPT_CHARS,
  MAX_PROMPT_CHARS,
  askAgent,
  buildCmd,
  cmdline,
  sanitizePrompt,
} from '../src/agents.ts';
import { runCLI, type RunResult } from '../src/runner.ts';
import { WORKERS, type AgentKey } from '../src/types.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const SHIM = join(FIXTURES, 'fakecli.cmd');
const cli = (f: string) => readFileSync(join(FIXTURES, 'cli', f), 'utf8');

/** runner ปลอมที่ป้อน output จริงที่บันทึกไว้ — ไม่ต้องยิง CLI ที่เสียเงินทุกครั้งที่เทสต์ */
function replay(stdout: string, over: Partial<RunResult> = {}) {
  const calls: Array<{ cmd: string; args: string[] }> = [];
  const run = async (cmd: string, args: string[]): Promise<RunResult> => {
    calls.push({ cmd, args });
    return { ok: true, stdout, stderr: '', code: 0, ms: 1234, ...over };
  };
  return { run, calls };
}

describe('sanitizePrompt', () => {
  it('แทน newline ด้วยช่องว่าง — กัน cmd.exe ตีบรรทัดที่เหลือเป็นคำสั่งใหม่', () => {
    expect(sanitizePrompt('บรรทัดหนึ่ง\ndir\nบรรทัดสาม')).toBe('บรรทัดหนึ่ง dir บรรทัดสาม');
    expect(sanitizePrompt('a\r\nb')).toBe('a b');
  });

  it('ตัดอักขระควบคุมอื่นทิ้ง', () => {
    expect(sanitizePrompt(`a${String.fromCharCode(0)}${String.fromCharCode(7)}b`)).toBe('ab');
  });

  it('ยุบช่องว่างซ้ำและตัดหัวท้าย', () => {
    expect(sanitizePrompt('  ถาม\t\t  อะไร  ')).toBe('ถาม อะไร');
  });

  it('เก็บอักขระพิเศษที่ winCmdLine จัดการได้อยู่แล้วไว้ตามเดิม', () => {
    const s = 'ทำ "auth" & rate-limit (100%) <ด่วน> ที่ C:\\tmp';
    expect(sanitizePrompt(s)).toBe(s);
  });

  it('ตัดความยาวที่เกินเพดานเริ่มต้น (สำหรับโจทย์ที่ผู้ใช้พิมพ์)', () => {
    const long = 'ก'.repeat(MAX_PROMPT_CHARS + 500);
    expect(sanitizePrompt(long).length).toBe(MAX_PROMPT_CHARS);
  });

  it('กำหนดเพดานเองได้ — prompt ที่ระบบประกอบเองยาวกว่าโจทย์ผู้ใช้มาก', () => {
    const long = 'ก'.repeat(5000);
    expect(sanitizePrompt(long, 5000).length).toBe(5000);
  });
});

describe('เพดานความยาวบรรทัดคำสั่ง', () => {
  it('buildCmd ไม่เอาเพดานของโจทย์ผู้ใช้มาตัด prompt ที่ระบบประกอบเอง', () => {
    // prompt สังเคราะห์ = คำสั่ง + finding ของ worker ทั้ง 3 — ยาวเกิน 2,000 เป็นเรื่องปกติ
    const composed = 'ก'.repeat(4000);
    expect(buildCmd('maestro', composed).args[1]!.length).toBe(4000);
  });

  it('แต่ยังตัดที่เพดานจริงของ cmd.exe เพื่อไม่ให้คำสั่งยาวจนรันไม่ได้', () => {
    const huge = 'ก'.repeat(MAX_CMDLINE_PROMPT_CHARS + 5000);
    expect(buildCmd('maestro', huge).args[1]!.length).toBe(MAX_CMDLINE_PROMPT_CHARS);
  });

  it('เพดานต้องต่ำกว่าขีด 8,191 ของ cmd.exe พร้อมเผื่อที่ให้ flag และ escape', () => {
    expect(MAX_CMDLINE_PROMPT_CHARS).toBeLessThan(8000);
  });
});

describe('buildCmd — argv จริงของแต่ละเจ้า', () => {
  it('Maestro ใช้ claude -p ... --output-format json', () => {
    expect(buildCmd('maestro', 'โจทย์')).toEqual({
      cmd: 'claude',
      args: ['-p', 'โจทย์', '--output-format', 'json'],
    });
  });

  it('Presto ใช้ codex exec --json --skip-git-repo-check', () => {
    expect(buildCmd('presto', 'งาน')).toEqual({
      cmd: 'codex',
      args: ['exec', '--json', '--skip-git-repo-check', 'งาน'],
    });
  });

  it('Cadenza ใช้ opencode run', () => {
    expect(buildCmd('cadenza', 'งาน')).toEqual({ cmd: 'opencode', args: ['run', 'งาน'] });
  });

  it('Tutti ใช้ agy --print', () => {
    expect(buildCmd('tutti', 'งาน')).toEqual({ cmd: 'agy', args: ['--print', 'งาน'] });
  });

  it('sanitize prompt ก่อนเสมอ', () => {
    expect(buildCmd('maestro', 'ถาม\ndir').args[1]).toBe('ถาม dir');
  });
});

describe('cmdline — ข้อความคำสั่งที่โชว์บนการ์ด', () => {
  it('ครอบอาร์กิวเมนต์ที่มีช่องว่างด้วยอัญประกาศ', () => {
    expect(cmdline('cadenza', 'ออกแบบ auth')).toBe('opencode run "ออกแบบ auth"');
  });

  it('ย่อ prompt ที่ยาวเกินให้พอดีการ์ด', () => {
    const shown = cmdline('maestro', 'ก'.repeat(300));
    expect(shown.length).toBeLessThan(160);
    expect(shown).toContain('…');
  });
});

describe('AGENTS — ข้อมูลตัวละคร', () => {
  it('มีครบ 4 ตัวและผูก CLI ถูกตามที่ออกแบบไว้', () => {
    expect(Object.keys(AGENTS).sort()).toEqual(['cadenza', 'maestro', 'presto', 'tutti']);
    expect(AGENTS.maestro.cli).toBe('claude');
    expect(AGENTS.presto.cli).toBe('codex');
    expect(AGENTS.cadenza.cli).toBe('opencode');
    expect(AGENTS.tutti.cli).toBe('agy');
  });

  it('worker ทุกตัวมีสีและคลาส RPG ของตัวเอง', () => {
    for (const w of WORKERS) {
      expect(AGENTS[w].colorVar).toMatch(/^--/);
      expect(AGENTS[w].rpgClass.length).toBeGreaterThan(0);
    }
  });
});

describe('askAgent — ปั้นทุก CLI ให้เป็น AgentAnswer รูปเดียวกัน', () => {
  it('Maestro: ได้ text กับ cost จาก output จริงของ claude', async () => {
    const { run } = replay(cli('claude.out.txt'));
    const a = await askAgent('maestro', 'ถาม', { run });
    expect(a).toMatchObject({ ok: true, text: 'pong' });
    expect(a.cost).toBeCloseTo(0.0975995, 7);
  });

  it('Presto: แกะ JSONL จริงของ codex ได้', async () => {
    const { run } = replay(cli('codex.out.txt'));
    await expect(askAgent('presto', 'ถาม', { run })).resolves.toMatchObject({
      ok: true,
      text: 'pong',
    });
  });

  it('Cadenza: text ล้วนถูกถอดสีแล้ว', async () => {
    const ESC = String.fromCharCode(27);
    const { run } = replay(`${ESC}[36mคำตอบจาก opencode${ESC}[0m\n`);
    await expect(askAgent('cadenza', 'ถาม', { run })).resolves.toMatchObject({
      ok: true,
      text: 'คำตอบจาก opencode',
    });
  });

  it('ส่ง prompt ที่ sanitize แล้วเข้า runner ไม่ใช่ตัวดิบ', async () => {
    const { run, calls } = replay(cli('codex.out.txt'));
    await askAgent('presto', 'ถาม\ndir', { run });
    expect(calls[0]!.args).toContain('ถาม dir');
  });

  it('ส่งต่อ ms ที่ runner วัดได้', async () => {
    const { run } = replay(cli('claude.out.txt'));
    expect((await askAgent('maestro', 'ถาม', { run })).ms).toBe(1234);
  });

  it('CLI ไม่ได้ติดตั้ง → ok=false พร้อมบอกสาเหตุ ไม่ throw', async () => {
    const { run } = replay('', { ok: false, code: null, error: 'not_installed' });
    await expect(askAgent('tutti', 'ถาม', { run })).resolves.toMatchObject({
      ok: false,
      error: 'not_installed',
    });
  });

  it('CLI crash → เก็บ stderr ไว้เป็นสาเหตุให้คนอ่านรู้เรื่อง', async () => {
    const { run } = replay('', { ok: false, code: 3, stderr: 'panic(main thread): Segmentation fault' });
    const a = await askAgent('cadenza', 'ถาม', { run });
    expect(a.ok).toBe(false);
    expect(a.error).toContain('Segmentation fault');
  });

  it('timeout → ok=false พร้อม error timeout', async () => {
    const { run } = replay('', { ok: false, code: null, error: 'timeout' });
    await expect(askAgent('presto', 'ถาม', { run })).resolves.toMatchObject({
      ok: false,
      error: 'timeout',
    });
  });
});

describe.skipIf(process.platform !== 'win32')('askAgent — ความปลอดภัยผ่าน cmd.exe จริง', () => {
  it('prompt ที่มี newline ต้องไม่ทำให้คำสั่งอื่นหลุดไปรัน', async () => {
    // ถ้าไม่ sanitize: cmd.exe จะตัดที่ newline แล้วรัน `echo INJECTED` เป็นคำสั่งใหม่
    const evil = 'คำถามปกติ\necho INJECTED';
    const r = await runCLI(SHIM, ['-p', sanitizePrompt(evil)], { timeoutMs: 20_000 });
    expect(r.ok).toBe(true);
    expect(JSON.parse(r.stdout).argv).toEqual(['-p', 'คำถามปกติ echo INJECTED']);
    expect(r.stdout).not.toContain('INJECTED\r\n');
  }, 20_000);
});
