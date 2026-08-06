/** rpg.ts — โหมด 3: กิลด์ผู้กล้า — เลือก 1 คนออกลุย */

import { $, $$, el, secs, setBadge, setText } from './dom.js';
import { IsoScene, type CharSpec } from './iso.js';
import { openStream, type SseHandle } from './sse.js';

type WorkerKey = 'presto' | 'cadenza' | 'tutti';
type AgentKey = 'maestro' | WorkerKey;

interface QuestEvent {
  type:
    | 'phase'
    | 'pick'
    | 'hero_move'
    | 'hero_working'
    | 'hero_result'
    | 'log'
    | 'verdict'
    | 'cost'
    | 'error'
    | 'done';
  phase?: string;
  agent?: AgentKey;
  reason?: string;
  to?: 'desk' | 'master' | 'idle';
  cmdline?: string;
  text?: string;
  ms?: number;
  mock?: boolean;
  who?: AgentKey;
  evaluate?: number;
  summarize?: number;
  total?: number;
}

const NAME: Record<AgentKey, string> = {
  maestro: 'Maestro',
  presto: 'Presto',
  cadenza: 'Cadenza',
  tutti: 'Tutti',
};

const COLOR: Record<AgentKey, string> = {
  maestro: '#535353',
  presto: '#535353',
  cadenza: '#535353',
  tutti: '#535353',
};

const input = $<HTMLInputElement>('#q');
const goBtn = $<HTMLButtonElement>('#go');
const cancelBtn = $<HTMLButtonElement>('#cancel');
const statusBadge = $('#status');
const banner = $('#banner');
const journal = $('#journal');
const journalEmpty = $('#journal-empty');
const live = $('#live');
const verdictCard = $('#verdict');
const verdictBody = $('#verdict-body');
const verdictSub = $('#verdict-sub');
const costBox = $('#cost');
const notice = $('#notice');

let stream: SseHandle | null = null;
let timerId = 0;

// ── ฉาก isometric ──
const CHARS: CharSpec[] = [
  { key: 'maestro', name: 'Maestro', color: COLOR.maestro, desk: { x: 1.2, y: 5.6 } },
  { key: 'presto', name: 'Presto', color: COLOR.presto, desk: { x: 1.6, y: 1.4 } },
  { key: 'cadenza', name: 'Cadenza', color: COLOR.cadenza, desk: { x: 5.4, y: 1.6 } },
  { key: 'tutti', name: 'Tutti', color: COLOR.tutti, desk: { x: 6.2, y: 5.2 } },
];

const scene = new IsoScene($<HTMLCanvasElement>('#scene'), CHARS);
scene.start();

// ── stat pips ──
for (const box of $$('.stats')) {
  const stats = JSON.parse(box.dataset['stats'] ?? '{}') as Record<string, number>;
  for (const [name, value] of Object.entries(stats)) {
    const row = el('div', 'stat');
    row.append(el('span', 'stat-name', name));
    const pips = el('div', 'pips');
    for (let i = 0; i < 5; i++) {
      const pip = el('span', 'pip');
      pip.dataset['on'] = i < value ? '1' : '0';
      pips.append(pip);
    }
    row.append(pips);
    box.append(row);
  }
}

// ── การ์ด ──
const card = (agent: AgentKey) => $(`[data-agent="${agent}"]`);
const part = (agent: AgentKey, role: string) => $(`[data-role="${role}"]`, card(agent));

function resetCards(): void {
  for (const c of $$('.hero')) {
    c.dataset['chosen'] = '';
    setBadge($('[data-role="status"]', c), 'waiting', 'พร้อม');
    setText($('[data-role="reason"]', c), '');
    setText($('[data-role="output"]', c), '');
    $$('.hero-timer', c).forEach((n) => n.remove());
  }
  setBadge($('[data-role="status"]', card('maestro')), 'waiting', 'รอ');
}

// ── stepper ──
const PHASE_ORDER = ['evaluate', 'pick', 'work', 'report', 'done'];

function setPhase(phase: string): void {
  const reached = PHASE_ORDER.indexOf(phase);
  for (const s of $$('.step')) {
    const i = PHASE_ORDER.indexOf(s.dataset['phase'] ?? '');
    s.dataset['on'] = i >= 0 && i <= reached ? '1' : '0';
  }
}

// ── บันทึก ──
function addLog(who: AgentKey, text: string): void {
  journalEmpty.hidden = true;
  const entry = el('div', 'entry');
  entry.style.setProperty('--accent', COLOR[who] ?? 'var(--border-hi)');
  entry.append(el('div', 'entry-who', NAME[who] ?? who), el('div', 'entry-text', text));
  journal.append(entry);
  journal.scrollTop = journal.scrollHeight;
}

// ── ตัวจับเวลาระหว่างผู้กล้าทำงาน ──
function startTimer(agent: WorkerKey): void {
  const holder = el('div', 'hero-timer', '◔ 0.0s');
  card(agent).append(holder);
  const t0 = Date.now();
  timerId = window.setInterval(() => {
    setText(holder, `◔ ${secs(Date.now() - t0)}`);
  }, 100);
}

function stopTimer(agent: WorkerKey, ms: number): void {
  window.clearInterval(timerId);
  timerId = 0;
  const holder = card(agent).querySelector('.hero-timer');
  if (holder) setText(holder, `◔ ${secs(ms)}`);
}

// ── event ──
let chosen: WorkerKey | null = null;

function handle(ev: QuestEvent): void {
  switch (ev.type) {
    case 'phase':
      if (ev.phase) setPhase(ev.phase);
      if (ev.phase === 'evaluate') setBadge(part('maestro', 'status'), 'working', 'กำลังประเมิน');
      if (ev.phase === 'pick') setBadge(part('maestro', 'status'), 'done', 'เลือกแล้ว');
      break;

    case 'pick': {
      const agent = ev.agent as WorkerKey;
      chosen = agent;
      for (const c of $$('.hero')) {
        c.dataset['chosen'] = c.getAttribute('data-agent') === agent ? '1' : '0';
      }
      setText(part(agent, 'reason'), `✗ ${ev.reason ?? ''}`);
      verdictSub.textContent = `Maestro สรุปจากรายงานของ ${NAME[agent]}`;
      break;
    }

    case 'hero_move':
      if (!ev.agent) break;
      if (ev.to === 'desk') scene.setState(ev.agent, 'walking', 'ได้รับเควส!');
      else if (ev.to === 'master') scene.setState(ev.agent, 'reporting', 'รายงานผล!');
      break;

    case 'hero_working': {
      const agent = ev.agent as WorkerKey;
      setBadge(part(agent, 'status'), 'working', 'กำลังทำงาน');
      if (ev.cmdline) setText(part(agent, 'cmd'), ev.cmdline);
      scene.setState(agent, 'walking', '◉ กำลังทำงาน…');
      startTimer(agent);
      break;
    }

    case 'hero_result': {
      const agent = ev.agent as WorkerKey;
      setBadge(part(agent, 'status'), 'done', 'เสร็จ');
      setText(part(agent, 'output'), ev.text ?? '');
      stopTimer(agent, ev.ms ?? 0);
      if (ev.mock) {
        const badges = $('.agent-badges', card(agent));
        const b = el('span', 'badge badge-mock', 'MOCK');
        b.title = 'ผลจำลอง — CLI ตัวจริงใช้งานไม่ได้บนเครื่องนี้';
        badges.prepend(b);
        notice.hidden = false;
        setText(
          notice,
          `หมายเหตุ: ${NAME[agent]} ใช้ผลจำลอง (MOCK) เพราะ CLI ตัวจริงใช้งานไม่ได้บนเครื่องนี้ — อย่านำไปอ้างอิง`,
        );
      }
      break;
    }

    case 'log':
      if (ev.who) addLog(ev.who, ev.text ?? '');
      break;

    case 'verdict':
      verdictCard.classList.add('show');
      setText(verdictBody, ev.text ?? '');
      setBadge(part('maestro', 'status'), 'done', 'สรุปแล้ว');
      break;

    case 'cost':
      costBox.hidden = false;
      costBox.innerHTML = '';
      costBox.append(
        el('div', '', `ประเมิน $${(ev.evaluate ?? 0).toFixed(4)}`),
        el('div', '', `สรุป $${(ev.summarize ?? 0).toFixed(4)}`),
      );
      const total = el('div');
      total.append('รวม ', el('b', '', `$${(ev.total ?? 0).toFixed(4)}`));
      costBox.append(total);
      break;

    case 'error':
      banner.classList.add('show');
      setText(banner, `⚠ ${ev.text ?? 'เกิดข้อผิดพลาด'}`);
      break;
  }
}

// ── เริ่ม / ยกเลิก ──
function finish(): void {
  stream = null;
  window.clearInterval(timerId);
  goBtn.disabled = false;
  cancelBtn.disabled = true;
  goBtn.textContent = '▶ รับเควส';
  live.hidden = true;
  setBadge(statusBadge, 'done', 'เควสจบแล้ว');
  if (chosen) scene.setState(chosen, 'idle', null);
}

function start(): void {
  const q = input.value.trim();
  if (!q || stream) return;

  banner.classList.remove('show');
  verdictCard.classList.remove('show');
  costBox.hidden = true;
  notice.hidden = true;
  journal.querySelectorAll('.entry').forEach((n) => n.remove());
  journalEmpty.hidden = false;
  resetCards();
  scene.resetAll();
  chosen = null;
  for (const s of $$('.step')) s.dataset['on'] = '0';

  goBtn.disabled = true;
  cancelBtn.disabled = false;
  goBtn.textContent = 'กำลังผจญภัย…';
  live.hidden = false;
  setBadge(statusBadge, 'working', 'เควสกำลังดำเนินอยู่');

  stream = openStream<QuestEvent>(`/api/quest?q=${encodeURIComponent(q)}`, {
    onEvent: handle,
    onDone: finish,
    onError: (msg) => {
      banner.classList.add('show');
      setText(banner, `⚠ ${msg}`);
    },
  });
}

/**
 * ยกเลิกจริง ไม่ใช่แค่ซ่อน UI — ปิด EventSource ทำให้ server เห็น req 'close'
 * แล้วสั่ง abort ต่อไปถึง runCLI ที่ฆ่า process tree ของ CLI ที่กำลังรันอยู่
 */
function cancel(): void {
  if (!stream) return;
  stream.close();
  addLog('maestro', 'หัวหน้ากิลด์สั่งยกเลิกเควส — เรียกผู้กล้ากลับกิลด์');
  banner.classList.add('show');
  setText(banner, '⚠ ยกเลิกเควสแล้ว');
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
