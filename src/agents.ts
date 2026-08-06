/**
 * agents.ts — ห่อความต่างของ CLI แต่ละเจ้าให้เหลือหน้าตาเดียว
 *
 * ทั้ง 3 โหมด (Pipeline / Hive / RPG) เรียกผ่าน RUNNERS ตารางเดียวกัน
 * ตรงนี้เป็นที่เดียวที่รู้ว่า Presto คือ codex และ argv หน้าตาแบบไหน
 */

import { parseClaudeJson, parseCodex, parsePlainText, type ParsedAnswer } from './parsers.js';
import { runCLI, type RunOptions, type RunResult } from './runner.js';
import { WORKERS, type AgentAnswer, type AgentKey, type AgentProfile } from './types.js';

export { WORKERS };

/**
 * เพดานของ "โจทย์ที่ผู้ใช้พิมพ์" — นโยบายผลิตภัณฑ์ ไม่ใช่ข้อจำกัดทางเทคนิค
 * ยาวกว่านี้ไม่ได้ช่วยให้คำตอบดีขึ้น มีแต่จะแพงขึ้น (บังคับที่ขอบ API ใน app.ts)
 */
export const MAX_PROMPT_CHARS = 2000;

/**
 * เพดานของ prompt ที่จะกลายเป็น argv จริง — ข้อจำกัดของ OS ไม่ใช่ของเรา
 *
 * cmd.exe รับบรรทัดคำสั่งได้ ~8,191 ตัวอักษร วัดจริงแล้ว: 8,000 ผ่าน 12,000 พัง (exit 1)
 * ตั้งไว้ 7,000 เผื่อที่ให้ path ของ bin, flag, อัญประกาศ และ caret ที่ escape เพิ่มเข้ามา
 *
 * ต้องแยกจาก MAX_PROMPT_CHARS เพราะ prompt ที่ระบบประกอบเอง (เช่นตอนสังเคราะห์ ที่มี
 * finding ของ worker ทั้ง 3 ต่อกัน) ยาวเกิน 2,000 เป็นเรื่องปกติ — เคยเอาเพดานของ
 * โจทย์ผู้ใช้มาตัดตรงนี้ ผลคือ finding ของ 2 ตัวหลังหายไปเงียบ ๆ ทั้งก้อน
 */
export const MAX_CMDLINE_PROMPT_CHARS = 7000;

/** ทิ้งอักขระควบคุม แต่ปล่อย tab/newline/CR ผ่าน — ขั้นถัดไปยุบเป็นช่องว่างเอง */
function isPrintable(ch: string): boolean {
  const c = ch.charCodeAt(0);
  if (c === 9 || c === 10 || c === 13) return true;
  return c >= 32 && c !== 127;
}

/**
 * ด่านบังคับก่อนโจทย์ของผู้ใช้จะไปโผล่ใน argv ของ CLI
 *
 * newline คือช่องโหว่จริง ไม่ใช่เรื่องทฤษฎี — ทดสอบแล้วว่า `"ถาม\ndir"` ทำให้
 * cmd.exe ตัด argument ที่บรรทัดแรกแล้วเอา `dir` ไปรันเป็นคำสั่งใหม่ต่อท้าย
 * ยุบ whitespace ทุกชนิดเหลือช่องว่างเดียวจึงปิดช่องนี้ได้หมดในทีเดียว
 *
 * ส่วน `& " % < > ^ |` ปล่อยไว้ได้ — winCmdLine escape ให้แล้ว และผู้ใช้พิมพ์
 * พวกนี้ในคำถามจริง ๆ (เช่น "REST vs GraphQL & gRPC", "เพิ่ม 100%")
 */
export function sanitizePrompt(raw: string, maxChars: number = MAX_PROMPT_CHARS): string {
  return raw
    .split('')
    .filter(isPrintable)
    .join('')
    .replace(/\s+/g, ' ') // รวม newline / tab / ช่องว่างซ้ำ
    .trim()
    .slice(0, maxChars);
}

export const AGENTS: Record<AgentKey, AgentProfile> = {
  maestro: {
    key: 'maestro',
    name: 'Maestro',
    icon: '🎼',
    cli: 'claude',
    label: 'CLAUDE CODE · ORCHESTRATOR',
    rpgClass: 'GUILD MASTER · หัวหน้ากิลด์',
    tagline: 'วางแผน · ประเมิน · สรุป',
    colorVar: '--maestro',
    stats: { INT: 5, WIS: 5, CMD: 5 },
  },
  presto: {
    key: 'presto',
    name: 'Presto',
    icon: '⚡',
    cli: 'codex',
    label: 'CODEX · WORKER',
    rpgClass: 'SCOUT · นักสำรวจ',
    tagline: 'ค้นเร็ว · ว่องไว',
    colorVar: '--presto',
    stats: { SPD: 5, INT: 4, LCK: 3 },
  },
  cadenza: {
    key: 'cadenza',
    name: 'Cadenza',
    icon: '🎹',
    cli: 'opencode',
    label: 'OPENCODE · WORKER',
    rpgClass: 'MAGE · นักเวทวิเคราะห์',
    tagline: 'เจาะลึก · เหตุผลแน่น',
    colorVar: '--cadenza',
    stats: { INT: 5, WIS: 4, SPD: 2 },
  },
  tutti: {
    key: 'tutti',
    name: 'Tutti',
    icon: '🎻',
    cli: 'agy',
    label: 'ANTIGRAVITY · WORKER',
    rpgClass: 'SAGE · นักคัมภีร์',
    tagline: 'รอบด้าน · มองภาพกว้าง',
    colorVar: '--tutti',
    stats: { WIS: 5, INT: 4, DEF: 4 },
  },
};

/** argv จริงของแต่ละเจ้า — ที่เดียวที่คุมทั้ง "รันจริง" และ "โชว์คำสั่งบนจอ" */
export function buildCmd(key: AgentKey, prompt: string): { cmd: string; args: string[] } {
  // ใช้เพดานของบรรทัดคำสั่ง ไม่ใช่เพดานของโจทย์ผู้ใช้ — ดูคอมเมนต์ที่ค่าคงที่
  const p = sanitizePrompt(prompt, MAX_CMDLINE_PROMPT_CHARS);
  switch (key) {
    case 'maestro':
      return { cmd: 'claude', args: ['-p', p, '--output-format', 'json'] };
    case 'presto':
      return { cmd: 'codex', args: ['exec', '--json', '--skip-git-repo-check', p] };
    case 'cadenza':
      return { cmd: 'opencode', args: ['run', p] };
    case 'tutti':
      return { cmd: 'agy', args: ['--print', p] };
  }
}

const CMDLINE_MAX = 120;

/** ข้อความคำสั่งที่โชว์ในแถบ monospace บนการ์ด — ย่อให้พอดีไม่ให้ล้น */
export function cmdline(key: AgentKey, prompt: string): string {
  const { cmd, args } = buildCmd(key, prompt);
  const rendered = [cmd, ...args.map((a) => (/\s/.test(a) ? `"${a}"` : a))].join(' ');
  return rendered.length <= CMDLINE_MAX ? rendered : `${rendered.slice(0, CMDLINE_MAX - 1)}…`;
}

const PARSERS: Record<AgentKey, (stdout: string) => ParsedAnswer> = {
  maestro: parseClaudeJson,
  presto: parseCodex,
  cadenza: parsePlainText,
  tutti: parsePlainText,
};

export type Runner = (cmd: string, args: string[], opts?: RunOptions) => Promise<RunResult>;

export interface AskOptions extends RunOptions {
  /** ฉีด runner อื่นเข้ามาได้ — เทสต์ใช้ป้อน output จริงที่บันทึกไว้แทนการยิง CLI ที่เสียเงิน */
  run?: Runner;
}

/** ย่อ stderr ให้เหลือสาเหตุที่คนอ่านรู้เรื่อง ไม่ใช่ stack trace ทั้งดุ้น */
function reasonFrom(r: RunResult): string {
  if (r.error) return r.error;
  const line = r.stderr
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  return line ? line.slice(0, 200) : `exit_${r.code}`;
}

/** เรียก CLI ของ agent ตัวนั้นแล้วปั้นผลให้เป็น AgentAnswer รูปเดียวกัน */
export async function askAgent(
  key: AgentKey,
  prompt: string,
  opts: AskOptions = {},
): Promise<AgentAnswer> {
  const { run = runCLI, ...runOpts } = opts;
  const { cmd, args } = buildCmd(key, prompt);
  const r = await run(cmd, args, runOpts);

  if (!r.ok) {
    return { ok: false, text: '', ms: r.ms, error: reasonFrom(r) };
  }

  const parsed = PARSERS[key](r.stdout);
  return {
    ok: parsed.ok,
    text: parsed.text,
    ms: r.ms,
    ...(parsed.cost !== undefined ? { cost: parsed.cost } : {}),
    ...(parsed.ok ? {} : { error: parsed.error ?? 'unparseable' }),
  };
}

/** ตารางที่ทั้ง 3 โหมดใช้ร่วมกัน — Pipeline วนทุก worker, RPG เรียกเฉพาะตัวที่เลือก */
export const RUNNERS: Record<AgentKey, (task: string, opts?: AskOptions) => Promise<AgentAnswer>> =
  {
    maestro: (task, opts) => askAgent('maestro', task, opts),
    presto: (task, opts) => askAgent('presto', task, opts),
    cadenza: (task, opts) => askAgent('cadenza', task, opts),
    tutti: (task, opts) => askAgent('tutti', task, opts),
  };
