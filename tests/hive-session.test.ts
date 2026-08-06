import { describe, it, expect } from 'vitest';

import { runHiveSession, type HiveRunner } from '../src/hive-session.ts';
import type { HiveEvent } from '../src/types.ts';

const collect = () => {
  const events: HiveEvent[] = [];
  return { events, emit: (e: HiveEvent) => void events.push(e) };
};

const only = <T extends HiveEvent['type']>(events: HiveEvent[], t: T) =>
  events.filter((e) => e.type === t) as Extract<HiveEvent, { type: T }>[];

/** จำลอง claude โดยเรียก handler ตามลำดับที่กำหนด แทนการ spawn จริง */
const scripted =
  (script: (h: Parameters<HiveRunner>[1]) => void): HiveRunner =>
  async (_prompt, h) => {
    script(h);
  };

describe('runHiveSession — ลำดับ event', () => {
  it('ข้อความก่อน delegate เป็น "แผน" หลัง delegate เป็น "สังเคราะห์"', async () => {
    const { emit, events } = collect();
    await runHiveSession('โจทย์', emit, {
      run: scripted((h) => {
        h.onText?.('จะแตกเป็น 3 มุม');
        h.onSpawn?.('t1', 'researcher', 'มุมที่หนึ่ง');
        h.onResult?.('t1', 'ผลมุมหนึ่ง', false);
        h.onText?.('สรุปได้ว่า…');
        h.onDone?.('คำตอบสุดท้าย', 0.42, false);
      }),
    });

    const kinds = only(events, 'main_text').map((e) => e.kind);
    expect(kinds).toEqual(['plan', 'synthesis']);
  });

  it('ยิง phase delegate ครั้งเดียวตอน spawn ตัวแรก แล้วตามด้วย work', async () => {
    const { emit, events } = collect();
    await runHiveSession('โจทย์', emit, {
      run: scripted((h) => {
        h.onSpawn?.('t1', 'researcher', 'ก');
        h.onSpawn?.('t2', 'researcher', 'ข');
        h.onDone?.('จบ', 0.1, false);
      }),
    });

    const phases = only(events, 'phase').map((e) => e.phase);
    expect(phases.filter((p) => p === 'delegate')).toHaveLength(1);
    expect(phases).toContain('work');
    expect(phases).toContain('synthesize');
  });

  it('ให้เลข index กับ sub-agent ตามลำดับที่ถูก spawn', async () => {
    const { emit, events } = collect();
    await runHiveSession('โจทย์', emit, {
      run: scripted((h) => {
        h.onSpawn?.('t1', 'researcher', 'ก');
        h.onSpawn?.('t2', 'researcher', 'ข');
        h.onSpawn?.('t3', 'researcher', 'ค');
        h.onDone?.('จบ', 0, false);
      }),
    });

    expect(only(events, 'spawn').map((e) => e.index)).toEqual([0, 1, 2]);
    expect(only(events, 'spawn').map((e) => e.id)).toEqual(['t1', 't2', 't3']);
  });

  it('ส่งต่อผลของ sub-agent พร้อมสถานะผิดพลาด', async () => {
    const { emit, events } = collect();
    await runHiveSession('โจทย์', emit, {
      run: scripted((h) => {
        h.onSpawn?.('t1', 'researcher', 'ก');
        h.onResult?.('t1', 'พัง', true);
        h.onDone?.('จบ', 0, false);
      }),
    });

    expect(only(events, 'subagent_result')[0]).toMatchObject({
      id: 't1',
      result: 'พัง',
      error: true,
    });
  });

  it('ส่งคำตอบสุดท้ายกับค่าใช้จ่าย แล้วปิดท้ายด้วย done', async () => {
    const { emit, events } = collect();
    await runHiveSession('โจทย์', emit, {
      run: scripted((h) => h.onDone?.('คำตอบ', 1.2812, false)),
    });

    expect(only(events, 'result')[0]!.text).toBe('คำตอบ');
    expect(only(events, 'cost')[0]!.total).toBeCloseTo(1.2812, 6);
    expect(events.at(-1)!.type).toBe('done');
  });
});

describe('runHiveSession — เคสที่ต้องบอกผู้ใช้ให้รู้', () => {
  it('เตือนเมื่อ Claude ตอบเองโดยไม่ยอม spawn sub-agent เลย', async () => {
    const { emit, events } = collect();
    await runHiveSession('โจทย์', emit, {
      run: scripted((h) => {
        h.onText?.('ผมตอบเองเลยนะ');
        h.onDone?.('คำตอบ', 0.05, false);
      }),
    });

    const note = only(events, 'main_text').find((e) => e.kind === 'note');
    expect(note).toBeDefined();
    expect(note!.text).toContain('sub-agent');
  });

  it('ไม่เตือนเมื่อมีการ spawn จริง', async () => {
    const { emit, events } = collect();
    await runHiveSession('โจทย์', emit, {
      run: scripted((h) => {
        h.onSpawn?.('t1', 'researcher', 'ก');
        h.onDone?.('คำตอบ', 0.05, false);
      }),
    });

    expect(only(events, 'main_text').filter((e) => e.kind === 'note')).toHaveLength(0);
  });

  it('บอกว่าทำงานไม่สำเร็จเมื่อจบแบบ error และไม่มีคำตอบ', async () => {
    const { emit, events } = collect();
    await runHiveSession('โจทย์', emit, {
      run: scripted((h) => h.onDone?.('', 0, true)),
    });

    expect(only(events, 'result')[0]!.text).toContain('ไม่สำเร็จ');
  });

  it('ส่ง main_text kind error เมื่อ claude พัง', async () => {
    const { emit, events } = collect();
    await runHiveSession('โจทย์', emit, {
      run: scripted((h) => h.onError?.('ไม่พบคำสั่ง claude')),
    });

    const err = only(events, 'main_text').find((e) => e.kind === 'error');
    expect(err!.text).toContain('ไม่พบคำสั่ง claude');
    expect(events.at(-1)!.type).toBe('done');
  });

  it('ยิง done เสมอแม้ตัวรันจะโยน exception', async () => {
    const { emit, events } = collect();
    await runHiveSession('โจทย์', emit, {
      run: async () => {
        throw new Error('ระเบิด');
      },
    });

    expect(events.at(-1)!.type).toBe('done');
    expect(only(events, 'main_text').some((e) => e.text.includes('ระเบิด'))).toBe(true);
  });
});

describe('runHiveSession — prompt ที่ส่งให้ claude', () => {
  it('สั่งให้ใช้ Task tool กระจายงานและใส่โจทย์ของผู้ใช้เข้าไป', async () => {
    let seen = '';
    const { emit } = collect();
    await runHiveSession('เปรียบเทียบ React กับ Vue', emit, {
      run: async (prompt, h) => {
        seen = prompt;
        h.onDone?.('x', 0, false);
      },
    });

    expect(seen).toContain('Task tool');
    expect(seen).toContain('sub-agent');
    expect(seen).toContain('เปรียบเทียบ React กับ Vue');
  });
});
