import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';

import { stripAnsi, resolveBin } from '../src/runner.ts';

const ESC = String.fromCharCode(27); // ESC
const BEL = String.fromCharCode(7);  // BEL

describe('stripAnsi', () => {
  it('ตัดโค้ดสี SGR ออก เหลือแต่ข้อความ', () => {
    expect(stripAnsi(`${ESC}[31mแดง${ESC}[0m`)).toBe('แดง');
  });

  it('ตัดคำสั่งย้ายเคอร์เซอร์/ล้างบรรทัดของ spinner ออก', () => {
    expect(stripAnsi(`${ESC}[2K${ESC}[1Gกำลังโหลด`)).toBe('กำลังโหลด');
  });

  it('ตัด OSC hyperlink ออกแต่เก็บข้อความที่แสดง', () => {
    expect(stripAnsi(`${ESC}]8;;https://example.com${BEL}ลิงก์${ESC}]8;;${BEL}`)).toBe('ลิงก์');
  });

  it('ข้อความไทยล้วนต้องไม่ถูกแตะ', () => {
    const s = 'เปรียบเทียบ REST vs GraphQL — 100% ปี 2026';
    expect(stripAnsi(s)).toBe(s);
  });

  it('สตริงว่างคืนสตริงว่าง', () => {
    expect(stripAnsi('')).toBe('');
  });
});

describe('resolveBin', () => {
  it('หา path เต็มของคำสั่งที่มีอยู่บน PATH ได้', () => {
    const bin = resolveBin('node');
    expect(bin).not.toBeNull();
    expect(isAbsolute(bin!)).toBe(true);
    expect(existsSync(bin!)).toBe(true);
  });

  it.skipIf(process.platform !== 'win32')('เติมนามสกุลจาก PATHEXT ให้บน Windows', () => {
    // เรียก 'node' เปล่า ๆ แต่ต้องได้ node.exe กลับมา
    expect(resolveBin('node')!.toLowerCase()).toMatch(/\.(exe|cmd|bat)$/);
  });

  it('คืน null เมื่อไม่มีคำสั่งนั้นบนเครื่อง', () => {
    expect(resolveBin('definitely-not-a-real-command-xyz123')).toBeNull();
  });
});
