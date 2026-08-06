// รัน runCLI ด้วย timeout ยาว ๆ แล้วปล่อยให้จบเอง
// ถ้า setTimeout ภายในไม่ถูก clear โปรเซสนี้จะค้างจนครบ timeout แทนที่จะจบทันที
import { runCLI } from '../../src/runner.ts';

const r = await runCLI('node', ['-e', 'process.stdout.write("ok")'], { timeoutMs: 180_000 });
process.stdout.write(r.stdout);
