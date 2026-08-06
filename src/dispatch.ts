/**
 * dispatch.ts — นโยบายว่าจะเรียก CLI จริงหรือใช้ผลจำลอง
 *
 * แยกออกจาก agents.ts เพราะ health.ts ต้อง import AGENTS จาก agents.ts
 * ถ้าเอานโยบายไปไว้ใน agents.ts จะเกิด import วนกัน
 *
 * ทั้ง 3 โหมดเรียกผ่านฟังก์ชันนี้ จะได้มีที่ตัดสินใจเรื่อง mock อยู่ที่เดียว
 */

import { askAgent, type AskOptions } from './agents.js';
import { isUsable, probeAgent, type ProbeOptions } from './health.js';
import { mockAnswer } from './mock.js';
import type { AgentAnswer, AgentKey } from './types.js';

/** ไม่ mock ต่อเมื่อสั่งปิดชัดเจนเท่านั้น — ค่าเริ่มต้นคือเปิด เพื่อให้ demo ได้ครบทุกโหมด */
export function allowMock(env: Record<string, string | undefined> = process.env): boolean {
  return env['ALLOW_MOCK'] !== 'false';
}

export interface DispatchOptions extends AskOptions, Pick<ProbeOptions, 'force'> {
  /** เขียนทับค่าจาก env ตอนเทสต์ */
  mock?: boolean;
  /** ส่งต่อให้ mockAnswer — ปิดการหน่วงเวลาตอนเทสต์ */
  delay?: boolean;
}

/**
 * ตรวจสภาพ CLI ก่อน แล้วค่อยตัดสินใจ
 *
 * ที่ต้อง probe ก่อนเพราะการ spawn CLI ที่รู้อยู่แล้วว่าพังคือเสียเวลาเปล่า
 * (opencode ใช้เวลา 3.5 วินาทีกว่าจะ segfault) — probe มี cache 60 วินาที
 * ค่าใช้จ่ายจึงเกิดครั้งเดียวต่อรอบ ไม่ใช่ทุกครั้งที่ dispatch
 */
export async function askOrMock(
  key: AgentKey,
  task: string,
  opts: DispatchOptions = {},
): Promise<AgentAnswer> {
  const { mock = allowMock(), delay, force, ...askOpts } = opts;

  const probeOpts: ProbeOptions = {
    ...(askOpts.run ? { run: askOpts.run } : {}),
    ...(force ? { force } : {}),
  };
  const health = await probeAgent(key, probeOpts);

  if (isUsable(health)) return askAgent(key, task, askOpts);

  const reason = health.detail ?? `${health.cli}: ${health.status}`;

  if (!mock) {
    return { ok: false, text: '', ms: 0, error: reason };
  }

  return mockAnswer(key, task, {
    reason,
    ...(delay !== undefined ? { delay } : {}),
    ...(askOpts.signal ? { signal: askOpts.signal } : {}),
  });
}

/** ตารางที่โหมดต่าง ๆ ใช้ — เหมือน RUNNERS แต่มี fallback ไป mock ให้แล้ว */
export const DISPATCH: Record<
  AgentKey,
  (task: string, opts?: DispatchOptions) => Promise<AgentAnswer>
> = {
  maestro: (task, opts) => askOrMock('maestro', task, opts),
  presto: (task, opts) => askOrMock('presto', task, opts),
  cadenza: (task, opts) => askOrMock('cadenza', task, opts),
  tutti: (task, opts) => askOrMock('tutti', task, opts),
};
