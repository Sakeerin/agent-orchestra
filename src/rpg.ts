/**
 * rpg.ts — โหมด 3: กิลด์ผู้กล้า
 *
 * ต่างจากอีกสองโหมดตรงที่เป็น **routing ไม่ใช่ fan-out** — หัวหน้ากิลด์ประเมินเควส
 * แล้วเลือกผู้กล้าแค่ 1 คน มีแค่คนนั้นที่ได้ออกลุยจริง อีกสองคนนั่งรอที่กิลด์
 *
 * Maestro ถูกเรียก 2 ครั้ง (ประเมิน + สรุป) จึงต้องแยกค่าใช้จ่ายสองก้อน
 * เพื่อโชว์เป็น ประเมิน / สรุป / รวม ตามที่ออกแบบไว้
 */

import { AGENTS, cmdline } from './agents.js';
import { askOrMock, type DispatchOptions } from './dispatch.js';
import { parsePick } from './parsers.js';
import type { AgentAnswer, AgentKey, QuestEvent } from './types.js';

export type QuestEmit = (e: QuestEvent) => void;
export type AskFn = (key: AgentKey, task: string) => Promise<AgentAnswer>;

export interface QuestDeps {
  ask?: AskFn;
  signal?: AbortSignal;
  dispatchOptions?: DispatchOptions;
}

/** รายงานของผู้กล้าอาจยาวมาก — กันไม่ให้ล้นเพดานบรรทัดคำสั่งตอนส่งให้สรุป */
const MAX_REPORT_CHARS = 4500;

const evaluatePrompt = (question: string) =>
  'คุณคือหัวหน้ากิลด์ ต้องเลือกผู้กล้า 1 คนที่เหมาะกับเควสนี้ที่สุด. ' +
  'ตัวเลือก: presto = SCOUT ค้นเร็ว ว่องไว เหมาะกับงานสำรวจกว้าง ๆ, ' +
  'cadenza = MAGE เจาะลึก เหตุผลแน่น เหมาะกับงานวิเคราะห์ที่ต้องคิดละเอียด, ' +
  'tutti = SAGE รอบด้าน มองภาพกว้าง เหมาะกับงานที่ต้องชั่งน้ำหนักหลายมุม. ' +
  'ตอบเป็น JSON เท่านั้น รูปแบบ {"agent":"...","reason":"เหตุผลสั้น ๆ เป็นภาษาไทย"} ' +
  `ห้ามมีข้อความอื่น. เควส: ${question}`;

const verdictPrompt = (question: string, hero: string, report: string) =>
  `คุณคือหัวหน้ากิลด์ สรุปรายงานของ ${hero} ให้ผู้ว่าจ้างเข้าใจง่ายเป็นภาษาไทยแบบ bullet ` +
  `พร้อมปิดท้ายด้วยสรุปหนึ่งประโยค. เควส: '${question}'\n\nรายงานของผู้กล้า:\n${report.slice(0, MAX_REPORT_CHARS)}`;

export async function runQuest(
  question: string,
  emit: QuestEmit,
  deps: QuestDeps = {},
): Promise<void> {
  const { signal } = deps;
  const ask: AskFn =
    deps.ask ??
    ((key, task) =>
      askOrMock(key, task, { ...deps.dispatchOptions, ...(signal ? { signal } : {}) }));

  const aborted = () => signal?.aborted === true;
  let costEvaluate = 0;
  let costSummarize = 0;

  try {
    // ── ① ประเมินเควส ──
    emit({ type: 'phase', phase: 'evaluate' });
    emit({
      type: 'log',
      who: 'maestro',
      text: `หัวหน้ากิลด์ ${AGENTS.maestro.name} เพ่งมองเควส แล้วประเมินว่าใครในปาร์ตี้เหมาะที่สุด…`,
    });

    const evaluated = await ask('maestro', evaluatePrompt(question));
    costEvaluate = evaluated.cost ?? 0;
    if (aborted()) return;

    // parsePick มี fallback ในตัว — ประเมินพลาดก็ยังเดินเกมต่อได้
    const pick = parsePick(evaluated.text);
    const hero = AGENTS[pick.agent];

    // ── ② เลือกผู้กล้า ──
    emit({ type: 'phase', phase: 'pick' });
    emit({ type: 'pick', agent: pick.agent, reason: pick.reason });
    emit({
      type: 'log',
      who: 'maestro',
      text: `เลือก ${hero.icon} ${hero.name} ให้ออกเดินทาง! — ${pick.reason}`,
    });

    // ── ③ ผจญภัย ──
    emit({ type: 'phase', phase: 'work' });
    emit({ type: 'hero_move', agent: pick.agent, to: 'desk' });
    emit({ type: 'hero_working', agent: pick.agent, cmdline: cmdline(pick.agent, question) });
    emit({
      type: 'log',
      who: pick.agent,
      text: `${hero.icon} ${hero.name} กลับไปที่โต๊ะ เริ่มลงมือทำเควสแล้ว…`,
    });

    const report = await ask(pick.agent, question).catch(
      (e: unknown): AgentAnswer => ({
        ok: false,
        text: String(e instanceof Error ? e.message : e),
        ms: 0,
        error: 'exception',
      }),
    );
    if (aborted()) return;

    emit({
      type: 'hero_result',
      agent: pick.agent,
      text: report.text,
      ms: report.ms ?? 0,
      ...(report.mock ? { mock: true } : {}),
    });

    if (!report.ok) {
      emit({ type: 'error', text: `${hero.name} ทำเควสไม่สำเร็จ — ${report.error ?? 'ไม่ทราบสาเหตุ'}` });
    }

    // ── ④ รายงานผล ──
    emit({ type: 'phase', phase: 'report' });
    emit({ type: 'hero_move', agent: pick.agent, to: 'master' });
    emit({
      type: 'log',
      who: pick.agent,
      text: `${hero.icon} ${hero.name} เดินมารายงานผลให้หัวหน้ากิลด์!`,
    });

    // ── ⑤ บทสรุป ──
    const summarized = await ask(
      'maestro',
      verdictPrompt(question, hero.name, report.text || '(ผู้กล้าไม่ได้ส่งรายงานกลับมา)'),
    );
    costSummarize = summarized.cost ?? 0;
    if (aborted()) return;

    emit({
      type: 'verdict',
      text: summarized.ok ? summarized.text : `สรุปไม่สำเร็จ — ${summarized.error ?? 'ไม่ทราบสาเหตุ'}`,
    });
    emit({
      type: 'log',
      who: 'maestro',
      text: 'หัวหน้ากิลด์สรุปผลเควสเรียบร้อย',
    });
    emit({
      type: 'cost',
      evaluate: costEvaluate,
      summarize: costSummarize,
      total: costEvaluate + costSummarize,
    });
    emit({ type: 'phase', phase: 'done' });
  } finally {
    emit({ type: 'done' });
  }
}
