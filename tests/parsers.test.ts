import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { parseClaudeJson, parseCodex, parsePlainText } from '../src/parsers.ts';

const CLI_FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'cli');
const fixture = (f: string) => readFileSync(join(CLI_FIXTURES, f), 'utf8');

describe('parseClaudeJson — output จริงของ claude --output-format json', () => {
  it('ดึง result กับ total_cost_usd จาก output จริงได้', () => {
    const r = parseClaudeJson(fixture('claude.out.txt'));
    expect(r.ok).toBe(true);
    expect(r.text).toBe('pong');
    expect(r.cost).toBeCloseTo(0.0975995, 7);
  });

  it('ตัดช่องว่างหัวท้ายของ result ออก', () => {
    expect(parseClaudeJson('{"result":"  พร้อม  ","total_cost_usd":0.1}').text).toBe('พร้อม');
  });

  it('ok=false เมื่อ is_error เป็น true แม้ JSON จะแกะได้', () => {
    const r = parseClaudeJson('{"result":"พัง","is_error":true,"total_cost_usd":0.02}');
    expect(r.ok).toBe(false);
    expect(r.cost).toBeCloseTo(0.02, 7);
  });

  it('cost เป็น 0 เมื่อ CLI ไม่ได้ส่ง total_cost_usd มา', () => {
    expect(parseClaudeJson('{"result":"ok"}').cost).toBe(0);
  });

  it('ไม่ throw เมื่อ stdout ไม่ใช่ JSON — คืน ok=false พร้อมเก็บต้นฉบับไว้ debug', () => {
    const r = parseClaudeJson('Error: not logged in');
    expect(r.ok).toBe(false);
    expect(r.error).toBe('unparseable');
    expect(r.text).toContain('Error: not logged in');
  });

  it('ไม่ throw เมื่อ stdout ว่าง', () => {
    expect(parseClaudeJson('')).toMatchObject({ ok: false, error: 'unparseable' });
  });
});

describe('parseCodex — JSONL จริงของ codex exec --json', () => {
  it('ดึงข้อความจาก event item.completed ที่ item.type = agent_message', () => {
    const r = parseCodex(fixture('codex.out.txt'));
    expect(r.ok).toBe(true);
    expect(r.text).toBe('pong');
  });

  it('เอา agent_message ก้อนสุดท้ายเมื่อมีหลายก้อน', () => {
    const jsonl = [
      '{"type":"thread.started","thread_id":"t1"}',
      '{"type":"item.completed","item":{"type":"agent_message","text":"ร่างแรก"}}',
      '{"type":"item.completed","item":{"type":"reasoning","text":"คิดอยู่"}}',
      '{"type":"item.completed","item":{"type":"agent_message","text":"คำตอบสุดท้าย"}}',
      '{"type":"turn.completed","usage":{}}',
    ].join('\n');
    expect(parseCodex(jsonl).text).toBe('คำตอบสุดท้าย');
  });

  it('ข้ามบรรทัดที่ไม่ใช่ JSON โดยไม่ล้ม', () => {
    const jsonl = [
      'Reading additional input from stdin...',
      '',
      '{"type":"item.completed","item":{"type":"agent_message","text":"รอด"}}',
      'ขยะท้ายไฟล์',
    ].join('\n');
    expect(parseCodex(jsonl)).toMatchObject({ ok: true, text: 'รอด' });
  });

  it('ok=false เมื่อไม่มี agent_message เลย', () => {
    const jsonl = '{"type":"turn.failed","error":{"message":"boom"}}';
    expect(parseCodex(jsonl)).toMatchObject({ ok: false, error: 'no_agent_message' });
  });

  it('ไม่ throw เมื่อ stdout ว่าง', () => {
    expect(parseCodex('')).toMatchObject({ ok: false, error: 'no_agent_message' });
  });
});

describe('parsePlainText — สำหรับ CLI ที่พ่น text ล้วน (Cadenza / Tutti)', () => {
  const ESC = String.fromCharCode(27);

  it('ถอดสี ANSI แล้วตัดช่องว่างหัวท้าย', () => {
    expect(parsePlainText(`\n  ${ESC}[32mคำตอบ${ESC}[0m  \n`)).toMatchObject({
      ok: true,
      text: 'คำตอบ',
    });
  });

  it('ok=false เมื่อไม่มีเนื้อความเหลือหลังถอดสี', () => {
    expect(parsePlainText(`${ESC}[2K   \n`)).toMatchObject({ ok: false, error: 'empty_output' });
  });
});
