import { describe, it, expect } from 'vitest';

import { runPipeline } from '../src/orchestrate.ts';
import type { AgentAnswer, AgentKey, PipelineEvent } from '../src/types.ts';

/** ตัวช่วยสร้าง ask ปลอมที่คุมได้ว่าแต่ละ agent ตอบอะไร และตอบช้าแค่ไหน */
function fakeAsk(spec: Partial<Record<AgentKey, Partial<AgentAnswer> & { delayMs?: number }>>) {
  const calls: Array<{ key: AgentKey; task: string }> = [];
  const ask = async (key: AgentKey, task: string): Promise<AgentAnswer> => {
    calls.push({ key, task });
    const s = spec[key] ?? {};
    if (s.delayMs) await new Promise((r) => setTimeout(r, s.delayMs));
    return { ok: true, text: `ผลจาก ${key}`, ms: 10, ...s };
  };
  return { ask, calls };
}

/** Maestro ถูกเรียก 2 ครั้ง: วางแผน แล้วสังเคราะห์ — ตอบคนละอย่าง */
function maestroScript(planText: string, synthText: string, costs: [number, number]) {
  let turn = 0;
  return async (key: AgentKey, _task: string): Promise<AgentAnswer> => {
    if (key !== 'maestro') return { ok: true, text: `ผลจาก ${key}`, ms: 5 };
    const first = turn++ === 0;
    return {
      ok: true,
      text: first ? planText : synthText,
      cost: first ? costs[0] : costs[1],
      ms: 5,
    };
  };
}

const collect = () => {
  const events: PipelineEvent[] = [];
  return { events, emit: (e: PipelineEvent) => void events.push(e) };
};

const typesOf = (events: PipelineEvent[]) => events.map((e) => e.type);
const only = <T extends PipelineEvent['type']>(events: PipelineEvent[], t: T) =>
  events.filter((e) => e.type === t) as Extract<PipelineEvent, { type: T }>[];

describe('runPipeline — ลำดับการทำงาน', () => {
  it('เดินครบ plan → assign → work → synthesize → done', async () => {
    const { emit, events } = collect();
    await runPipeline('โจทย์', emit, { ask: maestroScript('["ก","ข","ค"]', 'คำตอบรวม', [0.1, 0.2]) });

    const phases = only(events, 'phase').map((e) => e.phase);
    expect(phases).toEqual(['plan', 'assign', 'work', 'synthesize', 'done']);
    expect(typesOf(events).at(-1)).toBe('done');
  });

  it('ประกาศแผนพร้อม subtask ครบ 3 อัน', async () => {
    const { emit, events } = collect();
    await runPipeline('โจทย์', emit, { ask: maestroScript('["ก","ข","ค"]', 'รวม', [0.1, 0.2]) });

    const plan = only(events, 'maestro_plan')[0]!;
    expect(plan.tasks).toEqual(['ก', 'ข', 'ค']);
  });

  it('จ่าย subtask ให้ worker ครบทั้ง 3 ตัว ตัวละอัน', async () => {
    const { emit, events } = collect();
    await runPipeline('โจทย์', emit, { ask: maestroScript('["ก","ข","ค"]', 'รวม', [0.1, 0.2]) });

    const assigned = only(events, 'task_assigned');
    expect(assigned.map((e) => e.agent)).toEqual(['presto', 'cadenza', 'tutti']);
    expect(assigned.map((e) => e.task)).toEqual(['ก', 'ข', 'ค']);
  });

  it('ส่งคำสั่งจริงที่จะรันไปกับ worker_start ให้ UI โชว์', async () => {
    const { emit, events } = collect();
    await runPipeline('โจทย์', emit, { ask: maestroScript('["ก","ข","ค"]', 'รวม', [0.1, 0.2]) });

    const start = only(events, 'worker_start').find((e) => e.agent === 'presto')!;
    expect(start.cmdline).toContain('codex exec');
  });
});

describe('runPipeline — ทำงานขนานจริง', () => {
  it('worker ที่เสร็จก่อนต้องส่งผลออกก่อน ไม่รอเพื่อน', async () => {
    const { emit, events } = collect();
    await runPipeline('โจทย์', emit, {
      ask: fakeAsk({
        maestro: { text: '["ก","ข","ค"]' },
        presto: { delayMs: 150, text: 'ช้าสุด' },
        cadenza: { delayMs: 10, text: 'เร็วสุด' },
        tutti: { delayMs: 80, text: 'กลาง' },
      }).ask,
    });

    expect(only(events, 'worker_result').map((e) => e.agent)).toEqual([
      'cadenza',
      'tutti',
      'presto',
    ]);
  });

  it('ยิง worker ทั้ง 3 พร้อมกัน ไม่ใช่ไล่ทีละตัว', async () => {
    const started = Date.now();
    const { emit } = collect();
    await runPipeline('โจทย์', emit, {
      ask: fakeAsk({
        maestro: { text: '["ก","ข","ค"]' },
        presto: { delayMs: 200 },
        cadenza: { delayMs: 200 },
        tutti: { delayMs: 200 },
      }).ask,
    });
    // ถ้าไล่ทีละตัวจะใช้เวลา ~600ms
    expect(Date.now() - started).toBeLessThan(450);
  });
});

describe('runPipeline — ทนต่อความล้มเหลว', () => {
  it('worker ล้มตัวเดียวไม่ทำให้ทั้งเส้นพัง ยังได้คำตอบสุดท้าย', async () => {
    const { emit, events } = collect();
    await runPipeline('โจทย์', emit, {
      ask: fakeAsk({
        maestro: { text: '["ก","ข","ค"]' },
        cadenza: { ok: false, text: '', error: 'opencode: segfault' },
      }).ask,
    });

    const failed = only(events, 'worker_result').find((e) => e.agent === 'cadenza')!;
    expect(failed.ok).toBe(false);
    expect(only(events, 'result')).toHaveLength(1);
    expect(typesOf(events)).not.toContain('error');
  });

  it('worker ที่โยน exception ก็ถูกจับ ไม่หลุดออกไปข้างนอก', async () => {
    const { emit, events } = collect();
    await runPipeline('โจทย์', emit, {
      ask: async (key) => {
        if (key === 'tutti') throw new Error('ระเบิด');
        if (key === 'maestro') return { ok: true, text: '["ก","ข","ค"]', ms: 1 };
        return { ok: true, text: 'ปกติ', ms: 1 };
      },
    });

    const t = only(events, 'worker_result').find((e) => e.agent === 'tutti')!;
    expect(t.ok).toBe(false);
    expect(t.text).toContain('ระเบิด');
    expect(only(events, 'result')).toHaveLength(1);
  });

  it('ส่ง event error เมื่อ Maestro วางแผนไม่ได้เลย แต่ยังจบงานให้เรียบร้อย', async () => {
    const { emit, events } = collect();
    await runPipeline('โจทย์', emit, {
      ask: async (key) =>
        key === 'maestro'
          ? { ok: false, text: '', ms: 1, error: 'not_installed' }
          : { ok: true, text: 'x', ms: 1 },
    });

    expect(only(events, 'error')).toHaveLength(1);
    expect(typesOf(events).at(-1)).toBe('done');
  });

  it('ติดธง mock มากับผลของ worker ที่ใช้ผลจำลอง', async () => {
    const { emit, events } = collect();
    await runPipeline('โจทย์', emit, {
      ask: fakeAsk({ maestro: { text: '["ก","ข","ค"]' }, tutti: { mock: true } }).ask,
    });

    expect(only(events, 'worker_result').find((e) => e.agent === 'tutti')!.mock).toBe(true);
  });
});

describe('runPipeline — ค่าใช้จ่ายและคำตอบ', () => {
  it('รวมค่าใช้จ่ายจากการเรียก Maestro ทั้งสองครั้ง', async () => {
    const { emit, events } = collect();
    await runPipeline('โจทย์', emit, {
      ask: maestroScript('["ก","ข","ค"]', 'คำตอบรวม', [0.0864, 0.1039]),
    });

    expect(only(events, 'cost')[0]!.total).toBeCloseTo(0.1903, 6);
  });

  it('ส่งคำตอบสังเคราะห์ออกมาเป็น event result', async () => {
    const { emit, events } = collect();
    await runPipeline('โจทย์', emit, {
      ask: maestroScript('["ก","ข","ค"]', 'นี่คือคำตอบสุดท้าย', [0.1, 0.2]),
    });

    expect(only(events, 'result')[0]!.text).toBe('นี่คือคำตอบสุดท้าย');
  });

  it('ส่ง finding ของ worker ที่สำเร็จเข้าไปให้ Maestro สังเคราะห์', async () => {
    const seen: string[] = [];
    const { emit } = collect();
    let turn = 0;
    await runPipeline('โจทย์', emit, {
      ask: async (key, task) => {
        if (key === 'maestro') {
          seen.push(task);
          return { ok: true, text: turn++ === 0 ? '["ก","ข","ค"]' : 'รวม', ms: 1 };
        }
        return { ok: true, text: `finding-${key}`, ms: 1 };
      },
    });

    expect(seen[1]).toContain('finding-presto');
    expect(seen[1]).toContain('finding-cadenza');
    expect(seen[1]).toContain('finding-tutti');
  });

  it('finding ของทุกตัวต้องไปถึง Maestro แม้ตัวหนึ่งจะยาวมาก', async () => {
    // เคสจริงที่เคยพัง: finding ของ codex ยาวเกินเพดาน แล้วกินที่ของอีก 2 ตัวจนหาย
    const seen: string[] = [];
    let turn = 0;
    const { emit } = collect();
    await runPipeline('โจทย์', emit, {
      ask: async (key, task) => {
        if (key === 'maestro') {
          seen.push(task);
          return { ok: true, text: turn++ === 0 ? '["ก","ข","ค"]' : 'รวม', ms: 1 };
        }
        return { ok: true, text: key === 'presto' ? 'ยาว'.repeat(4000) : `finding-${key}`, ms: 1 };
      },
    });

    const synthPrompt = seen[1]!;
    expect(synthPrompt).toContain('Presto');
    expect(synthPrompt).toContain('finding-cadenza');
    expect(synthPrompt).toContain('finding-tutti');
  });

  it('บอกให้เห็นตรง ๆ เมื่อ finding ถูกตัดทอน ไม่ตัดเงียบ ๆ', async () => {
    const seen: string[] = [];
    let turn = 0;
    const { emit } = collect();
    await runPipeline('โจทย์', emit, {
      ask: async (key, task) => {
        if (key === 'maestro') {
          seen.push(task);
          return { ok: true, text: turn++ === 0 ? '["ก","ข","ค"]' : 'รวม', ms: 1 };
        }
        return { ok: true, text: 'ยาว'.repeat(4000), ms: 1 };
      },
    });

    expect(seen[1]).toContain('ตัดทอน');
  });

  it('ยกเลิกกลางคันแล้วไม่ยิง event ต่อ', async () => {
    const ac = new AbortController();
    const { emit, events } = collect();
    const p = runPipeline('โจทย์', emit, {
      signal: ac.signal,
      ask: fakeAsk({ maestro: { text: '["ก","ข","ค"]' }, presto: { delayMs: 400 } }).ask,
    });
    setTimeout(() => ac.abort(), 50);
    await p;

    expect(only(events, 'result')).toHaveLength(0);
    expect(typesOf(events).at(-1)).toBe('done');
  });
});
