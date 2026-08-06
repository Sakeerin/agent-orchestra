import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { blockText, createStreamPump, sanitizeToolResult } from '../src/hive.ts';

const CLI_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'cli');
const REAL_STREAM = readFileSync(join(CLI_DIR, 'hive.stream.jsonl'), 'utf8');

/** เก็บทุก callback ที่ถูกเรียก เพื่อตรวจทั้งชนิดและลำดับ */
function recorder() {
  const texts: string[] = [];
  const spawns: Array<{ id: string; type: string; task: string }> = [];
  const results: Array<{ id: string; result: string; isError: boolean }> = [];
  const dones: Array<{ result: string; cost: number; isError: boolean }> = [];
  return {
    texts,
    spawns,
    results,
    dones,
    handlers: {
      onText: (text: string) => void texts.push(text),
      onSpawn: (id: string, type: string, task: string) => void spawns.push({ id, type, task }),
      onResult: (id: string, result: string, isError: boolean) =>
        void results.push({ id, result, isError }),
      onDone: (result: string, cost: number, isError: boolean) =>
        void dones.push({ result, cost, isError }),
    },
  };
}

const feed = (chunks: string[]) => {
  const rec = recorder();
  const pump = createStreamPump(rec.handlers);
  for (const c of chunks) pump(c);
  return rec;
};

describe('createStreamPump — stream จริงของ claude', () => {
  it('จับ sub-agent ที่ถูก spawn ครบทุกตัวจาก stream จริง', () => {
    const rec = feed([REAL_STREAM]);
    expect(rec.spawns).toHaveLength(2);
    expect(rec.spawns[0]!.type).toBe('general-purpose');
    expect(rec.spawns[0]!.task).toBe('ตอบคำว่าแดง');
    expect(rec.spawns[0]!.id).toMatch(/^toolu_/);
  });

  it('จับคู่ผลของ sub-agent กลับไปที่ตัวที่ spawn ด้วย tool_use_id', () => {
    const rec = feed([REAL_STREAM]);
    expect(rec.results).toHaveLength(2);
    expect(rec.results.map((r) => r.id)).toEqual(rec.spawns.map((s) => s.id));
    expect(rec.results[0]!.result).toContain('แดง');
  });

  it('ปิดท้ายด้วย onDone พร้อมคำตอบและค่าใช้จ่ายจริง', () => {
    const rec = feed([REAL_STREAM]);
    expect(rec.dones).toHaveLength(1);
    expect(rec.dones[0]!.result).toBe('แดง, น้ำเงิน');
    expect(rec.dones[0]!.cost).toBeCloseTo(0.2968067, 5);
    expect(rec.dones[0]!.isError).toBe(false);
  });

  it('onText เอาเฉพาะข้อความของ orchestrator ไม่เอาบทสนทนาของ sub-agent', () => {
    const rec = feed([REAL_STREAM]);
    // ในสตรีมจริงมี text ของ sub-agent ปนอยู่ 2 ก้อน (parent_tool_use_id ไม่ใช่ null)
    expect(rec.texts).toEqual(['แดง, น้ำเงิน']);
    expect(rec.texts.join('')).not.toContain('ห้ามใช้เครื่องมือ');
  });

  it('ประกอบบรรทัดที่ถูกตัดคร่อม chunk กลับได้ถูกต้อง', () => {
    const mid = Math.floor(REAL_STREAM.length / 2);
    const whole = feed([REAL_STREAM]);
    const split = feed([REAL_STREAM.slice(0, mid), REAL_STREAM.slice(mid)]);
    expect(split.spawns).toEqual(whole.spawns);
    expect(split.dones).toEqual(whole.dones);
  });

  it('ทนต่อการป้อนทีละตัวอักษร', () => {
    const rec = feed([...REAL_STREAM]);
    expect(rec.spawns).toHaveLength(2);
    expect(rec.dones).toHaveLength(1);
  });
});

describe('createStreamPump — เคสขอบ', () => {
  const ev = (o: unknown) => `${JSON.stringify(o)}\n`;

  it('ข้ามบรรทัดที่ไม่ใช่ JSON โดยไม่ล้ม', () => {
    const rec = feed(['ไม่ใช่ JSON\n', '\n', ev({ type: 'result', result: 'ok', total_cost_usd: 1 })]);
    expect(rec.dones[0]!.result).toBe('ok');
  });

  it('รับ tool ชื่อ Task ด้วย ไม่ใช่แค่ Agent', () => {
    const rec = feed([
      ev({
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'toolu_x',
              name: 'Task',
              input: { subagent_type: 'researcher', description: 'งานวิจัย' },
            },
          ],
        },
      }),
    ]);
    expect(rec.spawns[0]).toMatchObject({ id: 'toolu_x', type: 'researcher', task: 'งานวิจัย' });
  });

  it('ไม่นับ tool อื่นเป็นการ spawn sub-agent', () => {
    const rec = feed([
      ev({
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [{ type: 'tool_use', id: 'toolu_y', name: 'Read', input: { file_path: 'a.ts' } }],
        },
      }),
    ]);
    expect(rec.spawns).toHaveLength(0);
  });

  it('ใช้ prompt แทนเมื่อไม่มี description', () => {
    const rec = feed([
      ev({
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_use', id: 'toolu_z', name: 'Agent', input: { prompt: 'ทำงานนี้หน่อย' } },
          ],
        },
      }),
    ]);
    expect(rec.spawns[0]).toMatchObject({ type: 'sub-agent', task: 'ทำงานนี้หน่อย' });
  });

  it('ไม่ยิง onResult สำหรับ tool_result ของ tool ที่ไม่ได้ spawn sub-agent', () => {
    const rec = feed([
      ev({
        type: 'user',
        parent_tool_use_id: null,
        message: {
          content: [{ type: 'tool_result', tool_use_id: 'toolu_ไม่รู้จัก', content: 'ผลอะไรสักอย่าง' }],
        },
      }),
    ]);
    expect(rec.results).toHaveLength(0);
  });

  it('ส่งต่อ is_error ของ tool_result', () => {
    const spawn = ev({
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        content: [{ type: 'tool_use', id: 'toolu_e', name: 'Agent', input: { description: 'ง' } }],
      },
    });
    const fail = ev({
      type: 'user',
      parent_tool_use_id: null,
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_e', is_error: true, content: 'พังแล้ว' },
        ],
      },
    });
    expect(feed([spawn, fail]).results[0]).toMatchObject({ isError: true, result: 'พังแล้ว' });
  });

  it('onDone รายงาน isError เมื่อ session จบแบบผิดพลาด', () => {
    const rec = feed([ev({ type: 'result', is_error: true, result: '', total_cost_usd: 0.01 })]);
    expect(rec.dones[0]).toMatchObject({ isError: true, cost: 0.01 });
  });

  it('ไม่สนใจ event ชนิดอื่น เช่น system กับ rate_limit_event', () => {
    const rec = feed([ev({ type: 'system', subtype: 'init' }), ev({ type: 'rate_limit_event' })]);
    expect([rec.texts, rec.spawns, rec.results, rec.dones].every((a) => a.length === 0)).toBe(true);
  });
});

describe('blockText', () => {
  it('รับ content ที่เป็น string ตรง ๆ', () => {
    expect(blockText('  ข้อความ  ')).toBe('ข้อความ');
  });

  it('ต่อ array ของ block ให้เป็นข้อความเดียว', () => {
    expect(blockText([{ type: 'text', text: 'บรรทัดหนึ่ง' }, { type: 'text', text: 'บรรทัดสอง' }])).toBe(
      'บรรทัดหนึ่ง\nบรรทัดสอง',
    );
  });

  it('รับ object เดี่ยวที่มีฟิลด์ text', () => {
    expect(blockText({ text: 'เดี่ยว' })).toBe('เดี่ยว');
  });

  it('คืนสตริงว่างเมื่อรับค่าที่ไม่มีข้อความ', () => {
    expect(blockText(null)).toBe('');
    expect(blockText(undefined)).toBe('');
    expect(blockText(42)).toBe('');
  });
});

describe('sanitizeToolResult — กัน metadata ภายในหลุดขึ้นจอ', () => {
  it('ตัดบรรทัด agentId ที่บอกให้เรียก SendMessage ออก', () => {
    const raw =
      'แดง\nagentId: adb9aeccf654ae52b (use SendMessage with to: ' +
      "'adb9aeccf654ae52b', summary: '<5-10 word recap>' to continue this agent)";
    const clean = sanitizeToolResult(raw);
    expect(clean).toBe('แดง');
    expect(clean).not.toContain('adb9aeccf654ae52b');
  });

  it('ตัดบล็อก usage ออก', () => {
    const raw = 'คำตอบ\n<usage>subagent_tokens: 19593\ntool_uses: 0\nduration_ms: 3358</usage>';
    expect(sanitizeToolResult(raw)).toBe('คำตอบ');
  });

  it('ตัด path ของไฟล์ transcript ออก ไม่ให้โครงสร้างเครื่องรั่ว', () => {
    const raw = 'ผลลัพธ์ output_file: /private/tmp/claude-501-/tasks/a9f924.output';
    const clean = sanitizeToolResult(raw);
    expect(clean).not.toContain('/private/tmp');
    expect(clean).toContain('ผลลัพธ์');
  });

  it('ตัด path แบบ Windows ออกด้วย', () => {
    const raw = 'ผลลัพธ์ output_file: C:\\Users\\someone\\AppData\\tasks\\a9f924.output';
    expect(sanitizeToolResult(raw)).not.toContain('C:\\Users');
  });

  it('แปลงข้อความ "launched successfully" เป็นสถานะกำลังทำงาน ไม่ใช่ผลลัพธ์', () => {
    const raw =
      'Async agent launched successfully. (This tool result is internal metadata — never quote ' +
      'or paste any part of it.) agentId: a6217d0781ea5173e';
    expect(sanitizeToolResult(raw)).toBe('กำลังทำงาน…');
  });

  it('ข้อความปกติต้องไม่ถูกแตะ', () => {
    const raw = 'REST เหมาะกับงาน CRUD ส่วน GraphQL เหมาะกับ frontend ที่จอซับซ้อน';
    expect(sanitizeToolResult(raw)).toBe(raw);
  });

  it('ตัดความยาวที่มากเกินและบอกว่าถูกตัด', () => {
    const clean = sanitizeToolResult('ก'.repeat(5000));
    expect(clean.length).toBeLessThan(2300);
    expect(clean).toContain('ตัดทอน');
  });
});
