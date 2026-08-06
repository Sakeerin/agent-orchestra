/** hive.ts — โหมด 2: วาด sub-agent ที่ Maestro แตกออกมาเป็นวงรอบ hub */

import { $, $$, el, setBadge, setText } from './dom.js';
import { openStream, type SseHandle } from './sse.js';

interface HiveEvent {
  type:
    | 'phase'
    | 'main_text'
    | 'spawn'
    | 'subagent_result'
    | 'result'
    | 'cost'
    | 'error'
    | 'done';
  phase?: string;
  kind?: 'plan' | 'synthesis' | 'note' | 'error';
  text?: string;
  id?: string;
  subagent_type?: string;
  task?: string;
  index?: number;
  result?: string;
  error?: boolean;
  total?: number;
}

const input = $<HTMLInputElement>('#q');
const goBtn = $<HTMLButtonElement>('#go');
const cancelBtn = $<HTMLButtonElement>('#cancel');
const statusBadge = $('#status');
const banner = $('#banner');
const orbit = $('#orbit');
const lines = document.getElementById('lines') as unknown as SVGSVGElement;
const hub = $('#hub');
const feed = $('#feed');
const feedEmpty = $('#feed-empty');
const live = $('#live');
const finalCard = $('#final');
const finalBody = $('#final-body');
const costBadge = $('#cost');
const notice = $('#notice');

let stream: SseHandle | null = null;
const nodes = new Map<string, HTMLElement>();

/** ไอคอนตามชนิด sub-agent — ชนิดที่ไม่รู้จักใช้ค่ากลาง */
const SUB_ICON: Record<string, string> = {
  researcher: '🔍',
  'general-purpose': '🧩',
  Explore: '🧭',
  Plan: '📐',
};

// ── stepper ──
const PHASE_ORDER = ['plan', 'delegate', 'work', 'synthesize'];

function setPhase(phase: string): void {
  const reached = PHASE_ORDER.indexOf(phase);
  for (const s of $$('.step')) {
    const i = PHASE_ORDER.indexOf(s.dataset['phase'] ?? '');
    s.dataset['on'] = i >= 0 && i <= reached ? '1' : '0';
  }
}

// ── วงโคจร ──

/**
 * วาง node เป็นวงกลมรอบ hub เริ่มจากด้านบนแล้วไล่ตามเข็มนาฬิกา
 * เผื่อช่องไว้ 3 ตัวตามที่ prompt สั่ง แต่ขยายเองได้ถ้า Claude แตกมากกว่านั้น
 */
let expected = 3;

function placeAll(): void {
  const rect = orbit.getBoundingClientRect();
  const cx = rect.width / 2;
  const cy = rect.height / 2;
  const radius = Math.min(cx, cy) - 130;

  lines.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`);
  lines.innerHTML = '';

  const list = [...nodes.entries()];
  expected = Math.max(expected, list.length);

  list.forEach(([id, node], i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / expected;
    const x = cx + radius * Math.cos(angle);
    const y = cy + radius * Math.sin(angle);
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;

    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', String(cx));
    line.setAttribute('y1', String(cy));
    line.setAttribute('x2', String(x));
    line.setAttribute('y2', String(y));
    line.dataset['state'] = node.dataset['state'] ?? 'working';
    line.dataset['for'] = id;
    lines.appendChild(line);
  });
}

function spawnNode(id: string, type: string, task: string): void {
  const node = el('div', 'node');
  node.dataset['state'] = 'working';

  const head = el('div', 'node-head');
  head.append(el('span', '', SUB_ICON[type] ?? '🧠'), el('span', 'node-type', type));
  const badge = el('span', 'badge');
  badge.style.marginLeft = 'auto';
  setBadge(badge, 'working', 'ทำงาน');
  head.append(badge);

  const result = el('div', 'node-result pending', 'กำลังทำงาน…');
  node.append(head, el('div', 'node-task', task || '(ไม่มีคำอธิบายงาน)'), result);

  orbit.appendChild(node);
  nodes.set(id, node);
  placeAll();
}

function finishNode(id: string, result: string, isError: boolean): void {
  const node = nodes.get(id);
  if (!node) return;
  node.dataset['state'] = isError ? 'error' : 'done';
  setBadge($('.badge', node), isError ? 'error' : 'done', isError ? 'ผิดพลาด' : 'เสร็จ');
  const body = $('.node-result', node);
  body.className = 'node-result';
  setText(body, result || '— ไม่มีผลลัพธ์ —');

  const line = lines.querySelector(`line[data-for="${id}"]`);
  if (line) (line as SVGLineElement).dataset['state'] = node.dataset['state'] ?? 'done';
}

// ── ฟีด ──
function addFeed(who: string, text: string, tag: string): void {
  feedEmpty.hidden = true;
  const entry = el('div', 'feed-entry');
  entry.dataset['tag'] = tag;

  const head = el('div', 'feed-head');
  head.append(el('span', 'feed-who', who), el('span', 'feed-tag', tag));
  entry.append(head, el('div', 'feed-text', text));

  feed.append(entry);
  feed.scrollTop = feed.scrollHeight;
}

// ── event ──
function handle(ev: HiveEvent): void {
  switch (ev.type) {
    case 'phase':
      if (ev.phase) setPhase(ev.phase);
      break;

    case 'main_text': {
      const tag =
        ev.kind === 'synthesis' ? 'synthesis' : ev.kind === 'error' ? 'error' : ev.kind ?? 'plan';
      addFeed('Maestro', ev.text ?? '', tag);
      if (ev.kind === 'error') {
        banner.classList.add('show');
        setText(banner, `⚠ ${ev.text ?? ''}`);
      }
      if (ev.kind === 'note') {
        notice.hidden = false;
        setText(notice, ev.text ?? '');
      }
      break;
    }

    case 'spawn':
      if (!ev.id) break;
      spawnNode(ev.id, ev.subagent_type ?? 'sub-agent', ev.task ?? '');
      addFeed(`spawn → ${ev.subagent_type ?? 'sub-agent'}`, ev.task ?? '', 'Task');
      break;

    case 'subagent_result':
      if (!ev.id) break;
      finishNode(ev.id, ev.result ?? '', ev.error === true);
      addFeed(`sub-agent ตอบกลับ`, ev.result ?? '', 'result');
      break;

    case 'result':
      finalCard.classList.add('show');
      setText(finalBody, ev.text ?? '');
      break;

    case 'cost':
      if (ev.total !== undefined) {
        costBadge.hidden = false;
        setText(costBadge, `Maestro รวม $${ev.total.toFixed(4)}`);
      }
      break;

    case 'error':
      banner.classList.add('show');
      setText(banner, `⚠ ${ev.text ?? 'เกิดข้อผิดพลาด'}`);
      break;
  }
}

// ── เริ่ม / จบ ──
function finish(): void {
  stream = null;
  goBtn.disabled = false;
  cancelBtn.disabled = true;
  goBtn.textContent = '▶ เริ่ม';
  live.hidden = true;
  hub.classList.remove('busy');
  setBadge(statusBadge, 'done', 'ภารกิจเสร็จสิ้น');
}

function start(): void {
  const q = input.value.trim();
  if (!q || stream) return;

  banner.classList.remove('show');
  finalCard.classList.remove('show');
  costBadge.hidden = true;
  notice.hidden = true;
  feed.querySelectorAll('.feed-entry').forEach((n) => n.remove());
  feedEmpty.hidden = false;
  nodes.forEach((n) => n.remove());
  nodes.clear();
  expected = 3;
  lines.innerHTML = '';
  for (const s of $$('.step')) s.dataset['on'] = '0';

  goBtn.disabled = true;
  cancelBtn.disabled = false;
  goBtn.textContent = 'กำลังทำงาน…';
  live.hidden = false;
  hub.classList.add('busy');
  setBadge(statusBadge, 'working', 'กำลังทำภารกิจ');
  addFeed('Maestro', `รับโจทย์: ${q}`, 'start');

  stream = openStream<HiveEvent>(`/api/hive?q=${encodeURIComponent(q)}`, {
    onEvent: handle,
    onDone: finish,
    onError: (msg) => {
      banner.classList.add('show');
      setText(banner, `⚠ ${msg}`);
    },
  });
}

/** ตัดการเชื่อมต่อ → server เห็น req 'close' → ฆ่า claude ที่กำลังรัน (รวม sub-agent) */
function cancel(): void {
  if (!stream) return;
  stream.close();
  addFeed('Maestro', 'ผู้ใช้สั่งยกเลิก — หยุด hive และ sub-agent ทั้งหมด', 'error');
  banner.classList.add('show');
  setText(banner, '⚠ ยกเลิกภารกิจแล้ว');
}

goBtn.addEventListener('click', start);
cancelBtn.addEventListener('click', cancel);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') start();
});

for (const chip of $$<HTMLButtonElement>('#chips .chip')) {
  chip.addEventListener('click', () => {
    input.value = chip.textContent ?? '';
    input.focus();
  });
}

// วงโคจรคำนวณจากขนาดจริงของกล่อง — ต้องวางใหม่เมื่อขนาดเปลี่ยน
window.addEventListener('resize', placeAll);
