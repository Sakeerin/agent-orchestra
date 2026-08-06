/**
 * server.ts — จุดเริ่มของเซิร์ฟเวอร์จริง
 *
 *   npm run dev    (tsx watch)
 *   npm start      (หลัง npm run build)
 */

import { createApp } from './app.js';
import { probeAll } from './health.js';
import { AGENTS } from './agents.js';
import { allowMock } from './dispatch.js';
import { WORKERS, type AgentKey } from './types.js';

const PORT = Number(process.env['PORT'] ?? 3000);
const ICON: Record<string, string> = { ok: '✅', missing: '❌', broken: '⚠️ ', unauthenticated: '🔒' };

const app = createApp();

app.listen(PORT, () => {
  console.log(`\n  AGENT ORCHESTRA  →  http://localhost:${PORT}\n`);

  // ตรวจสภาพ CLI ตั้งแต่ตอน boot เพื่อให้เห็นตั้งแต่แรกว่าตัวไหนจะตกไป mock
  void probeAll().then((report) => {
    console.log(`  ตรวจสภาพ Agent CLI  (ALLOW_MOCK=${allowMock()})`);
    for (const key of ['maestro', ...WORKERS] as AgentKey[]) {
      const e = report[key];
      console.log(
        `    ${ICON[e.status] ?? '  '} ${AGENTS[key].name.padEnd(9)} ${e.cli.padEnd(9)} ${e.status}`,
      );
    }
    console.log('');
  });
});
