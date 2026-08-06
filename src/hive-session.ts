/**
 * hive-session.ts — ชั้นโหมดของ Claude Hive (คู่ขนานกับ orchestrate.ts ของโหมด Pipeline)
 *
 * แปลง callback ระดับ stream จาก hive.ts ให้เป็น SSE event ที่หน้าเว็บเอาไปวาดกราฟได้
 */

import { runClaudeHive, type HiveHandlers, type HiveOptions } from './hive.js';
import type { HiveEvent } from './types.js';

export type HiveEmit = (e: HiveEvent) => void;
export type HiveRunner = (
  prompt: string,
  handlers: HiveHandlers,
  opts?: HiveOptions,
) => Promise<void>;

export interface HiveSessionDeps {
  /** ฉีดตัวรันปลอมตอนเทสต์ — จะได้ไม่ต้อง spawn claude จริงทุกครั้ง */
  run?: HiveRunner;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * ต้องบอกให้ชัดว่า "มีสิทธิ์เรียก Task tool" ไม่งั้น Claude มักตอบเองจบ
 * ไม่ยอมแตก sub-agent แล้วหน้าเว็บจะว่างเปล่าโดยที่ผู้ใช้ไม่รู้ว่าทำไม
 */
const hivePrompt = (question: string) =>
  'คุณคือหัวหน้าทีมวิจัย และมีสิทธิ์เรียก Task tool เพื่อ spawn sub-agent ของตัวเองได้. ' +
  'แตกโจทย์นี้ออกเป็น 3 มุมมองย่อย แล้วใช้ Task tool กระจายงานให้ sub-agent ' +
  '(subagent_type: "general-purpose") ทำ parallel 3 ตัว ตัวละ 1 มุม. ' +
  `ได้ผลครบแล้วสังเคราะห์เป็นคำตอบไทยกระชับแบบ bullet. โจทย์: ${question}`;

export async function runHiveSession(
  question: string,
  emit: HiveEmit,
  deps: HiveSessionDeps = {},
): Promise<void> {
  const { run = runClaudeHive, signal, timeoutMs } = deps;

  let spawnCount = 0;
  let delegated = false;

  try {
    emit({ type: 'phase', phase: 'plan' });

    await run(
      hivePrompt(question),
      {
        onText: (text) =>
          emit({ type: 'main_text', kind: delegated ? 'synthesis' : 'plan', text }),

        onSpawn: (id, subagentType, task) => {
          if (!delegated) {
            delegated = true;
            emit({ type: 'phase', phase: 'delegate' });
          }
          emit({ type: 'spawn', id, subagent_type: subagentType, task, index: spawnCount++ });
          emit({ type: 'phase', phase: 'work' });
        },

        onResult: (id, result, isError) =>
          emit({ type: 'subagent_result', id, result, error: isError }),

        onDone: (result, cost, isError) => {
          emit({ type: 'phase', phase: 'synthesize' });
          if (spawnCount === 0) {
            emit({
              type: 'main_text',
              kind: 'note',
              text:
                'Claude ตอบเองโดยไม่ได้ spawn sub-agent เลย — อาจเพราะโจทย์เล็กเกินไป ' +
                'หรือสิทธิ์ Task tool ถูกปิด (ดู --allowedTools ฝั่ง server)',
            });
          }
          emit({
            type: 'result',
            text: isError && !result ? 'ทำงานไม่สำเร็จ — ดู log ฝั่ง server' : result,
          });
          emit({ type: 'cost', total: cost });
        },

        onError: (msg) => emit({ type: 'main_text', kind: 'error', text: `claude error: ${msg}` }),
      } satisfies HiveHandlers,
      {
        ...(signal ? { signal } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      },
    );
  } catch (e) {
    emit({
      type: 'main_text',
      kind: 'error',
      text: String(e instanceof Error ? e.message : e),
    });
  } finally {
    emit({ type: 'done' });
  }
}
