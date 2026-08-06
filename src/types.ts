/**
 * types.ts — สัญญาที่ทุกโหมดใช้ร่วมกัน
 *
 * ตัวจริงของ RunResult / RunOptions อยู่ใน runner.ts (ชั้น OS) แล้ว re-export ที่นี่
 * เพื่อให้ไฟล์ที่อยู่เหนือขึ้นไปนำเข้าจากที่เดียว
 */

export type { RunResult, RunOptions, RunError } from './runner.js';

/** worker 3 ตัวที่รับ subtask — Maestro เป็น orchestrator ไม่นับเป็น worker */
export const WORKERS = ['presto', 'cadenza', 'tutti'] as const;

export type WorkerKey = (typeof WORKERS)[number];
export type AgentKey = 'maestro' | WorkerKey;

/** ข้อมูลคงที่ของตัวละคร — UI ทั้ง 3 โหมดดึงชื่อ/สี/CLI จากที่นี่ที่เดียว */
export interface AgentProfile {
  key: AgentKey;
  /** ชื่อที่แสดงบนการ์ด */
  name: string;
  icon: string;
  /** CLI ที่ผูกอยู่จริง เช่น 'claude' | 'codex' | 'opencode' | 'agy' */
  cli: string;
  /** ป้ายใต้ชื่อ เช่น 'CLAUDE CODE · ORCHESTRATOR' */
  label: string;
  /** ชื่อคลาสในโหมด RPG เช่น 'SCOUT · นักสำรวจ' */
  rpgClass: string;
  /** คำโปรยสั้น ๆ เช่น 'ค้นเร็ว · ว่องไว' */
  tagline: string;
  /** ตัวแปร CSS ของสีประจำตัว เช่น '--presto' */
  colorVar: string;
  /** แต้มโชว์ในโหมด RPG — ค่าละ 0..5 */
  stats: Record<string, number>;
}

/** คำตอบที่ปั้นให้เป็นรูปเดียวกันแล้ว ไม่ว่ามาจาก CLI เจ้าไหน */
export interface AgentAnswer {
  ok: boolean;
  text: string;
  /** เฉพาะ Maestro — มาจาก total_cost_usd ของ claude */
  cost?: number;
  ms?: number;
  /** true = ผลจำลอง เพราะ CLI ตัวนั้นใช้งานไม่ได้ ต้องขึ้นป้าย MOCK บน UI */
  mock?: boolean;
  error?: string;
}

/** ผลตรวจสภาพ CLI แต่ละตัว */
export type CliStatus =
  | 'ok'
  /** ไม่พบไบนารีบน PATH */
  | 'missing'
  /** มีไบนารีแต่รันแล้วพัง เช่น opencode ที่ segfault บน Windows */
  | 'broken'
  /** รันได้แต่ยังไม่ได้ login */
  | 'unauthenticated';

export interface HealthEntry {
  status: CliStatus;
  cli: string;
  /** เหตุผลที่อ่านเข้าใจได้ ใช้เป็น tooltip ของป้าย MOCK */
  detail?: string;
}

export type HealthReport = Record<AgentKey, HealthEntry>;

// ─── โหมด Claude Hive: โครงของ stream-json ที่ claude พ่นออกมา ───

export interface StreamBlock {
  type: 'text' | 'tool_use' | 'tool_result' | string;
  text?: string;
  id?: string;
  name?: string;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
  input?: {
    subagent_type?: string;
    description?: string;
    prompt?: string;
    [k: string]: unknown;
  };
}

export interface StreamEvent {
  type: 'assistant' | 'user' | 'result' | 'system' | string;
  message?: { content?: StreamBlock[] };
  result?: string;
  total_cost_usd?: number;
  is_error?: boolean;
}

export interface HiveHandlers {
  /** Claude พิมพ์ข้อความปกติ — ก่อน delegate คือ "แผน" หลัง delegate คือ "สังเคราะห์" */
  onText?: (text: string) => void;
  /** แตก sub-agent ตัวใหม่ผ่าน Task tool */
  onSpawn?: (id: string, subagentType: string, task: string) => void;
  /** sub-agent ตัวนั้นตอบกลับ */
  onResult?: (id: string, result: string, isError: boolean) => void;
  /** จบ session — คำตอบสุดท้าย + ค่าใช้จ่ายรวม */
  onDone?: (result: string, cost: number, isError: boolean) => void;
  onError?: (msg: string) => void;
}

// ─── event ที่ยิงผ่าน SSE ไปหน้าเว็บ ───

export type Phase =
  | 'plan'
  | 'assign'
  | 'delegate'
  | 'work'
  | 'synthesize'
  | 'evaluate'
  | 'pick'
  | 'report'
  | 'done';

interface Ev<T extends string> {
  type: T;
}

/** โหมด 1 — Pipeline */
export type PipelineEvent =
  | (Ev<'phase'> & { phase: Phase })
  | (Ev<'maestro_plan'> & { text: string; tasks: string[] })
  | (Ev<'task_assigned'> & { agent: WorkerKey; task: string })
  | (Ev<'worker_start'> & { agent: WorkerKey; cmdline: string })
  | (Ev<'worker_result'> & {
      agent: WorkerKey;
      text: string;
      ok: boolean;
      ms: number;
      mock?: boolean;
    })
  | (Ev<'chat'> & { from: AgentKey; to: string; text: string; tag?: string })
  | (Ev<'result'> & { text: string })
  | (Ev<'cost'> & { total: number })
  | (Ev<'error'> & { text: string })
  | Ev<'done'>;

/** โหมด 2 — Claude Hive */
export type HiveEvent =
  | (Ev<'phase'> & { phase: Phase })
  | (Ev<'main_text'> & { kind: 'plan' | 'synthesis' | 'note' | 'error'; text: string })
  | (Ev<'spawn'> & { id: string; subagent_type: string; task: string; index: number })
  | (Ev<'subagent_result'> & { id: string; result: string; error: boolean })
  | (Ev<'result'> & { text: string })
  | (Ev<'cost'> & { total: number })
  | Ev<'done'>;

/** โหมด 3 — RPG Guild */
export type QuestEvent =
  | (Ev<'phase'> & { phase: Phase })
  | (Ev<'pick'> & { agent: WorkerKey; reason: string })
  | (Ev<'hero_move'> & { agent: AgentKey; to: 'desk' | 'master' | 'idle' })
  | (Ev<'hero_working'> & { agent: WorkerKey; cmdline: string })
  | (Ev<'hero_result'> & { agent: WorkerKey; text: string; ms: number; mock?: boolean })
  | (Ev<'log'> & { who: AgentKey; text: string })
  | (Ev<'verdict'> & { text: string })
  | (Ev<'cost'> & { evaluate: number; summarize: number; total: number })
  | (Ev<'error'> & { text: string })
  | Ev<'done'>;

export type AnyEvent = PipelineEvent | HiveEvent | QuestEvent;
