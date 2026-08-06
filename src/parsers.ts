/**
 * parsers.ts — แกะ stdout ของ CLI แต่ละเจ้าที่ฟอร์แมตไม่เหมือนกันเลย
 *
 * ทุกตัวต้อง "ไม่ throw" เด็ดขาด — CLI ที่ยังไม่ login หรือ crash จะพ่นอะไรก็ได้
 * ออกมา ถ้า parser ระเบิดจะลาก pipeline ล้มทั้งเส้น
 *
 * ฟอร์แมตในนี้อ้างอิงจาก output จริงที่เก็บไว้ใน tests/fixtures/cli/
 * (สร้างใหม่ได้ด้วย `npm run capture`)
 */

import { stripAnsi } from './runner.js';
import { WORKERS, type WorkerKey } from './types.js';

export interface ParsedAnswer {
  ok: boolean;
  text: string;
  cost?: number;
  error?: 'unparseable' | 'no_agent_message' | 'empty_output' | 'cli_error';
}

/** เก็บต้นฉบับไว้บางส่วนตอนแกะไม่ออก — ไว้ให้คนดูว่าจริง ๆ CLI พ่นอะไรมา */
const DEBUG_SNIPPET = 500;

/**
 * Maestro (claude --output-format json) — stdout เป็น JSON ก้อนเดียว
 * ฟิลด์ที่ใช้: `result` (คำตอบ) · `total_cost_usd` (ค่าใช้จ่ายจริง) · `is_error`
 */
export function parseClaudeJson(stdout: string): ParsedAnswer {
  const raw = stdout.trim();
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { ok: false, text: raw.slice(0, DEBUG_SNIPPET), error: 'unparseable' };
  }
  if (typeof j !== 'object' || j === null) {
    return { ok: false, text: raw.slice(0, DEBUG_SNIPPET), error: 'unparseable' };
  }

  const text = String(j['result'] ?? '').trim();
  const cost = typeof j['total_cost_usd'] === 'number' ? j['total_cost_usd'] : 0;
  const isError = j['is_error'] === true;

  if (isError) return { ok: false, text, cost, error: 'cli_error' };
  return { ok: true, text, cost };
}

/**
 * Presto (codex exec --json) — stdout เป็น JSONL ทีละ event
 *
 *   {"type":"thread.started", ...}
 *   {"type":"turn.started"}
 *   {"type":"item.completed","item":{"type":"agent_message","text":"pong"}}
 *   {"type":"turn.completed","usage":{...}}
 *
 * ระวัง: `agent_message` อยู่ที่ `item.type` ไม่ใช่ `type` ของตัว event
 * ถ้าไล่หา event ที่ type === 'agent_message' ตรง ๆ จะไม่เจออะไรเลย
 */
export function parseCodex(stdout: string): ParsedAnswer {
  let last: string | null = null;

  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let ev: { item?: { type?: string; text?: string } };
    try {
      ev = JSON.parse(trimmed);
    } catch {
      continue; // บรรทัดที่ไม่ใช่ JSON (เช่น log ของ CLI) — ข้ามเงียบ ๆ
    }
    if (ev?.item?.type === 'agent_message' && typeof ev.item.text === 'string') {
      last = ev.item.text;
    }
  }

  if (last === null) {
    return { ok: false, text: stdout.trim().slice(0, DEBUG_SNIPPET), error: 'no_agent_message' };
  }
  return { ok: true, text: last.trim() };
}

/** Cadenza / Tutti — text ล้วนที่มีสี ANSI ปนมา โครงเดียวกันทั้งคู่ */
export function parsePlainText(stdout: string): ParsedAnswer {
  const text = stripAnsi(stdout).trim();
  if (!text) return { ok: false, text: '', error: 'empty_output' };
  return { ok: true, text };
}

export const SUBTASK_COUNT = 3;

/** มุมตั้งต้นเวลาแกะแผนจาก Maestro ไม่ได้ — ยังแบ่งงานให้ worker ได้อยู่ */
const FALLBACK_ANGLES = [
  'มุมมองด้านเทคนิคและการใช้งานจริง',
  'มุมมองด้าน ecosystem เครื่องมือ และชุมชน',
  'มุมมองด้าน production ความเสี่ยง และการดูแลระยะยาว',
];

/** ลอก ```json ... ``` ที่โมเดลชอบห่อมา */
function stripFence(s: string): string {
  return s.replace(/^\s*```[a-zA-Z]*\s*/, '').replace(/\s*```\s*$/, '');
}

function toStringList(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  return v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean);
}

/**
 * แกะ subtask 3 อันจากคำตอบของ Maestro
 *
 * ต้องคืน 3 อันเสมอ ไม่ว่าโมเดลจะตอบมาแบบไหน เพราะ dispatch จับคู่ subtask
 * กับ worker แบบ index ต่อ index — ถ้าได้ไม่ครบจะมี worker ที่ไม่มีงานทำ
 * รับ `question` เข้ามาด้วยเพื่อประกอบ fallback ที่ยังเกี่ยวกับโจทย์จริง
 */
export interface Pick {
  agent: WorkerKey;
  reason: string;
}

/**
 * ผู้กล้าตั้งต้นเมื่อหัวหน้ากิลด์เลือกไม่ได้ — Cadenza (MAGE) เพราะเป็นตัวที่
 * เหมาะกับโจทย์เชิงวิเคราะห์ทั่วไปที่สุด และเควสส่วนใหญ่เป็นแบบนั้น
 */
export const FALLBACK_PICK: Pick = {
  agent: 'cadenza',
  reason: 'หัวหน้ากิลด์เลือกไม่ชัด — มอบหมายให้นักเวทวิเคราะห์เป็นค่าเริ่มต้น',
};

const isWorker = (v: unknown): v is WorkerKey =>
  typeof v === 'string' && (WORKERS as readonly string[]).includes(v);

/**
 * แกะการเลือกผู้กล้า 1 คนจากคำตอบของหัวหน้ากิลด์
 *
 * ต้องกันชื่อที่ไม่มีอยู่จริงด้วย — ถ้าปล่อยผ่านไปจะไปพังตอน RUNNERS[pick.agent]
 * และห้ามรับ 'maestro' เพราะหัวหน้ากิลด์ไม่ได้ออกลุยเอง (จะกลายเป็นเรียกตัวเองวน)
 */
export function parsePick(text: string): Pick {
  const cleaned = stripFence(text.trim());

  let raw: unknown = null;
  try {
    raw = JSON.parse(cleaned);
  } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        raw = JSON.parse(m[0]);
      } catch {
        raw = null;
      }
    }
  }

  const obj = raw as { agent?: unknown; reason?: unknown } | null;
  if (!obj || typeof obj !== 'object' || !isWorker(obj.agent)) return FALLBACK_PICK;

  const reason = typeof obj.reason === 'string' ? obj.reason.trim() : '';
  return { agent: obj.agent, reason: reason || 'หัวหน้ากิลด์เห็นว่าเหมาะกับเควสนี้ที่สุด' };
}

export function parsePlan(text: string, question: string): string[] {
  const cleaned = stripFence(text.trim());

  let list: string[] | null = null;
  try {
    list = toStringList(JSON.parse(cleaned));
  } catch {
    // ตกลงมาลองดึงเฉพาะช่วง [...] จากข้อความที่มีคำอธิบายปนอยู่
    const m = cleaned.match(/\[[\s\S]*\]/);
    if (m) {
      try {
        list = toStringList(JSON.parse(m[0]));
      } catch {
        list = null;
      }
    }
  }

  const out = (list ?? []).slice(0, SUBTASK_COUNT);
  for (let i = out.length; i < SUBTASK_COUNT; i++) {
    out.push(`${question} — ${FALLBACK_ANGLES[i]}`);
  }
  return out;
}
