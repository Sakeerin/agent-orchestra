/**
 * health.ts — ตรวจว่า Agent CLI แต่ละตัวใช้งานได้จริงไหม
 *
 * เช็คแค่ว่า "มีไฟล์อยู่บน PATH" ไม่พอ — บนเครื่องนี้ opencode ติดตั้งครบแต่
 * segfault ทุกครั้งที่รัน (Bun crash บน Windows) ถ้าเชื่อแค่ resolveBin จะรายงาน
 * ว่าใช้ได้ แล้วไปพังตอน dispatch จริง จึงต้อง "รันดูจริง" ด้วย --version
 */

import { AGENTS } from './agents.js';
import { runCLI, stripAnsi, type RunOptions, type RunResult } from './runner.js';
import { WORKERS, type AgentKey, type CliStatus, type HealthEntry, type HealthReport } from './types.js';

const ALL_KEYS: AgentKey[] = ['maestro', ...WORKERS];

/** probe ต้องเร็ว — ถ้า --version ยังไม่ตอบใน 15 วินาที ถือว่าใช้งานจริงไม่ได้ */
const PROBE_TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 60_000;

/** ร่องรอยว่าไบนารีพังระดับ process ไม่ใช่แค่ใช้คำสั่งผิด */
const CRASH_PATTERNS = [
  /panic\(main thread\)/i,
  /segmentation fault/i,
  /has crashed/i,
  /core dumped/i,
];

/** ร่องรอยว่ารันได้แต่ยังไม่ได้ยืนยันตัวตน */
const AUTH_PATTERNS = [
  /not logged ?in/i,
  /please (log ?in|sign ?in|authenticate)/i,
  /unauthorized/i,
  /authentication (failed|required)/i,
  /\bapi[_ -]?key\b.*(missing|not set|required)/i,
];

export interface ProbeOptions extends RunOptions {
  run?: (cmd: string, args: string[], opts?: RunOptions) => Promise<RunResult>;
  /** ข้าม cache แล้วตรวจใหม่ — ใช้ตอนผู้ใช้เพิ่งติดตั้ง CLI เพิ่มระหว่างเซิร์ฟเวอร์ยังรันอยู่ */
  force?: boolean;
}

interface CacheEntry {
  at: number;
  entry: HealthEntry;
}
const cache = new Map<AgentKey, CacheEntry>();

export function clearHealthCache(): void {
  cache.clear();
}

/** เอาบรรทัดแรกที่มีเนื้อความมาเป็นคำอธิบาย — ไม่เอา banner เปล่า ๆ */
function firstMeaningfulLine(s: string): string {
  return (
    stripAnsi(s)
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !/^=+$/.test(l)) ?? ''
  );
}

function classify(cli: string, r: RunResult): HealthEntry {
  if (r.error === 'not_installed') {
    return { status: 'missing', cli, detail: `${cli}: ไม่พบคำสั่งนี้บน PATH` };
  }
  if (r.error === 'timeout') {
    return { status: 'broken', cli, detail: `${cli}: probe timeout — ไม่ตอบสนองใน ${PROBE_TIMEOUT_MS / 1000}s` };
  }
  if (r.ok) {
    return { status: 'ok', cli, detail: firstMeaningfulLine(r.stdout) || cli };
  }

  const blob = `${r.stderr}\n${r.stdout}`;
  // เช็ค auth ก่อน crash: "not logged in" มักออกมาพร้อม exit code ไม่เป็นศูนย์
  if (AUTH_PATTERNS.some((p) => p.test(blob))) {
    return { status: 'unauthenticated', cli, detail: firstMeaningfulLine(blob) || `${cli}: ยังไม่ได้ login` };
  }

  const crashLine = stripAnsi(blob)
    .split('\n')
    .map((l) => l.trim())
    .find((l) => CRASH_PATTERNS.some((p) => p.test(l)));
  if (crashLine) {
    return { status: 'broken', cli, detail: `${cli}: ${crashLine.slice(0, 160)}` };
  }

  return {
    status: 'broken',
    cli,
    detail: `${cli}: exit ${r.code} — ${firstMeaningfulLine(blob).slice(0, 160) || 'ไม่มีรายละเอียด'}`,
  };
}

export async function probeAgent(key: AgentKey, opts: ProbeOptions = {}): Promise<HealthEntry> {
  const { run = runCLI, force = false, timeoutMs = PROBE_TIMEOUT_MS, ...rest } = opts;
  const cli = AGENTS[key].cli;

  const hit = cache.get(key);
  if (!force && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.entry;

  // ไม่ต้องเช็ค resolveBin เองก่อน — runCLI คืน not_installed ให้ทันทีอยู่แล้ว
  // (วัดได้ 0.0s) การเช็คซ้ำมีแต่จะสร้างเส้นทางที่สองที่เทสต์เข้าไม่ถึง
  const entry = classify(cli, await run(cli, ['--version'], { ...rest, timeoutMs }));

  cache.set(key, { at: Date.now(), entry });
  return entry;
}

export async function probeAll(opts: ProbeOptions = {}): Promise<HealthReport> {
  const entries = await Promise.all(ALL_KEYS.map((k) => probeAgent(k, opts)));
  return Object.fromEntries(ALL_KEYS.map((k, i) => [k, entries[i]!])) as HealthReport;
}

/** ใช้ CLI จริงได้ไหม — ถ้าไม่ ต้องตกไป mock */
export function isUsable(entry: HealthEntry): boolean {
  return entry.status === 'ok';
}

export type { CliStatus };
