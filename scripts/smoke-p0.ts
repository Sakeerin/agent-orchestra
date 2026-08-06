/**
 * เกณฑ์ผ่าน P0 — พิสูจน์ว่า runner.ts เรียก Agent CLI จริงบน Windows ได้
 *
 *   npm run smoke:p0
 *
 * ยิง claude 1 ครั้งด้วย prompt สั้นที่สุด (มีค่าใช้จ่ายจริงหลักเศษสตางค์)
 * แล้วยืนยันว่า: spawn .cmd shim ได้ · ได้ JSON กลับ · ภาษาไทยไม่เพี้ยน
 */
import { resolveBin, runCLI, stripAnsi } from '../src/runner.js';
import { WORKERS, type AgentKey } from '../src/types.js';

const CLI: Record<AgentKey, string> = {
  maestro: 'claude',
  presto: 'codex',
  cadenza: 'opencode',
  tutti: 'agy',
};

const PROMPT = 'ตอบกลับด้วยคำว่า พร้อม เพียงคำเดียว ห้ามมีอย่างอื่น';

function line(label: string, value: string) {
  console.log(`  ${label.padEnd(22)} ${value}`);
}

async function main() {
  console.log('\n── 1. resolveBin: หา CLI บน PATH ──');
  for (const key of ['maestro', ...WORKERS] as AgentKey[]) {
    const bin = resolveBin(CLI[key]);
    line(`${key} (${CLI[key]})`, bin ?? 'ไม่พบ — not_installed');
  }

  console.log('\n── 2. runCLI: เรียก claude จริง ──');
  const args = ['-p', PROMPT, '--output-format', 'json'];
  line('คำสั่ง', `claude ${args.map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}`);

  const r = await runCLI(CLI.maestro, args, { timeoutMs: 120_000 });
  line('ok', String(r.ok));
  line('exit code', String(r.code));
  line('เวลาที่ใช้', `${(r.ms / 1000).toFixed(1)}s`);
  if (r.error) line('error', r.error);
  if (r.stderr.trim()) line('stderr', stripAnsi(r.stderr).trim().slice(0, 200));

  if (!r.ok) {
    console.error('\nFAIL — runCLI ไม่สำเร็จ\n');
    process.exitCode = 1;
    return;
  }

  console.log('\n── 3. แกะ JSON ──');
  let parsed: { result?: unknown; total_cost_usd?: unknown };
  try {
    parsed = JSON.parse(r.stdout.trim());
  } catch {
    console.error('FAIL — stdout ไม่ใช่ JSON:', r.stdout.slice(0, 300));
    process.exitCode = 1;
    return;
  }

  const text = String(parsed.result ?? '').trim();
  line('result', JSON.stringify(text));
  line('total_cost_usd', String(parsed.total_cost_usd ?? '(ไม่มี)'));

  console.log('\n── 4. ตรวจภาษาไทย ──');
  const hasThai = /[฀-๿]/.test(text);
  const corrupted = text.includes('�');
  line('มีอักษรไทย', hasThai ? 'ใช่' : 'ไม่ — โมเดลอาจตอบภาษาอื่น');
  line('มี replacement char', corrupted ? 'มี — decode พัง!' : 'ไม่มี');

  const pass = !corrupted && typeof parsed.total_cost_usd === 'number' && text.length > 0;
  console.log(`\n${pass ? 'PASS' : 'FAIL'} — เกณฑ์ผ่าน P0\n`);
  if (!pass) process.exitCode = 1;
}

await main();
