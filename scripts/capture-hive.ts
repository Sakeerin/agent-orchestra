/**
 * เก็บ stream-json จริงของ claude ตอนที่มันเรียก Task tool spawn sub-agent
 *
 *   npm run capture:hive
 *
 * โครง event ของ stream-json เดาเอาไม่ได้ — บทเรียนจาก P1 คือ codex ซ่อน
 * agent_message ไว้ใน item ไม่ใช่ที่ type ของ event ตรง ๆ
 *
 * มีค่าใช้จ่ายจริง (spawn sub-agent 2 ตัว) — ใช้งานที่เล็กที่สุดที่ยังกระตุ้นให้
 * Claude เรียก Task tool จริงได้ เพื่อให้เห็นโครง event ครบโดยจ่ายน้อยที่สุด
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { runCLI } from '../src/runner.js';

const OUT_DIR = join(process.cwd(), 'tests', 'fixtures', 'cli');
mkdirSync(OUT_DIR, { recursive: true });

const PROMPT =
  'คุณคือหัวหน้าทีม และมีสิทธิ์เรียก Task tool เพื่อ spawn sub-agent ของตัวเองได้. ' +
  'ใช้ Task tool กระจายงานให้ sub-agent (subagent_type: "general-purpose") ทำ parallel 2 ตัว ' +
  'ตัวที่ 1 ให้ตอบคำเดียวว่า "แดง" ตัวที่ 2 ให้ตอบคำเดียวว่า "น้ำเงิน" ' +
  'ห้ามใช้เครื่องมืออื่นและห้ามค้นเว็บ. ได้ครบแล้วสรุปสั้นที่สุดว่าได้สีอะไรมาบ้าง';

const args = [
  '-p',
  PROMPT,
  '--output-format',
  'stream-json',
  '--verbose',
  '--allowedTools',
  'Task,Agent',
];

console.log('กำลังยิง claude (อาจใช้เวลา 1-3 นาที และมีค่าใช้จ่ายจริง)…\n');
const r = await runCLI('claude', args, { timeoutMs: 280_000, cwd: tmpdir() });

console.log(`ok=${r.ok} code=${r.code} error=${r.error ?? '-'} ${(r.ms / 1000).toFixed(1)}s`);
console.log(`stdout ${r.stdout.length} chars / stderr ${r.stderr.length} chars\n`);

writeFileSync(join(OUT_DIR, 'hive.stream.jsonl'), r.stdout, 'utf8');
if (r.stderr) writeFileSync(join(OUT_DIR, 'hive.err.txt'), r.stderr, 'utf8');

// สรุปโครง event ที่เจอ — ไว้ดูว่าต้องเขียน parser รับอะไรบ้าง
const kinds = new Map<string, number>();
for (const line of r.stdout.split('\n')) {
  const t = line.trim();
  if (!t) continue;
  try {
    const o = JSON.parse(t) as {
      type?: string;
      message?: { content?: Array<{ type?: string; name?: string }> };
    };
    const blocks = o.message?.content ?? [];
    const detail = blocks.map((b) => `${b.type}${b.name ? `:${b.name}` : ''}`).join(',');
    const key = `${o.type}${detail ? ` [${detail}]` : ''}`;
    kinds.set(key, (kinds.get(key) ?? 0) + 1);
  } catch {
    kinds.set('<ไม่ใช่ JSON>', (kinds.get('<ไม่ใช่ JSON>') ?? 0) + 1);
  }
}

console.log('ชนิด event ที่เจอ:');
for (const [k, n] of [...kinds.entries()].sort()) console.log(`  ${String(n).padStart(3)}x  ${k}`);
console.log(`\nเก็บไว้ที่ ${join(OUT_DIR, 'hive.stream.jsonl')}\n`);
