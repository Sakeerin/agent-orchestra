/**
 * runner.ts — ชั้นเดียวในระบบที่คุยกับ OS โดยตรง
 *
 * บน Windows CLI ทุกตัวที่ลงผ่าน npm เป็น `.cmd` shim และ Node 20+ ปฏิเสธการ
 * spawn `.cmd` ตรง ๆ (โยน EINVAL แบบ synchronous — มาตรการแก้ CVE-2024-27980)
 * จึงต้องยิงผ่าน `cmd.exe /d /s /c` แล้ว quote บรรทัดคำสั่งเอง
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join, resolve } from 'node:path';

/** metacharacter ที่ cmd.exe ตีความ — ต้อง caret-escape ให้หมด */
const CMD_META = /[()!^"<>&|]/g;

/**
 * quote ตามกฎ argv ของ C runtime — กฎที่ node.exe ปลายทางใช้แกะ argv
 * backslash ที่อยู่ติดหน้าอัญประกาศ (รวมตัวปิด) ต้องเบิ้ล
 */
function crtQuote(s: string): string {
  let out = '"';
  let backslashes = 0;
  for (const ch of s) {
    if (ch === '\\') {
      backslashes++;
      out += ch;
      continue;
    }
    if (ch === '"') {
      out += '\\'.repeat(backslashes + 1) + '"';
      backslashes = 0;
      continue;
    }
    backslashes = 0;
    out += ch;
  }
  return `${out}${'\\'.repeat(backslashes)}"`;
}

/**
 * ทำให้ cmd.exe ส่งสตริงผ่านไปเฉย ๆ ไม่ตีความ
 *
 * เรา caret-escape อัญประกาศด้วย แปลว่า cmd ไม่เคยเข้าโหมด quote เลย —
 * ทุก metacharacter จึงต้องถูก escape รายตัว ให้สม่ำเสมอ
 *
 * `%` ใช้ caret ไม่ได้ (cmd ขยายตัวแปรก่อนจะลบ caret) แต่ `%^NAME%` ใช้ได้
 * เพราะ `^NAME` ไม่ใช่ชื่อตัวแปรที่ถูกต้อง → ไม่ขยาย → caret ถูกลบทีหลัง
 * เหลือ `%NAME%` ตามเดิม แทรกเฉพาะตอนที่ % ตามด้วยตัวที่ขึ้นต้นชื่อตัวแปรได้
 * จะได้ไม่ไปยุ่งกับ `100%` ที่ผู้ใช้พิมพ์มาจริง ๆ
 */
function caretEscape(s: string): string {
  return s.replace(CMD_META, (c) => `^${c}`).replace(/%(?=[A-Za-z_])/g, '%^');
}

/**
 * ประกอบบรรทัดคำสั่งสำหรับ `cmd.exe /d /s /c <line>` ที่ตั้ง
 * `windowsVerbatimArguments: true` (Node จะส่งสตริงนี้ไปดิบ ๆ ไม่ quote ซ้ำ)
 */
export function winCmdLine(bin: string, args: string[]): string {
  return [bin, ...args].map(crtQuote).map(caretEscape).join(' ');
}

// เขียนเป็น fromCharCode แทน escape ในซอร์ส — ไม่มีอักขระควบคุมล่องหนในไฟล์
const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);

/**
 * ลำดับสำคัญ: OSC ต้องมาก่อน เพราะต้องกลืนทั้งลำดับจนถึงตัวปิด (BEL หรือ ST)
 *  1. OSC — `ESC ] ... BEL` หรือ `ESC ] ... ESC \`  (เช่น hyperlink ของ CLI)
 *  2. CSI — `ESC [ พารามิเตอร์ intermediate final`  (สี, ย้ายเคอร์เซอร์, ล้างบรรทัด)
 *  3. escape สองตัวอักษรอื่น ๆ
 */
const ANSI_PATTERN = new RegExp(
  [
    ESC + '\\][\\s\\S]*?(?:' + BEL + '|' + ESC + '\\\\)',
    ESC + '\\[[0-?]*[ -/]*[@-~]',
    ESC + '[@-Z\\\\_]',
  ].join('|'),
  'g',
);

/** ถอด ANSI escape ออกจาก output ของ CLI ที่พ่นสี/spinner ปนมา */
export function stripAnsi(s: string): string {
  return s.replace(ANSI_PATTERN, '');
}

/** PATH ไม่เปลี่ยนระหว่างรัน — จำผลไว้ ไม่ต้องไล่ดิสก์ซ้ำทุกครั้ง */
const binCache = new Map<string, string | null>();

function isExecutableFile(p: string): boolean {
  try {
    if (!statSync(p).isFile()) return false;
    if (process.platform !== 'win32') accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function lookupBin(cmd: string): string | null {
  // ส่ง path มาเองก็ใช้ path นั้นเลย ไม่ต้องค้น PATH
  if (cmd.includes('/') || cmd.includes('\\') || isAbsolute(cmd)) {
    return isExecutableFile(cmd) ? resolve(cmd) : null;
  }

  const dirs = (process.env['PATH'] ?? '').split(delimiter).filter(Boolean);
  // บน Windows ไฟล์รันได้ต้องมีนามสกุล — ไล่ตามลำดับที่ PATHEXT กำหนด
  const exts =
    process.platform === 'win32'
      ? (process.env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
      : [''];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, cmd + ext);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
}

/** หา path เต็มของ CLI บน $PATH — คืน null ถ้าไม่ได้ติดตั้ง */
export function resolveBin(cmd: string): string | null {
  const cached = binCache.get(cmd);
  if (cached !== undefined) return cached;
  const found = lookupBin(cmd);
  binCache.set(cmd, found);
  return found;
}

export type RunError = 'not_installed' | 'timeout' | 'aborted' | 'spawn_failed';

export interface RunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  code: number | null;
  error?: RunError;
  /** เวลาที่ใช้จริง — โหมด RPG เอาไปโชว์เป็นตัวจับเวลาของผู้กล้า */
  ms: number;
}

export interface RunOptions {
  timeoutMs?: number;
  /** ให้ผู้เรียกยกเลิกได้ — ใช้ตอน client ปิด SSE หรือกดปุ่ม "ยกเลิก" */
  signal?: AbortSignal;
  cwd?: string;
}

const DEFAULT_TIMEOUT_MS = 180_000;

function fail(error: RunError, started: number, stderr = ''): RunResult {
  return { ok: false, stdout: '', stderr, code: null, error, ms: Date.now() - started };
}

/**
 * บน Windows เส้นทาง .cmd คือ cmd.exe → node ซ้อนกันสองชั้น
 * `child.kill()` ฆ่าได้แค่ cmd.exe ตัว node ที่อยู่ข้างในจะรอด กลายเป็น orphan
 * ที่ยังถือปลาย stdout ไว้ → event 'close' ไม่มีวันมา → promise ค้างตลอดกาล
 * ต้องใช้ taskkill /T เพื่อเก็บทั้งต้นไม้
 */
function killTree(child: ChildProcess): void {
  if (process.platform === 'win32' && child.pid !== undefined) {
    try {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      return;
    } catch {
      // ตกมาใช้ kill ปกติ
    }
  }
  child.kill('SIGKILL');
}

/**
 * spawn CLI แบบ headless แล้วเก็บ stdout ทั้งหมด
 *
 * `stdio.stdin = 'ignore'` ปิดช่องรับ input — CLI จะไม่ขึ้น UI ถามอะไรทั้งนั้น
 * เก็บ chunk เป็น Buffer แล้ว concat ครั้งเดียวตอนจบ ห้ามถอดทีละ chunk
 * เพราะตัวอักษรไทยกินหลายไบต์ ถ้าคร่อมขอบ chunk จะขาดกลางกลายเป็น
 */
export function runCLI(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise<RunResult>((settle) => {
    if (opts.signal?.aborted) return settle(fail('aborted', started));

    const bin = resolveBin(cmd);
    if (!bin) return settle(fail('not_installed', started));

    // .cmd/.bat spawn ตรง ๆ ไม่ได้บน Node 20+ — ต้องผ่าน cmd.exe แล้ว quote เอง
    const viaCmdExe = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
    const file = viaCmdExe ? (process.env['ComSpec'] ?? 'cmd.exe') : bin;
    const spawnArgs = viaCmdExe ? ['/d', '/s', '/c', winCmdLine(bin, args)] : args;

    let child: ChildProcess;
    try {
      child = spawn(file, spawnArgs, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsVerbatimArguments: viaCmdExe,
        windowsHide: true,
        ...(opts.cwd ? { cwd: opts.cwd } : {}),
      });
    } catch (e) {
      // Node โยน EINVAL แบบ synchronous ได้ — ห้ามให้หลุดขึ้นไปล้ม pipeline ทั้งเส้น
      return settle(fail('spawn_failed', started, String(e)));
    }

    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let done = false;
    let reason: RunError | undefined;

    let graceTimer: NodeJS.Timeout | undefined;

    const stop = (why: RunError) => {
      reason ??= why;
      killTree(child);
      // กันเหนียว: ถ้า taskkill พลาดจน 'close' ไม่มา ก็ปิดงานเองไม่ปล่อยให้ค้าง
      graceTimer ??= setTimeout(() => finish(null), 3_000).unref();
    };
    const onAbort = () => stop('aborted');
    // ตัวนี้แหละที่ต้อง clearTimeout ตอนจบ ไม่งั้น event loop ค้างจนครบ timeout
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      opts.signal?.removeEventListener('abort', onAbort);
      settle({
        ok: reason === undefined && code === 0,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        code,
        ...(reason ? { error: reason } : {}),
        ms: Date.now() - started,
      });
    };

    child.stdout?.on('data', (d: Buffer) => out.push(d));
    child.stderr?.on('data', (d: Buffer) => err.push(d));
    child.on('error', (e) => {
      reason ??= 'spawn_failed';
      err.push(Buffer.from(String(e)));
      finish(null);
    });
    child.on('close', finish);
  });
}
