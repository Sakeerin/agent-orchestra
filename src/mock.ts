/**
 * mock.ts — ตัวแทนเวลา CLI จริงใช้งานไม่ได้
 *
 * บนเครื่องพัฒนาบางเครื่องมี CLI ครบไม่หมด (เช่นเครื่องนี้: opencode segfault,
 * agy ไม่ได้ติดตั้ง) ถ้าไม่มีชั้นนี้จะ demo โหมด Pipeline ที่ต้องเห็น worker
 * ทำงานขนานกัน 3 ตัวไม่ได้เลย
 *
 * กติกาเหล็ก: ผลจำลอง **ต้องดูออกว่าเป็นของปลอม** ทั้งจากธง `mock` (ให้ UI
 * ขึ้นป้าย MOCK) และจากตัวเนื้อความเอง (เผื่อมีคน copy ข้อความออกไปที่อื่น)
 */

import type { AgentAnswer, AgentKey } from './types.js';

/** ช่วงหน่วงเวลา — ต่างกันพอให้เห็นว่าการ์ดแต่ละใบทยอยเสร็จไม่พร้อมกัน */
export const MOCK_DELAY_MS = { min: 2000, max: 6000 } as const;

export interface MockOptions {
  /** ปิดการหน่วงเวลาตอนเทสต์ */
  delay?: boolean;
  signal?: AbortSignal;
  /** เหตุผลที่ต้อง mock เช่น 'opencode: segfault' — UI เอาไปทำ tooltip */
  reason?: string;
}

/** มุมมองประจำตัวของแต่ละ worker — ให้ผลจำลองยังสะท้อนคาแรกเตอร์ที่ออกแบบไว้ */
const ANGLE: Record<AgentKey, { lens: string; bullets: string[] }> = {
  maestro: {
    lens: 'สรุปภาพรวม',
    bullets: ['ประเด็นหลักที่ต้องตัดสินใจ', 'ข้อแลกเปลี่ยนที่สำคัญ', 'ข้อเสนอแนะ'],
  },
  presto: {
    lens: 'สำรวจเร็ว · ecosystem และความพร้อมใช้',
    bullets: ['ตัวเลือกที่คนใช้กันจริงตอนนี้', 'ความพร้อมของเครื่องมือรอบข้าง', 'ความเร็วในการเริ่มงาน'],
  },
  cadenza: {
    lens: 'เจาะลึก · เหตุผลและความเสี่ยง',
    bullets: ['กลไกเบื้องหลังที่ต้องเข้าใจ', 'จุดที่มักพลาดกัน', 'เงื่อนไขที่ทำให้เลือกผิด'],
  },
  tutti: {
    lens: 'มองรอบด้าน · ความยั่งยืนระยะยาว',
    bullets: ['ผลต่อทีมและการดูแลระยะยาว', 'ต้นทุนแฝงที่มองไม่เห็นตอนแรก', 'ทางออกที่ยืดหยุ่นพอ'],
  },
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<'done' | 'aborted'>((resolve) => {
    if (signal?.aborted) return resolve('aborted');
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve('done');
    }, ms);
    function onAbort() {
      clearTimeout(t);
      resolve('aborted');
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/** หน่วงคงที่ต่อ agent (ไม่สุ่ม) — เทสต์เดาผลได้ แต่ยังเห็นว่าเสร็จไม่พร้อมกัน */
function delayFor(key: AgentKey): number {
  const order = ['maestro', 'presto', 'cadenza', 'tutti'].indexOf(key);
  const span = MOCK_DELAY_MS.max - MOCK_DELAY_MS.min;
  return MOCK_DELAY_MS.min + Math.round((span * order) / 3);
}

export async function mockAnswer(
  key: AgentKey,
  task: string,
  opts: MockOptions = {},
): Promise<AgentAnswer> {
  const started = Date.now();

  if (opts.delay !== false) {
    if ((await sleep(delayFor(key), opts.signal)) === 'aborted') {
      return { ok: false, text: '', mock: true, ms: Date.now() - started, error: 'aborted' };
    }
  }

  const angle = ANGLE[key];
  const text = [
    `[MOCK] ผลจำลอง — CLI ตัวจริงของ agent นี้ใช้งานไม่ได้บนเครื่องนี้`,
    ``,
    `โจทย์ที่ได้รับ: ${task}`,
    `มุมที่รับผิดชอบ: ${angle.lens}`,
    ``,
    ...angle.bullets.map((b) => `• ${b}`),
    ``,
    `หมายเหตุ: ข้อความนี้ไม่ได้มาจากโมเดลจริง ห้ามนำไปใช้อ้างอิง`,
  ].join('\n');

  return {
    ok: true,
    text,
    mock: true,
    ms: Date.now() - started,
    ...(opts.reason ? { error: opts.reason } : {}),
  };
}
