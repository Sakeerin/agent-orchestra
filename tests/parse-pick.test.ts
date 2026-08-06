import { describe, it, expect } from 'vitest';

import { FALLBACK_PICK, parsePick } from '../src/parsers.ts';
import { WORKERS } from '../src/types.ts';

describe('parsePick — แกะการเลือกผู้กล้าของหัวหน้ากิลด์', () => {
  it('รับ JSON ตรง ๆ ได้', () => {
    expect(parsePick('{"agent":"presto","reason":"งานนี้ต้องค้นเร็ว"}')).toEqual({
      agent: 'presto',
      reason: 'งานนี้ต้องค้นเร็ว',
    });
  });

  it('ลอก markdown fence ออกก่อน', () => {
    const wrapped = '```json\n{"agent":"tutti","reason":"ต้องมองภาพกว้าง"}\n```';
    expect(parsePick(wrapped).agent).toBe('tutti');
  });

  it('ดึง object ออกมาได้แม้มีคำอธิบายห่อหน้าห่อหลัง', () => {
    const chatty = 'ผมเลือกดังนี้ครับ\n{"agent":"cadenza","reason":"ต้องเจาะลึก"}\nขอบคุณครับ';
    expect(parsePick(chatty)).toMatchObject({ agent: 'cadenza', reason: 'ต้องเจาะลึก' });
  });

  it('ตัดช่องว่างหัวท้ายของเหตุผล', () => {
    expect(parsePick('{"agent":"presto","reason":"  เร็วดี  "}').reason).toBe('เร็วดี');
  });

  it('ตกไป fallback เมื่อชื่อผู้กล้าไม่มีอยู่จริง', () => {
    const p = parsePick('{"agent":"gandalf","reason":"พ่อมดเทา"}');
    expect(WORKERS).toContain(p.agent);
    expect(p.agent).toBe(FALLBACK_PICK.agent);
  });

  it('ไม่ยอมรับ maestro เป็นผู้กล้า — หัวหน้ากิลด์ไม่ออกลุยเอง', () => {
    expect(parsePick('{"agent":"maestro","reason":"ทำเองดีกว่า"}').agent).not.toBe('maestro');
  });

  it('ใส่เหตุผลเริ่มต้นให้เมื่อไม่มี reason มา', () => {
    const p = parsePick('{"agent":"tutti"}');
    expect(p.agent).toBe('tutti');
    expect(p.reason.length).toBeGreaterThan(0);
  });

  it('ตกไป fallback เมื่อแกะไม่ได้เลย', () => {
    expect(parsePick('ขอโทษครับ ผมเลือกไม่ถูก')).toEqual(FALLBACK_PICK);
  });

  it('ข้อความว่างก็ไม่ throw', () => {
    expect(parsePick('').agent).toBe(FALLBACK_PICK.agent);
  });

  it('fallback ต้องเป็นผู้กล้าที่มีอยู่จริง', () => {
    expect(WORKERS).toContain(FALLBACK_PICK.agent);
  });
});
