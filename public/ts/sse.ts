/**
 * sse.ts — ตัวรับ event stream ฝั่งเบราว์เซอร์
 *
 * ใช้ fetch + ReadableStream แทน EventSource ทั้งที่ EventSource เขียนสั้นกว่า
 * เพราะ EventSource มีข้อเสียสามข้อที่เจ็บกับแอปนี้:
 *
 *   1. **อ่าน HTTP status กับ body ไม่ได้** — ตอน server ตอบ 429 (ชนโควตางาน
 *      พร้อมกัน) มันยิงแค่ event `error` เปล่า ๆ หน้าเว็บเลยขึ้นว่า "การเชื่อมต่อ
 *      หลุด" ทั้งที่สาเหตุจริงคือมีภารกิจอื่นรันอยู่ — บอกผู้ใช้ผิดสาเหตุ
 *   2. **เชื่อมต่อใหม่เองอัตโนมัติ** เมื่อ stream ปิด ถ้าลืมปิดเองจะยิงงานซ้ำ
 *      ไม่รู้จบ ซึ่งงานแต่ละครั้งมีค่าใช้จ่ายจริง
 *   3. **ยกเลิกได้ไม่ชัด** — ส่วน AbortController สั่งตัดการเชื่อมต่อได้ตรง ๆ
 *      ทำให้ฝั่ง server เห็น req 'close' แล้วไปฆ่า CLI ที่กำลังรันต่อได้ทันที
 */

export interface SseHandle {
  close(): void;
  readonly closed: boolean;
}

export interface StreamHandlers<T> {
  onEvent: (ev: T) => void;
  /** เรียกเมื่อจบงาน ไม่ว่าจะสำเร็จ ยกเลิก หรือพัง — ใช้รีเซ็ต UI */
  onDone?: () => void;
  onError?: (msg: string) => void;
}

export function openStream<T extends { type: string }>(
  url: string,
  handlers: StreamHandlers<T>,
): SseHandle {
  const ac = new AbortController();
  let closed = false;

  const shutdown = (): void => {
    if (closed) return;
    closed = true;
    ac.abort();
    handlers.onDone?.();
  };

  void (async () => {
    let res: Response;
    try {
      res = await fetch(url, {
        signal: ac.signal,
        headers: { Accept: 'text/event-stream' },
      });
    } catch {
      if (!closed) {
        handlers.onError?.('ต่อกับเซิร์ฟเวอร์ไม่ได้ — เซิร์ฟเวอร์อาจหยุดทำงาน');
        shutdown();
      }
      return;
    }

    if (!res.ok) {
      // ตรงนี้แหละที่ EventSource ทำไม่ได้ — อ่านเหตุผลจริงจาก body มาบอกผู้ใช้
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      handlers.onError?.(body?.error ?? `เซิร์ฟเวอร์ตอบกลับ ${res.status}`);
      shutdown();
      return;
    }

    if (!res.body) {
      handlers.onError?.('เซิร์ฟเวอร์ไม่ได้ส่งข้อมูลกลับมา');
      shutdown();
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });

        for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
          const line = buf.slice(0, nl).replace(/\r$/, '');
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data: ')) continue; // ข้ามบรรทัดว่างกับ comment (heartbeat)

          let parsed: T;
          try {
            parsed = JSON.parse(line.slice(6)) as T;
          } catch {
            continue;
          }
          handlers.onEvent(parsed);
          if (parsed.type === 'done') {
            shutdown();
            return;
          }
        }
      }
    } catch {
      // อ่านค้างอยู่แล้วโดน abort — เป็นเรื่องปกติเวลาผู้ใช้กดยกเลิก
      if (!closed) handlers.onError?.('การเชื่อมต่อกับเซิร์ฟเวอร์หลุดกลางคัน');
    }

    shutdown();
  })();

  return {
    close: shutdown,
    get closed() {
      return closed;
    },
  };
}
