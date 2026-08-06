/**
 * sse.ts — ท่อส่ง event ไปหน้าเว็บ
 *
 * ใช้ Server-Sent Events แทน WebSocket เพราะข้อมูลไหลทางเดียว (server → client)
 * ล้วน ๆ และ EventSource มีมาให้ในเบราว์เซอร์อยู่แล้ว ไม่ต้องพึ่ง lib เพิ่ม
 */

import type { Request, Response } from 'express';

/** proxy บางตัวตัดการเชื่อมต่อที่เงียบเกิน 30-60 วินาที — เต้นหัวใจกันไว้ */
const DEFAULT_HEARTBEAT_MS = 15_000;

export interface SseChannel {
  send(payload: unknown): void;
  comment(text: string): void;
  close(): void;
  readonly closed: boolean;
  /** ยิงเมื่อ client ตัดการเชื่อมต่อ — เอาไปสั่งหยุด CLI ที่กำลังรันอยู่ */
  readonly signal: AbortSignal;
}

export function openSse(
  req: Request,
  res: Response,
  opts: { heartbeatMs?: number } = {},
): SseChannel {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    // กัน nginx / reverse proxy อมทั้งก้อนไว้แล้วค่อยปล่อยตอนจบ
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();

  const ac = new AbortController();
  let closed = false;

  const heartbeat = setInterval(() => {
    if (!closed) res.write(': ping\n\n');
  }, opts.heartbeatMs ?? DEFAULT_HEARTBEAT_MS);

  const shutdown = (abort: boolean) => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    if (abort) ac.abort();
  };

  // client ปิดแท็บ / กดยกเลิก → ต้องสั่งฆ่า CLI ที่กำลังรัน ไม่งั้นค้างกินเครื่องต่อ
  req.on('close', () => shutdown(true));

  return {
    get closed() {
      return closed;
    },
    signal: ac.signal,
    send(payload) {
      if (closed) return;
      // JSON.stringify ทำให้ newline กลายเป็น \n ในสตริง — frame ของ SSE จึงไม่แตก
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    },
    comment(text) {
      if (!closed) res.write(`: ${text}\n\n`);
    },
    close() {
      shutdown(false);
      res.end();
    },
  };
}
