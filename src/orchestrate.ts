/**
 * orchestrate.ts — โหมด 1 Pipeline: plan → dispatch (ขนาน) → synthesize
 *
 * Maestro ถูกเรียก 2 ครั้ง (วางแผน + สังเคราะห์) worker ทั้ง 3 ทำงานพร้อมกัน
 * ตรงกลาง ทุกความคืบหน้ายิงออกเป็น event ทันที ไม่รอจนจบแล้วค่อยส่งทีเดียว
 */

import { AGENTS, cmdline } from './agents.js';
import { askOrMock, type DispatchOptions } from './dispatch.js';
import { parsePlan } from './parsers.js';
import { WORKERS, type AgentAnswer, type AgentKey, type PipelineEvent } from './types.js';

export type Emit = (e: PipelineEvent) => void;
export type AskFn = (key: AgentKey, task: string) => Promise<AgentAnswer>;

export interface PipelineDeps {
  /** ฉีดตัวถามอื่นเข้ามาได้ — เทสต์ใช้คุมว่าแต่ละ agent ตอบอะไรและช้าแค่ไหน */
  ask?: AskFn;
  signal?: AbortSignal;
  dispatchOptions?: DispatchOptions;
}

const planPrompt = (question: string) =>
  `แตกโจทย์เป็น subtask research แบบ parallel 3 อัน ตอบเป็น JSON array ของ string ` +
  `3 อันเท่านั้น ห้ามมีข้อความอื่น. โจทย์: ${question}`;

/**
 * เพดานต่อ finding — 3 ก้อน + คำสั่ง ต้องอยู่ใต้ MAX_CMDLINE_PROMPT_CHARS (7,000)
 * ถ้าไม่กั้น worker ที่ตอบยาวมากจะกินที่จนก้อนของเพื่อนหลุดหายไปทั้งอัน
 */
export const MAX_FINDING_CHARS = 1900;

function clip(text: string): string {
  return text.length <= MAX_FINDING_CHARS
    ? text
    : `${text.slice(0, MAX_FINDING_CHARS)} …(ตัดทอนเพราะยาวเกินเพดานบรรทัดคำสั่ง)`;
}

const synthesisPrompt = (question: string, findings: string[]) =>
  `รวม finding ${findings.length} ก้อนนี้เป็นคำตอบเดียว ตอบโจทย์ '${question}' ` +
  `เป็นภาษาไทยกระชับแบบ bullet:\n\n${findings.join('\n\n---\n\n')}`;

/**
 * เรียก Maestro แล้วเก็บค่าใช้จ่ายสะสม
 * (worker เจ้าอื่นไม่รายงานค่าใช้จ่ายเป็น USD จึงนับเฉพาะ Maestro)
 */
function makeMaestro(ask: AskFn) {
  let total = 0;
  return {
    async call(prompt: string): Promise<AgentAnswer> {
      const a = await ask('maestro', prompt);
      total += a.cost ?? 0;
      return a;
    },
    get cost() {
      return total;
    },
  };
}

export async function runPipeline(
  question: string,
  emit: Emit,
  deps: PipelineDeps = {},
): Promise<void> {
  const { signal } = deps;
  const ask: AskFn =
    deps.ask ??
    ((key, task) => askOrMock(key, task, { ...deps.dispatchOptions, ...(signal ? { signal } : {}) }));

  const maestro = makeMaestro(ask);
  const aborted = () => signal?.aborted === true;

  try {
    // ── ① วางแผน ──
    emit({ type: 'phase', phase: 'plan' });
    emit({
      type: 'chat',
      from: 'maestro',
      to: 'ทีมทั้งหมด',
      text: `รับโจทย์แล้ว กำลังแตกเป็น subtask: ${question}`,
      tag: 'วางแผน',
    });

    const planned = await maestro.call(planPrompt(question));
    if (aborted()) return;

    if (!planned.ok) {
      emit({ type: 'error', text: `${AGENTS.maestro.name} วางแผนไม่สำเร็จ: ${planned.error ?? 'ไม่ทราบสาเหตุ'}` });
    }

    const tasks = parsePlan(planned.text, question);
    emit({ type: 'maestro_plan', text: `แตกโจทย์เป็น ${tasks.length} subtask แล้ว`, tasks });

    // ── ② มอบหมาย ──
    emit({ type: 'phase', phase: 'assign' });
    WORKERS.forEach((agent, i) => {
      const task = tasks[i]!;
      emit({ type: 'task_assigned', agent, task });
      emit({
        type: 'chat',
        from: 'maestro',
        to: AGENTS[agent].name,
        text: task,
        tag: 'มอบหมาย',
      });
    });
    if (aborted()) return;

    // ── ③ ทำงานขนาน ──
    emit({ type: 'phase', phase: 'work' });
    WORKERS.forEach((agent, i) => {
      emit({ type: 'worker_start', agent, cmdline: cmdline(agent, tasks[i]!) });
    });

    // allSettled + ยิงผลทันทีที่แต่ละตัวเสร็จ — worker ที่เร็วไม่ต้องรอตัวที่ช้า
    // และตัวที่ล้มก็ไม่ลากทั้งเส้นลงไปด้วย
    const results = await Promise.all(
      WORKERS.map(async (agent, i) => {
        const answer = await ask(agent, tasks[i]!).catch(
          (e: unknown): AgentAnswer => ({
            ok: false,
            text: String(e instanceof Error ? e.message : e),
            ms: 0,
            error: 'exception',
          }),
        );
        if (!aborted()) {
          emit({
            type: 'worker_result',
            agent,
            text: answer.text,
            ok: answer.ok,
            ms: answer.ms ?? 0,
            ...(answer.mock ? { mock: true } : {}),
          });
          emit({
            type: 'chat',
            from: agent,
            to: AGENTS.maestro.name,
            text: answer.ok ? answer.text : `ทำงานไม่สำเร็จ — ${answer.error ?? 'ไม่ทราบสาเหตุ'}`,
            tag: answer.mock ? 'MOCK' : 'รายงานผล',
          });
        }
        return { agent, answer };
      }),
    );
    if (aborted()) return;

    // ── ④ สังเคราะห์ ──
    emit({ type: 'phase', phase: 'synthesize' });
    const findings = results
      .filter((r) => r.answer.ok && r.answer.text.trim())
      .map((r) => `[${AGENTS[r.agent].name}]\n${clip(r.answer.text)}`);

    if (findings.length === 0) {
      emit({ type: 'error', text: 'ไม่มี worker ตัวไหนส่งผลกลับมาเลย — สังเคราะห์ไม่ได้' });
    } else {
      const synth = await maestro.call(synthesisPrompt(question, findings));
      if (aborted()) return;
      emit({
        type: 'result',
        text: synth.ok ? synth.text : `สังเคราะห์ไม่สำเร็จ — ${synth.error ?? 'ไม่ทราบสาเหตุ'}`,
      });
    }

    emit({ type: 'cost', total: maestro.cost });
    emit({ type: 'phase', phase: 'done' });
  } finally {
    emit({ type: 'done' });
  }
}
