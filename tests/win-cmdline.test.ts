import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { winCmdLine } from '../src/runner.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const SHIM = join(FIXTURES, 'fakecli.cmd');

describe('winCmdLine — โครงสร้างสตริง', () => {
  it('ห่อทั้ง bin และทุก arg ด้วยอัญประกาศที่ caret-escape แล้ว', () => {
    expect(winCmdLine(String.raw`C:\bin\claude.cmd`, ['-p', 'hi'])).toBe(
      String.raw`^"C:\bin\claude.cmd^" ^"-p^" ^"hi^"`,
    );
  });

  it('escape อัญประกาศที่อยู่ข้างในให้รอดถึงปลายทาง', () => {
    expect(winCmdLine('x.cmd', ['say "hi"'])).toBe(String.raw`^"x.cmd^" ^"say \^"hi\^"^"`);
  });

  it('เบิ้ล backslash ท้ายสุดก่อนปิดอัญประกาศ', () => {
    expect(winCmdLine('x.cmd', ['C:\\path\\'])).toBe(String.raw`^"x.cmd^" ^"C:\path\\^"`);
  });

  it('caret-escape metacharacter ของ cmd.exe', () => {
    expect(winCmdLine('x.cmd', ['a & b | c'])).toBe(String.raw`^"x.cmd^" ^"a ^& b ^| c^"`);
    expect(winCmdLine('x.cmd', ['x < y > z'])).toBe(String.raw`^"x.cmd^" ^"x ^< y ^> z^"`);
    expect(winCmdLine('x.cmd', ['f(x)!'])).toBe(String.raw`^"x.cmd^" ^"f^(x^)^!^"`);
    expect(winCmdLine('x.cmd', ['a^b'])).toBe(String.raw`^"x.cmd^" ^"a^^b^"`);
  });

  it('กัน cmd.exe ขยาย %VAR% ด้วยการแทรก caret หลัง %', () => {
    expect(winCmdLine('x.cmd', ['%PATH%'])).toBe(String.raw`^"x.cmd^" ^"%^PATH%^"`);
  });

  it('ปล่อย % ที่ไม่ใช่ชื่อตัวแปรไว้ตามเดิม', () => {
    expect(winCmdLine('x.cmd', ['100% ok'])).toBe(String.raw`^"x.cmd^" ^"100% ok^"`);
  });

  it('arg ว่างต้องไม่หายไป — ต้องกลายเป็น token ว่างที่มีอัญประกาศ', () => {
    expect(winCmdLine('x.cmd', [''])).toBe(String.raw`^"x.cmd^" ^"^"`);
  });
});

/**
 * เทสต์ตัวจริงที่พิสูจน์ว่า quoting ใช้ได้ — ยิงผ่าน cmd.exe เข้า .cmd shim
 * ที่ forward %* ต่อให้ node แล้วเทียบ argv ที่ได้กับค่าที่ส่งไป byte-for-byte
 */
function roundTrip(args: string[]): Promise<string[]> {
  const line = winCmdLine(SHIM, args);
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', line], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsVerbatimArguments: true,
      windowsHide: true,
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => err.push(d));
    child.on('error', reject);
    child.on('close', () => {
      const raw = Buffer.concat(out).toString('utf8');
      try {
        resolve(JSON.parse(raw).argv);
      } catch {
        reject(new Error(`stdout ไม่ใช่ JSON: ${JSON.stringify(raw)} / stderr: ${Buffer.concat(err).toString('utf8')}`));
      }
    });
  });
}

describe.skipIf(process.platform !== 'win32')('winCmdLine — round-trip ผ่าน cmd.exe จริง', () => {
  const CASES: Record<string, string> = {
    'ข้อความธรรมดามีช่องว่าง': 'hello world',
    'ภาษาไทยยาว': 'เปรียบเทียบ REST vs GraphQL vs gRPC สำหรับงาน backend ปี 2026',
    'อัญประกาศซ้อน': 'เขา said "hello" ok',
    'ampersand กับ pipe': 'a & b | c',
    'เครื่องหมายน้อยกว่า/มากกว่า': 'x < y > z',
    caret: 'a^b',
    วงเล็บ: 'f(x) และ (y)',
    'เครื่องหมายอัศเจรีย์': 'ว้าว! ดีมาก',
    'เปอร์เซ็นต์ธรรมดา': 'เพิ่ม 100% แล้ว',
    'ชื่อ env var': 'ค่า %PATH% นี้',
    'env var อีกตัว': 'a %USERNAME% b',
    backslash: String.raw`C:\path\to\file`,
    'ลงท้ายด้วย backslash': 'ends with backslash\\',
    ปนกันหมด: 'ทำ "auth" & rate-limit (100%) <ด่วน> ที่ C:\\tmp\\',
  };

  for (const [name, input] of Object.entries(CASES)) {
    it(`ส่ง ${name} ถึงปลายทางครบถ้วน`, async () => {
      await expect(roundTrip([input])).resolves.toEqual([input]);
    });
  }

  it('ส่งหลาย arg แยกกันถูกต้อง ไม่รวมร่างกัน', async () => {
    await expect(roundTrip(['-p', 'สวัสดี ชาวโลก', '--output-format', 'json'])).resolves.toEqual([
      '-p',
      'สวัสดี ชาวโลก',
      '--output-format',
      'json',
    ]);
  });
});
