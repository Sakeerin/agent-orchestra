/**
 * iso.ts — ฉากออฟฟิศกิลด์แบบ isometric บน canvas 2D
 *
 * ตัวละครเดินไปมาตอนว่าง พอได้รับมอบหมายจะเดินไปนั่งที่โต๊ะตัวเอง (ขึ้นสถานะ
 * "กำลังทำงาน") แล้วเดินมารายงานผลให้หัวหน้ากิลด์
 */

export type CharState = 'idle' | 'walking' | 'working' | 'reporting';

export interface CharSpec {
  key: string;
  name: string;
  color: string;
  /** ตำแหน่งโต๊ะประจำตัวในพิกัดตาราง */
  desk: { x: number; y: number };
}

interface Char extends CharSpec {
  x: number;
  y: number;
  target: { x: number; y: number };
  state: CharState;
  bubble: string | null;
  /** เวลาที่จะเปลี่ยนจุดเดินเล่นครั้งถัดไป (ms) */
  nextWander: number;
}

const TILE_W = 62;
const TILE_H = 31;
const GRID = 8;
const SPEED = 2.6; // ช่องต่อวินาที
/** เขียวของระบบ — บอกว่าใครกำลังทำงานอยู่ */
const ACTIVE = '#1ed760';

/** สุ่มแบบกำหนดเมล็ดได้ — ไม่ใช้ Math.random เพื่อให้ฉากเดิมเสมอเวลาดีบัก */
function makeRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

export class IsoScene {
  private ctx: CanvasRenderingContext2D;
  private readonly chars: Char[];
  private readonly rand = makeRandom(20260729);
  private raf = 0;
  private last = 0;
  private dpr = 1;
  /** ขนาดกล่องที่แคชไว้ — อ่านจาก layout เฉพาะตอน resize ไม่ใช่ทุกเฟรม */
  private w = 0;
  private h = 0;
  /** ฉากนิ่ง (พื้น กำแพง โต๊ะ) วาดครั้งเดียวเก็บไว้ — ทุกเฟรมแค่ drawImage ทับ */
  private bg: HTMLCanvasElement | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    specs: CharSpec[],
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d context ใช้ไม่ได้');
    this.ctx = ctx;

    this.chars = specs.map((s, i) => ({
      ...s,
      x: 1.5 + (i % 2) * 4,
      y: 1.5 + Math.floor(i / 2) * 4,
      target: { x: 1.5 + (i % 2) * 4, y: 1.5 + Math.floor(i / 2) * 4 },
      state: 'idle' as CharState,
      bubble: null,
      nextWander: 800 + i * 700,
    }));

    this.resize();
    window.addEventListener('resize', this.resize);
  }

  /** ตำแหน่งหัวหน้ากิลด์ — ใช้เป็นจุดหมายตอนเดินมารายงาน */
  private get masterSpot(): { x: number; y: number } {
    const m = this.chars.find((c) => c.key === 'maestro');
    return m ? { x: m.desk.x + 1, y: m.desk.y + 1 } : { x: GRID / 2, y: GRID / 2 };
  }

  private readonly resize = (): void => {
    const rect = this.canvas.getBoundingClientRect();
    this.w = rect.width;
    this.h = rect.height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.bg = null; // ขนาดเปลี่ยน ต้องวาดฉากนิ่งใหม่
  };

  /** วาดฉากที่ไม่เคยขยับลง canvas สำรอง ครั้งเดียวต่อขนาดหนึ่ง ๆ */
  private buildBackground(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = Math.round(this.w * this.dpr);
    c.height = Math.round(this.h * this.dpr);
    const g = c.getContext('2d')!;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const real = this.ctx;
    this.ctx = g;
    this.drawWalls();
    this.drawFloor();
    for (const ch of this.chars) this.drawDesk(ch);
    this.ctx = real;
    return c;
  }

  /** พิกัดตาราง → พิกัดจอ */
  private project(gx: number, gy: number): { sx: number; sy: number } {
    const originX = this.w / 2;
    const originY = this.h / 2 - (GRID * TILE_H) / 2 + 46;
    return {
      sx: originX + (gx - gy) * (TILE_W / 2),
      sy: originY + (gx + gy) * (TILE_H / 2),
    };
  }

  setState(key: string, state: CharState, bubble: string | null = null): void {
    const c = this.chars.find((ch) => ch.key === key);
    if (!c) return;
    c.state = state;
    c.bubble = bubble;
    if (state === 'walking') c.target = { ...c.desk };
    else if (state === 'reporting') c.target = this.masterSpot;
  }

  resetAll(): void {
    for (const c of this.chars) {
      c.state = 'idle';
      c.bubble = null;
    }
  }

  start(): void {
    if (this.raf) return;
    this.last = performance.now();
    // วาดหนึ่งเฟรมทันทีแบบ synchronous — เบราว์เซอร์หยุด rAF เมื่อแท็บถูกซ่อน
    // ถ้ารอเฟรมแรกอย่างเดียว ฉากจะว่างเปล่าจนกว่าผู้ใช้จะสลับกลับมาดู
    this.draw();
    const loop = (now: number) => {
      const dt = Math.min((now - this.last) / 1000, 0.05);
      this.last = now;
      this.update(dt, now);
      this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    document.addEventListener('visibilitychange', this.onVisible);
  }

  /** กลับมาดูอีกครั้ง — รีเซ็ตนาฬิกาแล้ววาดใหม่ทันที ไม่ต้องรอเฟรมถัดไป */
  private readonly onVisible = (): void => {
    if (document.visibilityState !== 'visible') return;
    this.last = performance.now();
    this.draw();
  };

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    window.removeEventListener('resize', this.resize);
    document.removeEventListener('visibilitychange', this.onVisible);
  }

  private update(dt: number, now: number): void {
    for (const c of this.chars) {
      if (c.state === 'idle' && now > c.nextWander) {
        c.target = { x: 0.8 + this.rand() * (GRID - 1.6), y: 0.8 + this.rand() * (GRID - 1.6) };
        c.nextWander = now + 2600 + this.rand() * 3400;
      }
      if (c.state === 'working') continue; // นั่งอยู่กับที่

      const dx = c.target.x - c.x;
      const dy = c.target.y - c.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.05) {
        // ถึงโต๊ะแล้วให้เปลี่ยนเป็นนั่งทำงานเอง
        if (c.state === 'walking') c.state = 'working';
        continue;
      }
      const step = Math.min(SPEED * dt, dist);
      c.x += (dx / dist) * step;
      c.y += (dy / dist) * step;
    }
  }

  private draw(): void {
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);

    this.bg ??= this.buildBackground();
    ctx.drawImage(this.bg, 0, 0, this.w, this.h);

    // วาดจากหลังไปหน้า ไม่งั้นตัวที่อยู่ไกลจะทับตัวที่อยู่ใกล้
    for (const c of [...this.chars].sort((a, b) => a.x + a.y - (b.x + b.y))) this.drawChar(c);
  }

  private drawFloor(): void {
    const { ctx } = this;
    for (let gx = 0; gx < GRID; gx++) {
      for (let gy = 0; gy < GRID; gy++) {
        const { sx, sy } = this.project(gx, gy);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + TILE_W / 2, sy + TILE_H / 2);
        ctx.lineTo(sx, sy + TILE_H);
        ctx.lineTo(sx - TILE_W / 2, sy + TILE_H / 2);
        ctx.closePath();
        ctx.fillStyle = (gx + gy) % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(255,255,255,0.022)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.03)';
        ctx.stroke();
      }
    }
  }

  private drawWalls(): void {
    const { ctx } = this;
    const h = 96;
    const back = this.project(0, 0);
    const right = this.project(GRID, 0);
    const left = this.project(0, GRID);

    ctx.fillStyle = 'rgba(255,255,255,0.028)';
    ctx.beginPath();
    ctx.moveTo(back.sx, back.sy - h);
    ctx.lineTo(right.sx, right.sy - h);
    ctx.lineTo(right.sx, right.sy);
    ctx.lineTo(back.sx, back.sy);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.018)';
    ctx.beginPath();
    ctx.moveTo(back.sx, back.sy - h);
    ctx.lineTo(left.sx, left.sy - h);
    ctx.lineTo(left.sx, left.sy);
    ctx.lineTo(back.sx, back.sy);
    ctx.closePath();
    ctx.fill();

    // หน้าต่างเรืองแสงบนกำแพงขวา
    for (let i = 1; i <= 3; i++) {
      const p = this.project(i * 2 - 0.4, 0);
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      ctx.fillRect(p.sx - 4, p.sy - h + 18, 30, 40);
    }
  }

  private drawDesk(c: Char): void {
    const { ctx } = this;
    const { sx, sy } = this.project(c.desk.x, c.desk.y);
    ctx.fillStyle = c.color;
    ctx.globalAlpha = 0.75;
    ctx.beginPath();
    ctx.moveTo(sx, sy - 6);
    ctx.lineTo(sx + 21, sy + 5);
    ctx.lineTo(sx, sy + 16);
    ctx.lineTo(sx - 21, sy + 5);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  private drawChar(c: Char): void {
    const { ctx } = this;
    const { sx, sy } = this.project(c.x, c.y);

    // เงา
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.beginPath();
    ctx.ellipse(sx, sy + 12, 13, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    // วงแหวนตอนกำลังทำงาน
    if (c.state === 'working') {
      const t = (performance.now() / 520) % (Math.PI * 2);
      ctx.strokeStyle = ACTIVE;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(sx, sy + 12, 19, 9, 0, t, t + Math.PI * 1.25);
      ctx.stroke();
      ctx.lineWidth = 1;
    }

    // ตัวละคร (แคปซูล) — เทาตอนว่าง เขียวตอนทำงาน สีบอกสถานะ ไม่ใช่ตัวตน
    const tint = c.state === 'working' || c.state === 'reporting' ? ACTIVE : c.color;
    const grad = ctx.createLinearGradient(sx, sy - 26, sx, sy + 12);
    grad.addColorStop(0, tint);
    grad.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(sx - 10, sy - 26, 20, 38, 10);
    ctx.fill();

    // ป้ายชื่อ
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const w = ctx.measureText(c.name).width + 12;
    ctx.fillStyle = 'rgba(6,6,16,0.85)';
    ctx.beginPath();
    ctx.roundRect(sx - w / 2, sy - 48, w, 16, 5);
    ctx.fill();
    ctx.fillStyle = tint;
    ctx.fillText(c.name, sx, sy - 36);

    // บอลลูนคำพูด
    if (c.bubble) {
      ctx.font = '600 11px system-ui, sans-serif';
      const bw = ctx.measureText(c.bubble).width + 18;
      ctx.fillStyle = ACTIVE;
      ctx.beginPath();
      ctx.roundRect(sx - bw / 2, sy - 74, bw, 20, 7);
      ctx.fill();
      ctx.fillStyle = '#1a1206';
      ctx.fillText(c.bubble, sx, sy - 60);
    }
  }
}
