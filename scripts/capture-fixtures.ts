/**
 * เก็บ output ดิบของ Agent CLI จริงไว้เป็น fixture ให้ parser เทสต์ด้วย
 *
 *   npm run capture
 *
 * ยิงผ่าน runCLI ตัวเดียวกับที่แอปใช้ — สิ่งที่เก็บได้จึงเป็นสิ่งที่แอปเห็นจริง
 * (สำคัญ: stdin ถูกปิด ไม่งั้น codex จะค้างรอ input จาก stdin)
 *
 * มีค่าใช้จ่ายจริง — รันเมื่อจำเป็นเท่านั้น ไม่ใช่ทุกครั้งที่เทสต์
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { runCLI } from '../src/runner.js';

const OUT_DIR = join(process.cwd(), 'tests', 'fixtures', 'cli');
const PROMPT = 'ตอบกลับสั้นที่สุดว่า pong';

const TARGETS: Array<{ name: string; cmd: string; args: string[] }> = [
  { name: 'claude', cmd: 'claude', args: ['-p', PROMPT, '--output-format', 'json'] },
  { name: 'codex', cmd: 'codex', args: ['exec', '--json', '--skip-git-repo-check', PROMPT] },
  { name: 'opencode', cmd: 'opencode', args: ['run', PROMPT] },
  { name: 'agy', cmd: 'agy', args: ['--print', PROMPT] },
];

mkdirSync(OUT_DIR, { recursive: true });

for (const t of TARGETS) {
  process.stdout.write(`\n── ${t.name} ──\n`);
  // รันนอกโปรเจกต์ — กัน agentic CLI เผลอไปแก้ไฟล์ในนี้
  const r = await runCLI(t.cmd, t.args, { timeoutMs: 150_000, cwd: tmpdir() });

  console.log(`  ok=${r.ok} code=${r.code} error=${r.error ?? '-'} ${(r.ms / 1000).toFixed(1)}s`);
  console.log(`  stdout ${r.stdout.length} chars / stderr ${r.stderr.length} chars`);

  writeFileSync(join(OUT_DIR, `${t.name}.out.txt`), r.stdout, 'utf8');
  writeFileSync(join(OUT_DIR, `${t.name}.err.txt`), r.stderr, 'utf8');
  writeFileSync(
    join(OUT_DIR, `${t.name}.meta.json`),
    JSON.stringify({ ok: r.ok, code: r.code, error: r.error ?? null }, null, 2),
    'utf8',
  );

  const preview = (r.stdout || r.stderr).slice(0, 400).replace(/\n/g, '\n    ');
  console.log(`    ${preview}`);
}

console.log(`\nเก็บไว้ที่ ${OUT_DIR}\n`);
