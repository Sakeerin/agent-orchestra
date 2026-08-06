import { describe, it, expect } from 'vitest';

import { runQuest } from '../src/rpg.ts';
import type { AgentAnswer, AgentKey, QuestEvent } from '../src/types.ts';

const collect = () => {
  const events: QuestEvent[] = [];
  return { events, emit: (e: QuestEvent) => void events.push(e) };
};

const only = <T extends QuestEvent['type']>(events: QuestEvent[], t: T) =>
  events.filter((e) => e.type === t) as Extract<QuestEvent, { type: T }>[];

/**
 * Maestro ถูกเรียก 2 ครั้ง: ประเมินเลือกผู้กล้า แล้วสรุป verdict
 * ตัวช่วยนี้คุมได้ว่าแต่ละครั้งตอบอะไรและคิดเงินเท่าไหร่
 */
function script(opts: {
  pick?: string;
  verdict?: string;
  costs?: [number, number];
  hero?: Partial<AgentAnswer>;
  heroThrows?: boolean;
}) {
  const calls: AgentKey[] = [];
  let turn = 0;
  const [c1, c2] = opts.costs ?? [0.0864, 0.1039];

  const ask = async (key: AgentKey): Promise<AgentAnswer> => {
    calls.push(key);
    if (key === 'maestro') {
      const first = turn++ === 0;
      return {
        ok: true,
        ms: 5,
        cost: first ? c1 : c2,
        text: first ? (opts.pick ?? '{"agent":"cadenza","reason":"ต้องเจาะลึก"}') : (opts.verdict ?? 'คำวินิจฉัย'),
      };
    }
    if (opts.heroThrows) throw new Error('ผู้กล้าล้มกลางทาง');
    return { ok: true, text: `รายงานจาก ${key}`, ms: 1234, ...opts.hero };
  };

  return { ask, calls };
}

describe('runQuest — ลำดับการทำงาน', () => {
  it('เดินครบ evaluate → pick → work → report → done', async () => {
    const { emit, events } = collect();
    await runQuest('เควส', emit, { ask: script({}).ask });

    expect(only(events, 'phase').map((e) => e.phase)).toEqual([
      'evaluate',
      'pick',
      'work',
      'report',
      'done',
    ]);
    expect(events.at(-1)!.type).toBe('done');
  });

  it('ประกาศผู้กล้าที่เลือกพร้อมเหตุผล', async () => {
    const { emit, events } = collect();
    await runQuest('เควส', emit, {
      ask: script({ pick: '{"agent":"presto","reason":"งานนี้ต้องเร็ว"}' }).ask,
    });

    expect(only(events, 'pick')[0]).toMatchObject({ agent: 'presto', reason: 'งานนี้ต้องเร็ว' });
  });
});

describe('runQuest — routing ไม่ใช่ fan-out', () => {
  it('รัน CLI เฉพาะผู้กล้าที่ถูกเลือก ตัวอื่นต้องไม่ถูกเรียกเลย', async () => {
    const s = script({ pick: '{"agent":"tutti","reason":"ต้องมองกว้าง"}' });
    const { emit } = collect();
    await runQuest('เควส', emit, { ask: s.ask });

    expect(s.calls).toEqual(['maestro', 'tutti', 'maestro']);
    expect(s.calls).not.toContain('presto');
    expect(s.calls).not.toContain('cadenza');
  });

  it('สั่งให้ตัวละครเดินไปโต๊ะ ทำงาน แล้วเดินมารายงาน', async () => {
    const { emit, events } = collect();
    await runQuest('เควส', emit, { ask: script({ pick: '{"agent":"presto","reason":"ก"}' }).ask });

    expect(only(events, 'hero_move').map((e) => `${e.agent}:${e.to}`)).toEqual([
      'presto:desk',
      'presto:master',
    ]);
    expect(only(events, 'hero_working')[0]!.agent).toBe('presto');
  });

  it('ส่งคำสั่งจริงของผู้กล้าไปให้ UI โชว์', async () => {
    const { emit, events } = collect();
    await runQuest('เควส', emit, { ask: script({ pick: '{"agent":"presto","reason":"ก"}' }).ask });

    expect(only(events, 'hero_working')[0]!.cmdline).toContain('codex exec');
  });

  it('ส่งผลของผู้กล้าพร้อมเวลาที่ใช้', async () => {
    const { emit, events } = collect();
    await runQuest('เควส', emit, { ask: script({}).ask });

    expect(only(events, 'hero_result')[0]).toMatchObject({
      agent: 'cadenza',
      text: 'รายงานจาก cadenza',
      ms: 1234,
    });
  });

  it('ติดธง mock เมื่อผู้กล้าที่เลือกใช้ผลจำลอง', async () => {
    const { emit, events } = collect();
    await runQuest('เควส', emit, { ask: script({ hero: { mock: true } }).ask });

    expect(only(events, 'hero_result')[0]!.mock).toBe(true);
  });
});

describe('runQuest — ค่าใช้จ่ายและคำวินิจฉัย', () => {
  it('แยกค่าใช้จ่ายเป็นประเมิน / สรุป / รวม', async () => {
    const { emit, events } = collect();
    await runQuest('เควส', emit, { ask: script({ costs: [0.0864, 0.1039] }).ask });

    const cost = only(events, 'cost')[0]!;
    expect(cost.evaluate).toBeCloseTo(0.0864, 6);
    expect(cost.summarize).toBeCloseTo(0.1039, 6);
    expect(cost.total).toBeCloseTo(0.1903, 6);
  });

  it('ส่งคำวินิจฉัยของหัวหน้ากิลด์ออกมา', async () => {
    const { emit, events } = collect();
    await runQuest('เควส', emit, { ask: script({ verdict: 'สรุปว่าใช้ passkey' }).ask });

    expect(only(events, 'verdict')[0]!.text).toBe('สรุปว่าใช้ passkey');
  });

  it('ส่งรายงานของผู้กล้าเข้าไปให้หัวหน้ากิลด์สรุป', async () => {
    let summarizePrompt = '';
    let turn = 0;
    const { emit } = collect();
    await runQuest('เควส', emit, {
      ask: async (key, task) => {
        if (key === 'maestro') {
          if (turn++ === 1) summarizePrompt = task;
          return {
            ok: true,
            ms: 1,
            text: turn === 1 ? '{"agent":"tutti","reason":"ก"}' : 'สรุป',
          };
        }
        return { ok: true, text: 'รายงานฉบับเต็มของผู้กล้า', ms: 1 };
      },
    });

    expect(summarizePrompt).toContain('รายงานฉบับเต็มของผู้กล้า');
    expect(summarizePrompt).toContain('เควส');
  });
});

describe('runQuest — บันทึกการผจญภัย', () => {
  it('เขียน log ครบทุกจังหวะสำคัญ', async () => {
    const { emit, events } = collect();
    await runQuest('เควส', emit, { ask: script({ pick: '{"agent":"presto","reason":"เร็วดี"}' }).ask });

    const logs = only(events, 'log');
    expect(logs.length).toBeGreaterThanOrEqual(4);
    expect(logs[0]!.who).toBe('maestro');
    expect(logs.some((l) => l.text.includes('Presto'))).toBe(true);
    expect(logs.some((l) => l.who === 'presto')).toBe(true);
  });
});

describe('runQuest — ทนต่อความล้มเหลว', () => {
  it('ผู้กล้าโยน exception ก็ยังจบงานให้เรียบร้อย', async () => {
    const { emit, events } = collect();
    await runQuest('เควส', emit, { ask: script({ heroThrows: true }).ask });

    expect(only(events, 'hero_result')[0]!.text).toContain('ผู้กล้าล้มกลางทาง');
    expect(events.at(-1)!.type).toBe('done');
  });

  it('ผู้กล้าทำไม่สำเร็จ → แจ้ง error แต่ยังปิดงาน', async () => {
    const { emit, events } = collect();
    await runQuest('เควส', emit, {
      ask: script({ hero: { ok: false, text: '', error: 'not_installed' } }).ask,
    });

    expect(only(events, 'error')).toHaveLength(1);
    expect(events.at(-1)!.type).toBe('done');
  });

  it('หัวหน้ากิลด์ประเมินไม่ได้ ก็ยังเลือกผู้กล้าสำรองแล้วไปต่อ', async () => {
    const { emit, events } = collect();
    let turn = 0;
    await runQuest('เควส', emit, {
      ask: async (key) => {
        if (key === 'maestro') {
          return turn++ === 0
            ? { ok: false, text: '', ms: 1, error: 'not_installed' }
            : { ok: true, text: 'สรุป', ms: 1 };
        }
        return { ok: true, text: 'รายงาน', ms: 1 };
      },
    });

    expect(only(events, 'pick')).toHaveLength(1);
    expect(only(events, 'verdict')).toHaveLength(1);
  });

  it('ยกเลิกกลางคันแล้วหยุดยิง event ต่อ', async () => {
    const ac = new AbortController();
    const { emit, events } = collect();
    const p = runQuest('เควส', emit, {
      signal: ac.signal,
      ask: async (key) => {
        if (key === 'maestro') return { ok: true, text: '{"agent":"presto","reason":"ก"}', ms: 1 };
        await new Promise((r) => setTimeout(r, 400));
        return { ok: true, text: 'ช้า', ms: 400 };
      },
    });
    setTimeout(() => ac.abort(), 50);
    await p;

    expect(only(events, 'verdict')).toHaveLength(0);
    expect(events.at(-1)!.type).toBe('done');
  });
});
