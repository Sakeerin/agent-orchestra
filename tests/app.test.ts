import { describe, it, expect, afterEach, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

import { createApp, type AppDeps } from '../src/app.ts';
import type { PipelineEvent } from '../src/types.ts';

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

function listen(deps: AppDeps = {}): Promise<string> {
  return new Promise((resolve) => {
    const s = createApp(deps).listen(0, '127.0.0.1', () => {
      servers.push(s);
      resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
    });
  });
}

/** อ่าน SSE จนกว่าจะเจอ event done หรือหมดเวลา */
async function readSse(url: string, signal?: AbortSignal) {
  const res = await fetch(url, signal ? { signal } : {});
  const events: PipelineEvent[] = [];
  const comments: string[] = [];
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)));
      else if (line.startsWith(':')) comments.push(line);
    }
    if (events.some((e) => e.type === 'done')) break;
  }
  reader.cancel().catch(() => {});
  return { res, events, comments };
}

const okPipeline: AppDeps['pipeline'] = async (question, emit) => {
  emit({ type: 'phase', phase: 'plan' });
  emit({ type: 'result', text: `ตอบ: ${question}` });
  emit({ type: 'done' });
};

describe('GET /api/health', () => {
  it('คืนสถานะ CLI ครบทั้ง 4 ตัวเป็น JSON', async () => {
    const base = await listen({
      probe: async () => ({
        maestro: { status: 'ok', cli: 'claude' },
        presto: { status: 'ok', cli: 'codex' },
        cadenza: { status: 'broken', cli: 'opencode', detail: 'segfault' },
        tutti: { status: 'missing', cli: 'agy' },
      }),
    });

    const body = await (await fetch(`${base}/api/health`)).json();
    expect(Object.keys(body).sort()).toEqual(['cadenza', 'maestro', 'presto', 'tutti']);
    expect(body.cadenza).toMatchObject({ status: 'broken', detail: 'segfault' });
  });
});

describe('GET /api/run', () => {
  it('ตอบ 400 เมื่อไม่ได้ส่งโจทย์มา', async () => {
    const base = await listen({ pipeline: okPipeline });
    expect((await fetch(`${base}/api/run`)).status).toBe(400);
    expect((await fetch(`${base}/api/run?q=%20%20`)).status).toBe(400);
  });

  it('ตั้ง header ของ SSE ให้ถูกและปิด buffering ของ proxy', async () => {
    const base = await listen({ pipeline: okPipeline });
    const { res } = await readSse(`${base}/api/run?q=ทดสอบ`);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('cache-control')).toContain('no-cache');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
  });

  it('สตรีม event ออกมาตามลำดับและปิดท้ายด้วย done', async () => {
    const base = await listen({ pipeline: okPipeline });
    const { events } = await readSse(`${base}/api/run?q=ทดสอบ`);
    expect(events.map((e) => e.type)).toEqual(['phase', 'result', 'done']);
    expect(events.find((e) => e.type === 'result')).toMatchObject({ text: 'ตอบ: ทดสอบ' });
  });

  it('ส่งข้อความไทยผ่าน SSE ได้โดยไม่เพี้ยน', async () => {
    const base = await listen({
      pipeline: async (_q, emit) => {
        emit({ type: 'result', text: 'ผนึกยันต์พิทักษ์ประตูเมือง — 100%' });
        emit({ type: 'done' });
      },
    });
    const { events } = await readSse(`${base}/api/run?q=x`);
    expect(events[0]).toMatchObject({ text: 'ผนึกยันต์พิทักษ์ประตูเมือง — 100%' });
  });

  it('ข้อความที่มี newline ต้องไม่ทำให้ SSE frame แตก', async () => {
    const multiline = 'บรรทัดหนึ่ง\nบรรทัดสอง\n\nบรรทัดสี่';
    const base = await listen({
      pipeline: async (_q, emit) => {
        emit({ type: 'result', text: multiline });
        emit({ type: 'done' });
      },
    });
    const { events } = await readSse(`${base}/api/run?q=x`);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ text: multiline });
  });

  it('ส่ง heartbeat เป็น comment ระหว่างที่ยังไม่มี event', async () => {
    const base = await listen({
      heartbeatMs: 40,
      pipeline: async (_q, emit) => {
        await new Promise((r) => setTimeout(r, 200));
        emit({ type: 'done' });
      },
    });
    const { comments } = await readSse(`${base}/api/run?q=x`);
    expect(comments.length).toBeGreaterThan(0);
  }, 15_000);

  it('ยิง abort ให้ pipeline เมื่อ client ตัดการเชื่อมต่อกลางคัน', async () => {
    let sawAbort = false;
    const base = await listen({
      pipeline: (_q, emit, d) =>
        new Promise<void>((resolve) => {
          d.signal?.addEventListener('abort', () => {
            sawAbort = true;
            resolve();
          });
          emit({ type: 'phase', phase: 'work' });
        }),
    });

    const ac = new AbortController();
    const res = await fetch(`${base}/api/run?q=x`, { signal: ac.signal });
    await res.body!.getReader().read();
    ac.abort();

    await vi.waitFor(() => expect(sawAbort).toBe(true), { timeout: 5000 });
  }, 15_000);

  it('ปฏิเสธด้วย 429 เมื่อมีงานวิ่งอยู่แล้วเกินโควตา', async () => {
    const base = await listen({
      maxConcurrent: 1,
      pipeline: (_q, emit, d) =>
        new Promise<void>((resolve) => {
          emit({ type: 'phase', phase: 'work' });
          d.signal?.addEventListener('abort', () => resolve());
        }),
    });

    const ac = new AbortController();
    const first = await fetch(`${base}/api/run?q=หนึ่ง`, { signal: ac.signal });
    await first.body!.getReader().read();

    expect((await fetch(`${base}/api/run?q=สอง`)).status).toBe(429);
    ac.abort();
  }, 15_000);

  it('คืนโควตาให้หลังงานจบ — ยิงงานถัดไปได้ปกติ', async () => {
    const base = await listen({ maxConcurrent: 1, pipeline: okPipeline });
    await readSse(`${base}/api/run?q=หนึ่ง`);
    const { events } = await readSse(`${base}/api/run?q=สอง`);
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });
});

describe('GET /api/hive', () => {
  it('สตรีม event ของโหมด hive ออกมาได้', async () => {
    const base = await listen({
      hive: async (question, emit) => {
        emit({ type: 'spawn', id: 't1', subagent_type: 'researcher', task: question, index: 0 });
        emit({ type: 'result', text: 'สังเคราะห์เสร็จ' });
        emit({ type: 'done' });
      },
    });
    const { events } = await readSse(`${base}/api/hive?q=ทดสอบ`);
    expect(events.map((e) => e.type)).toEqual(['spawn', 'result', 'done']);
  });

  it('ใช้กติกาเดียวกับ /api/run เรื่องโจทย์ว่างและโควตา', async () => {
    const base = await listen({ hive: async (_q, emit) => void emit({ type: 'done' }) });
    expect((await fetch(`${base}/api/hive`)).status).toBe(400);
  });
});

describe('GET /api/quest', () => {
  it('สตรีม event ของโหมด RPG ออกมาได้', async () => {
    const base = await listen({
      quest: async (question, emit) => {
        emit({ type: 'pick', agent: 'presto', reason: `เหมาะกับ ${question}` });
        emit({ type: 'verdict', text: 'คำวินิจฉัย' });
        emit({ type: 'cost', evaluate: 0.08, summarize: 0.1, total: 0.18 });
        emit({ type: 'done' });
      },
    });
    const { events } = await readSse(`${base}/api/quest?q=เควส`);
    expect(events.map((e) => e.type)).toEqual(['pick', 'verdict', 'cost', 'done']);
  });
});

describe('static', () => {
  it('เสิร์ฟหน้า Pipeline ที่ /', async () => {
    const base = await listen({ pipeline: okPipeline });
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('AGENT ORCHESTRA');
  });
});
