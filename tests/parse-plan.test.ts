import { describe, it, expect } from 'vitest';

import { parsePlan } from '../src/parsers.ts';

const Q = 'เปรียบเทียบ REST vs GraphQL';

describe('parsePlan — แกะ subtask 3 อันจากคำตอบของ Maestro', () => {
  it('รับ JSON array ตรง ๆ ได้', () => {
    expect(parsePlan('["งานหนึ่ง","งานสอง","งานสาม"]', Q)).toEqual(['งานหนึ่ง', 'งานสอง', 'งานสาม']);
  });

  it('ลอก markdown fence ออกก่อน — Claude ชอบห่อมาแบบนี้', () => {
    const wrapped = '```json\n["ก", "ข", "ค"]\n```';
    expect(parsePlan(wrapped, Q)).toEqual(['ก', 'ข', 'ค']);
  });

  it('ดึง array ออกมาได้แม้มีคำอธิบายห่อหน้าห่อหลัง', () => {
    const chatty = 'ได้เลยครับ นี่คือ subtask:\n["หนึ่ง","สอง","สาม"]\nหวังว่าจะช่วยได้';
    expect(parsePlan(chatty, Q)).toEqual(['หนึ่ง', 'สอง', 'สาม']);
  });

  it('ตัดให้เหลือ 3 เมื่อได้มาเกิน', () => {
    expect(parsePlan('["1","2","3","4","5"]', Q)).toEqual(['1', '2', '3']);
  });

  it('เติมให้ครบ 3 เมื่อได้มาไม่พอ', () => {
    const r = parsePlan('["งานเดียว"]', Q);
    expect(r).toHaveLength(3);
    expect(r[0]).toBe('งานเดียว');
    expect(r[1]).toContain(Q);
    expect(r[2]).toContain(Q);
  });

  it('ข้ามสมาชิกที่ไม่ใช่ string หรือเป็นช่องว่างล้วน', () => {
    const r = parsePlan('["ดี", "", 42, "  ", "ดีสอง"]', Q);
    expect(r[0]).toBe('ดี');
    expect(r[1]).toBe('ดีสอง');
    expect(r).toHaveLength(3);
  });

  it('ตกไปใช้ fallback ที่ประกอบจากโจทย์เมื่อแกะไม่ได้เลย', () => {
    const r = parsePlan('ขอโทษครับ ผมไม่เข้าใจคำสั่ง', Q);
    expect(r).toHaveLength(3);
    for (const t of r) expect(t).toContain(Q);
    expect(new Set(r).size).toBe(3);
  });

  it('ข้อความว่างก็ยังได้ 3 อัน ไม่ throw', () => {
    expect(parsePlan('', Q)).toHaveLength(3);
  });

  it('JSON ที่ไม่ใช่ array ก็ตกไป fallback', () => {
    expect(parsePlan('{"subtasks":["ก","ข","ค"]}', Q)).toHaveLength(3);
  });

  it('ตัดช่องว่างหัวท้ายของแต่ละ subtask', () => {
    expect(parsePlan('["  ก  ","  ข  ","  ค  "]', Q)).toEqual(['ก', 'ข', 'ค']);
  });
});
