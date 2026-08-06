/**
 * เกณฑ์ผ่าน P1 — health check รายงานสถานะ CLI ทั้ง 4 ตัวถูกต้อง
 * และ dispatch เลือกของจริง/mock ได้ตรงกับสถานะนั้น
 *
 *   npm run smoke:p1
 *
 * ไม่มีค่าใช้จ่าย: probe ใช้แค่ `--version` ส่วน dispatch ทดสอบเฉพาะตัวที่ตกไป mock
 */
import { AGENTS } from '../src/agents.js';
import { askOrMock, allowMock } from '../src/dispatch.js';
import { probeAll } from '../src/health.js';
import { WORKERS, type AgentKey } from '../src/types.js';

const ALL: AgentKey[] = ['maestro', ...WORKERS];

const ICON: Record<string, string> = {
  ok: '✅',
  missing: '❌',
  broken: '⚠️ ',
  unauthenticated: '🔒',
};

console.log('\n── 1. probeAll: ตรวจสภาพ CLI ──');
const report = await probeAll({ timeoutMs: 30_000 });

for (const key of ALL) {
  const e = report[key];
  const a = AGENTS[key];
  console.log(
    `  ${ICON[e.status] ?? '  '} ${a.name.padEnd(9)} ${a.cli.padEnd(9)} ${e.status.padEnd(16)} ${(e.detail ?? '').slice(0, 70)}`,
  );
}

console.log('\n── 2. dispatch: เลือกของจริงหรือ mock ──');
console.log(`  ALLOW_MOCK = ${allowMock()}\n`);

// ทดสอบเฉพาะตัวที่ใช้ไม่ได้ — ตัวที่ใช้ได้จะเสียเงินจริง ปล่อยให้ smoke:p0 กับ P2 คุมแทน
for (const key of WORKERS) {
  const e = report[key];
  if (e.status === 'ok') {
    console.log(`  ${AGENTS[key].name.padEnd(9)} → CLI จริง (ข้ามการเรียกในสโมกเทสต์ กันค่าใช้จ่าย)`);
    continue;
  }
  const ans = await askOrMock(key, 'ทดสอบระบบ', { delay: false });
  const tag = ans.mock ? 'MOCK' : 'ของจริง';
  console.log(
    `  ${AGENTS[key].name.padEnd(9)} → ${tag.padEnd(8)} ok=${String(ans.ok).padEnd(5)} เหตุผล: ${(ans.error ?? '-').slice(0, 60)}`,
  );
}

console.log('\n── 3. ตรวจเกณฑ์ ──');
const checks: Array<[string, boolean]> = [
  ['probe ครบทั้ง 4 ตัว', ALL.every((k) => report[k]?.status !== undefined)],
  ['ทุกตัวมี detail ให้คนอ่านเข้าใจ', ALL.every((k) => (report[k].detail ?? '').length > 0)],
  ['Maestro (claude) ใช้งานได้', report.maestro.status === 'ok'],
  [
    'ตัวที่ใช้ไม่ได้ตกไป mock และติดธง mock',
    (
      await Promise.all(
        WORKERS.filter((w) => report[w].status !== 'ok').map((w) =>
          askOrMock(w, 'x', { delay: false }).then((a) => a.mock === true),
        ),
      )
    ).every(Boolean),
  ],
];

let pass = true;
for (const [label, okay] of checks) {
  console.log(`  ${okay ? 'PASS' : 'FAIL'}  ${label}`);
  if (!okay) pass = false;
}

console.log(`\n${pass ? 'PASS' : 'FAIL'} — เกณฑ์ผ่าน P1\n`);
if (!pass) process.exitCode = 1;
