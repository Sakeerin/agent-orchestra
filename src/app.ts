/**
 * app.ts — Express app (แยกจากการ listen เพื่อให้เทสต์ยกขึ้นมาบนพอร์ตสุ่มได้)
 */

import express, { type Express } from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { probeAll } from './health.js';
import { runHiveSession, type HiveEmit, type HiveSessionDeps } from './hive-session.js';
import { runPipeline, type Emit, type PipelineDeps } from './orchestrate.js';
import { runQuest, type QuestDeps, type QuestEmit } from './rpg.js';
import { sanitizePrompt } from './agents.js';
import { openSse } from './sse.js';
import type { HealthReport } from './types.js';

const HERE = dirname(fileURLToPath(import.meta.url));

export interface AppDeps {
  pipeline?: (question: string, emit: Emit, deps: PipelineDeps) => Promise<void>;
  hive?: (question: string, emit: HiveEmit, deps: HiveSessionDeps) => Promise<void>;
  quest?: (question: string, emit: QuestEmit, deps: QuestDeps) => Promise<void>;
  probe?: () => Promise<HealthReport>;
  publicDir?: string;
  heartbeatMs?: number;
  /** กันกดรัว — การรัน 1 ครั้งมีค่าใช้จ่ายจริงหลักสิบสตางค์ถึงหลักบาท */
  maxConcurrent?: number;
}

export function createApp(deps: AppDeps = {}): Express {
  const {
    pipeline = runPipeline,
    hive = runHiveSession,
    quest = runQuest,
    probe = probeAll,
    // src/ ตอน dev (tsx) กับ dist/ ตอน build — public อยู่ระดับเดียวกันทั้งคู่
    publicDir = join(HERE, '..', 'public'),
    heartbeatMs,
    maxConcurrent = Number(process.env['MAX_CONCURRENT_RUNS'] ?? 1),
  } = deps;

  const app = express();
  let running = 0;

  app.get('/api/health', async (_req, res) => {
    try {
      res.json(await probe());
    } catch (e) {
      res.status(500).json({ error: String(e instanceof Error ? e.message : e) });
    }
  });

  /**
   * โครงเดียวกันทั้งสองโหมด: ตรวจโจทย์ → กันกดรัว → เปิด SSE → เดินงาน → ปิดให้เรียบร้อย
   * (โหมด RPG ใน P4 จะมาเสียบตรงนี้ด้วย)
   */
  const streamRoute =
    <E>(runMode: (q: string, emit: (e: E) => void, deps: { signal: AbortSignal }) => Promise<void>) =>
    async (req: express.Request, res: express.Response): Promise<void> => {
      const question = sanitizePrompt(String(req.query['q'] ?? ''));
      if (!question) {
        res.status(400).json({ error: 'ต้องส่งโจทย์มาด้วย (?q=...)' });
        return;
      }
      if (running >= maxConcurrent) {
        res
          .status(429)
          .json({ error: `มีภารกิจกำลังทำงานอยู่แล้ว (จำกัด ${maxConcurrent} งานพร้อมกัน)` });
        return;
      }

      running++;
      const sse = openSse(req, res, heartbeatMs !== undefined ? { heartbeatMs } : {});
      try {
        await runMode(question, (e) => sse.send(e), { signal: sse.signal });
      } catch (e) {
        sse.send({ type: 'error', text: String(e instanceof Error ? e.message : e) });
        sse.send({ type: 'done' });
      } finally {
        running--;
        sse.close();
      }
    };

  app.get('/api/run', streamRoute(pipeline));
  app.get('/api/hive', streamRoute(hive));
  app.get('/api/quest', streamRoute(quest));

  app.use(express.static(publicDir, { extensions: ['html'] }));

  return app;
}
