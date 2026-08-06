/**
 * events.ts — โครง event ที่ฝั่งเบราว์เซอร์ใช้
 *
 * สะท้อน PipelineEvent ใน src/types.ts แต่ประกาศซ้ำที่นี่เพราะ tsconfig.client
 * ตั้ง rootDir ไว้ที่ public/ts จึง import ข้ามไป src/ ไม่ได้
 * ประกาศเฉพาะฟิลด์ที่ UI ใช้จริง จะได้ไม่ต้องตามแก้ทุกครั้งที่ฝั่ง server เพิ่มฟิลด์
 */

export type WorkerKey = 'presto' | 'cadenza' | 'tutti';
export type AgentKey = 'maestro' | WorkerKey;

export type Phase = 'plan' | 'assign' | 'work' | 'synthesize' | 'done';

export interface PipelineEvent {
  type:
    | 'phase'
    | 'maestro_plan'
    | 'task_assigned'
    | 'worker_start'
    | 'worker_result'
    | 'chat'
    | 'result'
    | 'cost'
    | 'error'
    | 'done';
  phase?: Phase;
  text?: string;
  tasks?: string[];
  agent?: AgentKey;
  task?: string;
  cmdline?: string;
  ok?: boolean;
  ms?: number;
  mock?: boolean;
  from?: AgentKey;
  to?: string;
  tag?: string;
  total?: number;
}

export type CliStatus = 'ok' | 'missing' | 'broken' | 'unauthenticated';

export interface HealthEntry {
  status: CliStatus;
  cli: string;
  detail?: string;
}

export type HealthReport = Record<AgentKey, HealthEntry>;

export const AGENT_NAME: Record<AgentKey, string> = {
  maestro: 'Maestro',
  presto: 'Presto',
  cadenza: 'Cadenza',
  tutti: 'Tutti',
};
