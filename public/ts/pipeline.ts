/** pipeline.ts — หน้าแรก: Maestro สั่ง worker 3 ตัวทำงานขนานกัน */

import { $, $$, el, secs, setBadge, setText } from './dom.js';
import { AGENT_NAME, type AgentKey, type HealthReport, type PipelineEvent } from './events.js';
import { openStream, type SseHandle } from './sse.js';

const input = $<HTMLInputElement>('#q');
const goBtn = $<HTMLButtonElement>('#go');
const cancelBtn = $<HTMLButtonElement>('#cancel');
const statusBadge = $('#status');
const banner = $('#banner');
const feed = $('#feed');
const feedEmpty = $('#feed-empty');
const live = $('#live');
const finalCard = $('#final');
const finalBody = $('#final-body');
const costBadge = $('#cost');
const notice = $('#notice');

let stream: SseHandle | null = null;
let mockAgents = new Set<AgentKey>();

// ── การ์ด agent ──
const card = (agent: AgentKey) => $(`[data-agent="${agent}"]`);
const part = (agent: AgentKey, role: string) => $(`[data-role="${role}"]`, card(agent));

function resetCards(): void {
  for (const c of $$('[data-agent]')) {
    const agent = c.getAttribute('data-agent') as AgentKey;
    setBadge($('[data-role="status"]', c), 'waiting', 'รอ');
    const body = $('[data-role="body"]', c);
    body.className = 'agent-body empty';
    setText(body, agent === 'maestro' ? '— รอรับโจทย์ —' : '— ยังไม่ได้รับ subtask —');
    $$('.agent-task', c).forEach((n) => n.remove());
    $$('.agent-time', c).forEach((n) => n.remove());
  }
}

function showTask(agent: AgentKey, task: string): void {
  const c = card(agent);
  $$('.agent-task', c).forEach((n) => n.remove());
  const node = el('div', 'agent-task', task);
  $('[data-role="cmd"]', c).after(node);
}

/** ป้าย MOCK ติดค้างไว้ตลอด บอกว่าการ์ดใบนี้ไม่ได้ใช้ CLI จริง */
function markMock(agent: AgentKey, detail: string): void {
  const badges = $('.agent-badges', card(agent));
  if ($$('.badge-mock', badges).length) return;
  const b = el('span', 'badge badge-mock', 'MOCK');
  b.title = detail;
  badges.prepend(b);
}

// ── stepper ──
const PHASE_ORDER = ['plan', 'assign', 'work', 'synthesize', 'done'];

function setPhase(phase: string): void {
  const reached = PHASE_ORDER.indexOf(phase);
  for (const s of $$('.step')) {
    const i = PHASE_ORDER.indexOf(s.dataset['phase'] ?? '');
    s.dataset['on'] = i >= 0 && i <= reached ? '1' : '0';
  }
}

function clearPhases(): void {
  for (const s of $$('.step')) s.dataset['on'] = '0';
}

// ── ฟีดสายสื่อสาร ──
function addMsg(from: AgentKey, to: string, text: string, tag?: string): void {
  feedEmpty.hidden = true;
  const msg = el('div', 'msg');
  msg.style.setProperty('--accent', `var(--${from})`);

  const head = el('div', 'msg-head');
  head.append(el('span', 'msg-from', AGENT_NAME[from] ?? from), el('span', 'msg-to', `→ ${to}`));
  if (tag) head.append(el('span', 'msg-tag', tag));

  msg.append(head, el('div', 'msg-text', text));
  feed.append(msg);
  feed.scrollTop = feed.scrollHeight;
}

// ── จัดการ event ──
function handle(ev: PipelineEvent): void {
  switch (ev.type) {
    case 'phase':
      if (ev.phase) setPhase(ev.phase);
      break;

    case 'maestro_plan':
      setBadge(part('maestro', 'status'), 'done', 'เสร็จ');
      {
        const body = part('maestro', 'body');
        body.className = 'agent-body';
        setText(body, ev.text ?? '');
      }
      break;

    case 'task_assigned':
      if (ev.agent && ev.task) showTask(ev.agent, ev.task);
      break;

    case 'worker_start':
      if (!ev.agent) break;
      setBadge(part(ev.agent, 'status'), 'working', 'กำลังทำงาน');
      if (ev.cmdline) setText(part(ev.agent, 'cmd'), ev.cmdline);
      break;

    case 'worker_result': {
      if (!ev.agent) break;
      setBadge(part(ev.agent, 'status'), ev.ok ? 'done' : 'error', ev.ok ? 'เสร็จ' : 'ผิดพลาด');
      const body = part(ev.agent, 'body');
      body.className = ev.ok ? 'agent-body' : 'agent-body is-error';
      setText(body, ev.text || '— ไม่มีผลลัพธ์ —');
      if (ev.mock) markMock(ev.agent, 'ผลจำลอง — CLI ตัวจริงใช้งานไม่ได้บนเครื่องนี้');
      if (ev.ms !== undefined) {
        $('.agent-badges', card(ev.agent)).append(el('span', 'agent-time', secs(ev.ms)));
      }
      break;
    }

    case 'chat':
      if (ev.from) addMsg(ev.from, ev.to ?? 'ทีมทั้งหมด', ev.text ?? '', ev.tag);
      break;

    case 'result':
      finalCard.classList.add('show');
      setText(finalBody, ev.text ?? '');
      finalCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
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

// ── เริ่ม / จบ ภารกิจ ──
function finish(): void {
  stream = null;
  goBtn.disabled = false;
  cancelBtn.disabled = true;
  goBtn.textContent = '▶ เริ่มภารกิจ';
  live.hidden = true;
  setBadge(statusBadge, 'done', 'ภารกิจเสร็จสิ้น');

  const mocked = [...mockAgents];
  if (mocked.length) {
    notice.hidden = false;
    setText(
      notice,
      `หมายเหตุ: ${mocked.map((a) => AGENT_NAME[a]).join(' · ')} ใช้ผลจำลอง (MOCK) ` +
        `เพราะ CLI ตัวจริงใช้งานไม่ได้บนเครื่องนี้ — อย่านำส่วนนั้นไปอ้างอิง`,
    );
  }
}

function start(): void {
  const q = input.value.trim();
  if (!q || stream) return;

  banner.classList.remove('show');
  finalCard.classList.remove('show');
  costBadge.hidden = true;
  notice.hidden = true;
  feed.querySelectorAll('.msg').forEach((n) => n.remove());
  feedEmpty.hidden = false;
  resetCards();
  clearPhases();
  for (const a of mockAgents) markMock(a, 'CLI ตัวจริงใช้งานไม่ได้บนเครื่องนี้');

  goBtn.disabled = true;
  cancelBtn.disabled = false;
  goBtn.textContent = 'กำลังทำงาน…';
  live.hidden = false;
  setBadge(statusBadge, 'working', 'กำลังทำภารกิจ');

  stream = openStream<PipelineEvent>(`/api/run?q=${encodeURIComponent(q)}`, {
    onEvent: handle,
    onDone: finish,
    onError: (msg) => {
      banner.classList.add('show');
      setText(banner, `⚠ ${msg}`);
    },
  });
}

/**
 * ยกเลิกจริง ไม่ใช่แค่ซ่อน UI — ตัดการเชื่อมต่อทำให้ server เห็น req 'close'
 * แล้วสั่ง abort ต่อไปถึง runCLI ที่ฆ่า process tree ของ CLI ที่กำลังรันอยู่
 */
function cancel(): void {
  if (!stream) return;
  stream.close();
  banner.classList.add('show');
  setText(banner, '⚠ ยกเลิกภารกิจแล้ว — สั่งหยุด CLI ที่กำลังรันเรียบร้อย');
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

// ── ตรวจสภาพ CLI ตั้งแต่เปิดหน้า เพื่อบอกล่วงหน้าว่าตัวไหนจะใช้ผลจำลอง ──
void (async () => {
  try {
    const report: HealthReport = await (await fetch('/api/health')).json();
    mockAgents = new Set(
      (Object.keys(report) as AgentKey[]).filter((k) => report[k]?.status !== 'ok'),
    );
    for (const a of mockAgents) markMock(a, report[a]?.detail ?? 'CLI ใช้งานไม่ได้');
  } catch {
    /* ไม่เป็นไร — เดี๋ยวรู้ตอนรันจริงอยู่ดี */
  }
})();
