/**
 * hive.ts — โหมด 2: spawn `claude` ตัวเดียว แล้วให้มัน spawn sub-agent ของตัวเอง
 *
 * ต่างจากโหมด Pipeline ตรงที่เราไม่ได้สั่ง worker เอง — เราแค่ "แอบดู" stream ของ
 * Claude Code แล้ววาดสิ่งที่มันทำออกมาเป็นกราฟ
 *
 * โครง event ทั้งหมดในไฟล์นี้อ้างอิงจาก stream จริงที่เก็บไว้ใน
 * tests/fixtures/cli/hive.stream.jsonl (สร้างใหม่ด้วย `npm run capture:hive`)
 */

import { spawn, type ChildProcess } from 'node:child_process';

import { resolveBin, winCmdLine } from './runner.js';

/** ต้องให้สิทธิ์ Task/Agent ไม่งั้น Claude จะตอบเองไม่ยอมแตก sub-agent */
export const HIVE_ALLOWED_TOOLS = 'Task,Agent,WebSearch,WebFetch,Read,Grep,Glob';

/** ชื่อ tool ที่นับว่าเป็นการ delegate — เวอร์ชัน 2.1.x ใช้ `Agent` ส่วนรุ่นเก่าใช้ `Task` */
const DELEGATE_TOOLS = new Set(['Task', 'Agent']);

export interface HiveHandlers {
  /** ข้อความของ orchestrator เท่านั้น — ก่อน delegate คือ "แผน" หลัง delegate คือ "สังเคราะห์" */
  onText?: (text: string) => void;
  onSpawn?: (id: string, subagentType: string, task: string) => void;
  onResult?: (id: string, result: string, isError: boolean) => void;
  onDone?: (result: string, cost: number, isError: boolean) => void;
  onError?: (msg: string) => void;
}

interface StreamBlock {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
  input?: { subagent_type?: string; description?: string; prompt?: string };
}

interface StreamEvent {
  type?: string;
  /** null = เหตุการณ์ของ orchestrator · มีค่า = บทสนทนาภายในของ sub-agent */
  parent_tool_use_id?: string | null;
  message?: { content?: StreamBlock[] };
  result?: string;
  total_cost_usd?: number;
  is_error?: boolean;
}

/** content ของ tool_result เป็นได้ทั้ง string, array ของ block, หรือ object เดี่ยว */
export function blockText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((c) => (c as { text?: string } | null)?.text ?? '')
      .join('\n')
      .trim();
  }
  if (content && typeof content === 'object') return ((content as { text?: string }).text ?? '').trim();
  return '';
}

const MAX_RESULT_CHARS = 2000;

/**
 * กัน metadata ภายในของ Task tool หลุดขึ้นจอ
 *
 * ในภาพเดโมต้นฉบับ ข้อความพวกนี้โผล่บนหน้าเว็บทั้งดุ้น ทั้งที่ตัวมันเองบอกว่า
 * "internal metadata — never quote" แถมมี agentId กับ path ของเครื่องติดมาด้วย
 * content block ก้อนที่สองของ tool_result คือตัวการ (ยืนยันจาก fixture จริง)
 */
export function sanitizeToolResult(raw: string): string {
  const text = raw.trim();

  // ข้อความตอน spawn แบบ background — ยังไม่ใช่ผลลัพธ์ อย่าเอาไปแสดงเป็นคำตอบ
  if (/^Async agent launched successfully/i.test(text)) return 'กำลังทำงาน…';

  const cleaned = text
    .replace(/<usage>[\s\S]*?<\/usage>/g, '')
    .replace(/^\s*agentId:.*$/gim, '')
    .replace(/\(use SendMessage[\s\S]*?\)/g, '')
    .replace(/\b[a-zA-Z]:\\[^\s"'<>|]+/g, '') // path แบบ Windows
    .replace(/(?:^|\s)\/(?:private\/)?(?:tmp|var|home|Users)\/[^\s"'<>|]+/g, ' ') // path แบบ POSIX
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .trim();

  return cleaned.length <= MAX_RESULT_CHARS
    ? cleaned
    : `${cleaned.slice(0, MAX_RESULT_CHARS)}\n…(ตัดทอน)`;
}

/**
 * สร้างตัว pump ที่รับ stdout ทีละ chunk แล้วแปลงเป็น callback
 *
 * แยกออกมาจากการ spawn เพื่อให้เทสต์ป้อน stream จริงที่บันทึกไว้เข้าไปตรง ๆ ได้
 * รวมถึงป้อนแบบตัดคร่อมบรรทัด ซึ่งเป็นสิ่งที่เกิดขึ้นจริงกับ stdout ของ process
 */
export function createStreamPump(h: HiveHandlers): (chunk: string) => void {
  let buf = '';
  const spawned = new Set<string>();

  const onEvent = (o: StreamEvent): void => {
    // บทสนทนาภายในของ sub-agent ไหลปนมาในสตรีมเดียวกัน — ถ้าไม่กรอง UI จะเอา
    // prompt ที่ orchestrator สั่ง sub-agent ไปแสดงเป็น "แผน" ของ orchestrator เอง
    if (o.parent_tool_use_id != null) return;

    switch (o.type) {
      case 'assistant':
        for (const b of o.message?.content ?? []) {
          if (b.type === 'text' && b.text?.trim()) {
            h.onText?.(b.text.trim());
          } else if (b.type === 'tool_use' && b.name && DELEGATE_TOOLS.has(b.name) && b.id) {
            spawned.add(b.id);
            h.onSpawn?.(
              b.id,
              b.input?.subagent_type ?? 'sub-agent',
              b.input?.description ?? b.input?.prompt ?? '',
            );
          }
        }
        break;

      case 'user':
        for (const b of o.message?.content ?? []) {
          if (b.type === 'tool_result' && b.tool_use_id && spawned.has(b.tool_use_id)) {
            h.onResult?.(b.tool_use_id, sanitizeToolResult(blockText(b.content)), b.is_error === true);
          }
        }
        break;

      case 'result':
        // event ปิดท้าย session — ยิงครั้งเดียวเสมอ ไม่ว่าจะสำเร็จหรือพัง
        h.onDone?.(o.result ?? '', o.total_cost_usd ?? 0, o.is_error === true);
        break;

      // system / rate_limit_event / อื่น ๆ — ไม่เกี่ยวกับสิ่งที่ UI ต้องวาด
    }
  };

  return (chunk: string): void => {
    buf += chunk;
    for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let parsed: StreamEvent;
      try {
        parsed = JSON.parse(line) as StreamEvent;
      } catch {
        continue; // บรรทัดที่ไม่ใช่ JSON — ข้ามเงียบ ๆ
      }
      onEvent(parsed);
    }
  };
}

export interface HiveOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  cwd?: string;
}

const DEFAULT_HIVE_TIMEOUT_MS = 600_000;

/** spawn claude แบบ stream แล้วเดินสายทุก event ผ่าน handlers */
export function runClaudeHive(
  prompt: string,
  h: HiveHandlers,
  opts: HiveOptions = {},
): Promise<void> {
  return new Promise<void>((resolve) => {
    const bin = resolveBin('claude');
    if (!bin) {
      h.onError?.('ไม่พบคำสั่ง claude บน PATH');
      return resolve();
    }

    const args = [
      '-p',
      prompt,
      '--output-format',
      'stream-json',
      '--verbose',
      '--allowedTools',
      HIVE_ALLOWED_TOOLS,
    ];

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
      h.onError?.(String(e instanceof Error ? e.message : e));
      return resolve();
    }

    const pump = createStreamPump(h);
    const errChunks: Buffer[] = [];
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolve();
    };

    const stop = () => {
      // ต้องฆ่าทั้ง process tree เหมือน runCLI ไม่งั้น node ที่อยู่ใต้ cmd.exe รอด
      if (process.platform === 'win32' && child.pid !== undefined) {
        try {
          spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          });
        } catch {
          child.kill('SIGKILL');
        }
      } else {
        child.kill('SIGKILL');
      }
      setTimeout(finish, 3000).unref();
    };

    const onAbort = () => stop();
    const timer = setTimeout(() => {
      h.onError?.('หมดเวลา — claude ใช้เวลานานเกินกำหนด');
      stop();
    }, opts.timeoutMs ?? DEFAULT_HIVE_TIMEOUT_MS);
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => pump(d));
    child.stderr?.on('data', (d: Buffer) => errChunks.push(d));

    child.on('error', (e) => {
      h.onError?.(String(e.message));
      finish();
    });

    child.on('close', (code) => {
      if (code !== 0 && !opts.signal?.aborted) {
        const err = Buffer.concat(errChunks).toString('utf8').trim();
        h.onError?.(err ? err.slice(0, 300) : `claude จบด้วย exit code ${code}`);
      }
      finish();
    });
  });
}
