import { describe, it, expect } from 'vitest';

import { mockAnswer, MOCK_DELAY_MS } from '../src/mock.ts';
import { WORKERS } from '../src/types.ts';

describe('mockAnswer', () => {
  it('ติดธง mock=true เสมอ — ห้ามให้ผลจำลองดูเหมือนผลจริง', async () => {
    for (const w of WORKERS) {
      const a = await mockAnswer(w, 'โจทย์', { delay: false });
      expect(a.mock).toBe(true);
    }
  });

  it('ok=true เพื่อให้ pipeline เดินต่อได้ ไม่ค้างกลางทาง', async () => {
    expect((await mockAnswer('tutti', 'โจทย์', { delay: false })).ok).toBe(true);
  });

  it('คำตอบอ้างถึงโจทย์ที่ได้รับ ไม่ใช่ข้อความสำเร็จรูปลอย ๆ', async () => {
    const a = await mockAnswer('cadenza', 'ออกแบบ authentication', { delay: false });
    expect(a.text).toContain('ออกแบบ authentication');
  });

  it('บอกในเนื้อคำตอบเองว่าเป็นผลจำลอง เผื่อข้อความถูก copy ออกไปที่อื่น', async () => {
    const a = await mockAnswer('presto', 'โจทย์', { delay: false });
    expect(a.text).toContain('MOCK');
  });

  it('worker แต่ละตัวตอบคนละมุมตามคาแรกเตอร์ ไม่ใช่ข้อความเดียวกันหมด', async () => {
    const texts = await Promise.all(
      WORKERS.map((w) => mockAnswer(w, 'โจทย์เดียวกัน', { delay: false }).then((a) => a.text)),
    );
    expect(new Set(texts).size).toBe(WORKERS.length);
  });

  it('ระบุเหตุผลที่ต้อง mock ไว้ใน error ให้ UI เอาไปทำ tooltip', async () => {
    const a = await mockAnswer('tutti', 'โจทย์', { delay: false, reason: 'agy: not installed' });
    expect(a.error).toBe('agy: not installed');
  });

  it('หน่วงเวลาจริงเมื่อไม่ได้สั่งปิด — ให้เห็นการ์ดทยอยเสร็จไม่พร้อมกัน', async () => {
    const started = Date.now();
    const a = await mockAnswer('presto', 'โจทย์');
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(MOCK_DELAY_MS.min);
    expect(elapsed).toBeLessThan(MOCK_DELAY_MS.max + 2000);
    expect(a.ms).toBeGreaterThanOrEqual(MOCK_DELAY_MS.min);
  }, 20_000);

  it('ยกเลิกกลางคันได้ผ่าน AbortSignal', async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 100);
    const a = await mockAnswer('cadenza', 'โจทย์', { signal: ac.signal });
    expect(a).toMatchObject({ ok: false, error: 'aborted' });
  }, 20_000);
});
