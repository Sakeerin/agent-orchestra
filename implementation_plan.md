# AGENT ORCHESTRA — Implementation Plan

> ห้องบัญชาการ multi-agent — **Maestro** รับโจทย์แล้วสั่ง **Presto · Cadenza · Tutti** ทำงานขนานกัน แล้วสังเคราะห์กลับ (เรียก Agent CLI จริง)

เอกสารนี้แปลงสิ่งที่เห็นในสไลด์/เดโม (`img/` 36 ภาพ) ให้เป็นแผนพัฒนาที่ลงมือทำได้จริงบนเครื่อง Windows เครื่องนี้

| | |
|---|---|
| **Repo** | `D:\Claude\agent-orchestra` (greenfield — ยังว่างเปล่า) |
| **สแต็ค** | Node 22 + TypeScript + Express + vanilla frontend (ไม่มี framework) |
| **โหมด** | Pipeline · Claude Hive · RPG Guild |
| **แกนคิด** | ไม่เรียก API — **spawn Agent CLI จริงเป็น subprocess** แล้วสตรีมผลกลับหน้าเว็บผ่าน SSE |

---

## สารบัญ

1. [ภาพรวม & เป้าหมาย](#1-ภาพรวม--เป้าหมาย)
2. [คาสต์ตัวละคร & การ map ไป CLI](#2-คาสต์ตัวละคร--การ-map-ไป-cli)
3. [ผลตรวจสภาพแวดล้อมจริง](#3-ผลตรวจสภาพแวดล้อมจริง-อ่านก่อนเริ่ม)
4. [สถาปัตยกรรม & โครงไฟล์](#4-สถาปัตยกรรม--โครงไฟล์)
5. [Layer 0 — `runner.ts`](#5-layer-0--runnerts-ชั้นที่คุยกับ-os)
6. [Layer 1 — `agents.ts`](#6-layer-1--agentsts-แกะ-output-ที่ฟอร์แมตไม่เหมือนกัน)
7. [Mock fallback + Health check](#7-mock-fallback--health-check)
8. [โหมด 1 — Pipeline](#8-โหมด-1--pipeline)
9. [โหมด 2 — Claude Hive](#9-โหมด-2--claude-hive)
10. [โหมด 3 — RPG Guild](#10-โหมด-3--rpg-guild)
11. [ชั้น SSE ที่ใช้ร่วมกัน](#11-ชั้น-sse-ที่ใช้ร่วมกัน)
12. [Theme / CSS](#12-theme--css)
13. [แผนงานเป็นเฟส](#13-แผนงานเป็นเฟส)
14. [ความเสี่ยง & ข้อควรระวัง](#14-ความเสี่ยง--ข้อควรระวัง)
15. [วิธี verify](#15-วิธี-verify)

---

## 1. ภาพรวม & เป้าหมาย

AGENT ORCHESTRA คือเว็บแอปที่ทำให้ "การสั่งงาน AI agent หลายตัวพร้อมกัน" **มองเห็นได้** ผู้ใช้พิมพ์โจทย์ 1 ข้อ ระบบจะ spawn Agent CLI จริง (Claude Code, Codex, OpenCode, Antigravity) เป็น child process แล้ววาดสถานะทุกตัวแบบเรียลไทม์บนหน้าเว็บ จนได้คำตอบสังเคราะห์ก้อนเดียว พร้อมค่าใช้จ่ายจริง

**pattern แกน (จากสไลด์ภาพที่ 2):** ทั้ง Claude Code, Codex, OpenCode และ Antigravity ใช้ pattern เดียวกันหมด — *ตัวหลักแตกงานให้ sub-agent (context แยก) แล้วรวม summary กลับ* ต่างกันแค่ที่เก็บไฟล์นิยามกับ syntax การเรียก (`Agent tool` / `*.toml` / `--agent` / `invoke_subagent`) แอปนี้จึงห่อความต่างนั้นไว้ใน adapter ชั้นเดียว

**3 โหมด = 3 orchestration pattern ที่ต่างกันจริง:**

| โหมด | Pattern | ใครทำงาน |
|---|---|---|
| **Pipeline** | fan-out / fan-in | worker ทั้ง 3 ตัวรันขนานกัน |
| **Claude Hive** | nested sub-agent | `claude` ตัวเดียว spawn sub-agent ของตัวเองผ่าน Task tool |
| **RPG Guild** | routing | เลือก worker **1 ตัว** ที่เหมาะที่สุด |

**เป้าหมายที่วัดได้**
- โจทย์ 1 ข้อ → เห็นการ์ด agent เปลี่ยนสถานะแบบไม่พร้อมกัน (พิสูจน์ว่าขนานจริง)
- ทุกคำสั่งที่รันโชว์บนจอตรงกับที่ spawn จริง ไม่ใช่ข้อความตกแต่ง
- ค่าใช้จ่ายจริงจาก `total_cost_usd` ไม่ใช่ค่าประมาณ
- CLI ตัวไหนใช้ไม่ได้ ต้องบอกตรง ๆ — ห้ามให้ผล mock ดูเหมือนผลจริง

---

## 2. คาสต์ตัวละคร & การ map ไป CLI

> footer ในเดโมยืนยัน: *routing pattern · หัวหน้ากิลด์ **Maestro**=Claude Code · ผู้กล้า: **Presto**=Codex · **Cadenza**=OpenCode · **Tutti**=Antigravity*

| ชื่อ | บทบาท | RPG class | stats | CLI | คำสั่งจริง |
|---|---|---|---|---|---|
| **Maestro** 🎼 | ORCHESTRATOR | GUILD MASTER · หัวหน้ากิลด์<br>*วางแผน · ประเมิน · สรุป* | INT / WIS / CMD | `claude` | `claude -p "<prompt>" --output-format json` |
| **Presto** ⚡ | WORKER | SCOUT · นักสำรวจ<br>*ค้นเร็ว · ว่องไว* | SPD / INT / LCK | `codex` | `codex exec --json --skip-git-repo-check "<task>"` |
| **Cadenza** 🎹 | WORKER | MAGE · นักเวทวิเคราะห์<br>*เจาะลึก · เหตุผลแน่น* | INT / WIS / SPD | `opencode` | `opencode run "<task>"` |
| **Tutti** 🎻 | WORKER | SAGE · นักคัมภีร์<br>*รอบด้าน · มองภาพกว้าง* | WIS / INT / DEF | `agy` | `agy --print "<task>"` |

**ที่มาของชื่อ** — ทุกชื่อเป็นศัพท์ดนตรีจริงที่ความหมายตรงกับหน้าที่ ทำให้ชื่อ agent กับชื่อผลิตภัณฑ์ *AGENT ORCHESTRA* เป็นเรื่องเดียวกัน:

| ชื่อ | ศัพท์ดนตรี | ทำไมชื่อนี้ |
|---|---|---|
| **Maestro** | วาทยกร ผู้อำนวยเพลง | ไม่ได้เล่นเครื่องดนตรีเอง แต่คุมจังหวะ ชี้ว่าใครเข้าเมื่อไหร่ แล้วรวมทุกเสียงเป็นบทเดียว = ตรงกับ plan → dispatch → synthesize |
| **Presto** | จังหวะเร็วมาก (~168–200 BPM) | เร็วที่สุดในบรรดา tempo มาตรฐาน = SCOUT ที่เน้นค้นเร็ว ว่องไว |
| **Cadenza** | ท่อนที่ผู้เล่นเดี่ยวโชว์ฝีมือคนเดียว วงหยุดรอ | ลงลึกคนเดียวจนสุด = MAGE ที่เจาะลึก เหตุผลแน่น |
| **Tutti** | คำสั่งให้ "ทั้งวงเล่นพร้อมกัน" | เสียงรวมของทุกเครื่อง = SAGE ที่มองรอบด้าน เห็นภาพกว้าง |

```ts
export const WORKERS = ['presto', 'cadenza', 'tutti'] as const;
export type AgentKey = 'maestro' | (typeof WORKERS)[number];
```

> ⚠️ **ชื่อในเอกสารนี้ต่างจากชื่อในภาพ `img/` โดยตั้งใจ** — เวลาเทียบกับสกรีนช็อต ใช้ตารางนี้แปลง:
> `Athena → Maestro` · `Orion → Presto` · `Luna → Cadenza` · `Atlas → Tutti`
> บทบาท, RPG class, สีประจำตัว, และ CLI ที่ผูกอยู่ **ไม่เปลี่ยน** — เปลี่ยนแค่ชื่อกับ emoji

---

## 3. ผลตรวจสภาพแวดล้อมจริง (อ่านก่อนเริ่ม)

ตรวจบนเครื่องนี้แล้ว (Windows 11, Node v22.16.0, npm 11.6.1, pnpm + bun ครบ):

> 📌 **สถานะ CLI เปลี่ยนได้ตลอด** — ตารางนี้คือภาพ ณ ตอนที่บันทึก ระบบไม่ได้ยึดตามตารางนี้
> แต่ probe ด้วย `--version` จริงทุกครั้ง (cache 60 วินาที) ดูของจริงได้ที่ `npm run smoke:p1`

| Agent | CLI | สถานะ | ผลต่อแผน |
|---|---|---|---|
| Maestro | `claude` | ✅ v2.1.220 | ใช้ได้เต็ม |
| Presto | `codex` | ✅ ยืนยันแล้วว่ามีทั้ง `--json` และ `--skip-git-repo-check` | ใช้ได้เต็ม |
| Cadenza | `opencode` | ✅ **ใช้ได้แล้ว** (v1.18.11)<br>~~⚠️ เคย segfault ตอนทำ P0–P4 — `panic(main thread): Segmentation fault` (Bun v1.3.11 crash บน Windows x64)~~ | ใช้ได้เต็ม |
| Tutti | `agy` | ❌ ไม่ได้ติดตั้ง | **ต้อง mock** |

### ⚠️ ประเด็นที่ทำให้โค้ดในสไลด์รันบนเครื่องนี้ไม่ได้

สไลด์เขียนบน macOS (เห็นจาก path `/private/tmp/claude-501-...` ในภาพ activity feed) โค้ด `spawn(bin, args, ...)` ตรง ๆ **จะพังบน Windows** เพราะ:

1. CLI ทั้งหมดเป็น **`.cmd` shim** ใน `%APPDATA%\npm\` (มี `claude`, `claude.cmd`, `claude.ps1` ครบชุด)
2. **Node 20+ ปฏิเสธการ spawn `.cmd`/`.bat` โดยตรง** ถ้าไม่ตั้ง `shell` — จะได้ `EINVAL` (มาตรการแก้ CVE-2024-27980)
3. การใช้ `shell: true` เฉย ๆ ก็เสี่ยง เพราะโจทย์เป็นข้อความไทยยาว ๆ ที่อาจมี `"` `&` `|` `^`

→ ต้องเขียน `runner.ts` ให้จัดการเคสนี้เอง (ดูหัวข้อ 5)

---

## 4. สถาปัตยกรรม & โครงไฟล์

```
agent-orchestra/
├── package.json
├── tsconfig.json              # server build (NodeNext)
├── tsconfig.client.json       # browser build (DOM lib, ES2022)
├── .env.example
├── implementation_plan.md
├── src/
│   ├── types.ts               # AgentKey, AgentAnswer, RunResult, StreamBlock, HiveHandlers, SSE unions
│   ├── runner.ts              # resolveBin() · runCLI() · winCmdLine() · stripAnsi()      ← ชั้นคุย OS
│   ├── agents.ts              # buildCmd() · askMaestro/Presto/Cadenza/Tutti · RUNNERS · parseCodex()
│   ├── mock.ts                # mock runner เมื่อ CLI หาย/พัง
│   ├── health.ts              # probe CLI ทุกตัว → /api/health
│   ├── orchestrate.ts         # plan() · dispatch() · synthesize()                       ← โหมด 1
│   ├── hive.ts                # runClaudeHive() · pump() · onObj() · blockText()         ← โหมด 2
│   ├── rpg.ts                 # routeToWorker() · parsePick() · runQuest()               ← โหมด 3
│   ├── sse.ts                 # helper เปิด/ปิด SSE + heartbeat
│   └── server.ts              # Express + routes + static
├── public/
│   ├── index.html             # Pipeline
│   ├── hive.html              # Claude Hive
│   ├── rpg.html               # RPG Guild
│   ├── css/  theme.css · pipeline.css · hive.css · rpg.css
│   ├── ts/   app.ts · hive.ts · rpg.ts · iso.ts · sse.ts · dom.ts
│   └── js/   (build output — gitignored)
└── tests/
    ├── runner.test.ts         # winCmdLine quoting
    ├── parsers.test.ts        # parsePlan · parseCodex · blockText · parsePick
    └── fixtures/              # stdout ตัวอย่างของแต่ละ CLI
```

### Flow โหมด Pipeline

```
                      question (โจทย์)
                              │
            ┌─────────────────▼──────────────────┐
            │  ① plan(question)                  │   Maestro แตกโจทย์ → subtask[] 3 อัน
            └─────────────────┬──────────────────┘
                              │ tasks
            ┌─────────────────▼──────────────────┐
            │  ② dispatch(tasks)                 │   allSettled — ยิง 3 worker พร้อมกัน
            └────┬────────────┬────────────┬─────┘
                 │            │            │
            ┌────▼─────┐ ┌────▼─────┐ ┌────▼─────┐
            │  Presto  │ │ Cadenza  │ │  Tutti   │
            │  codex   │ │ opencode │ │   agy    │
            └────┬─────┘ └────┬─────┘ └────┬─────┘
                 │            │            │  findings
            ┌────▼────────────▼────────────▼─────┐
            │  ③ synthesize(findings)            │   Maestro รวม finding → คำตอบเดียว
            └─────────────────┬──────────────────┘
                              │ answer
                        คำตอบสุดท้าย
```

### Flow โหมด Claude Hive (stream)

```
claude -p … --output-format stream-json      spawn เป็น subprocess ของ Claude Code
        │  stdout: NDJSON
        ▼
   pump(chunk)          สะสม buf → ตัดทีละบรรทัด → JSON.parse
        ▼
   onObj(o)             route ตาม o.type
        ├──────────────┬──────────────────┐
        ▼              ▼                  ▼
  onAssistant       onUser ★         type = result
  tool_use Task   tool_result       → onDone (คำตอบ)
   → onSpawn       → onResult
        └──────────────┴──────────────────┘
                       ▼
        h.onSpawn / onResult / onDone
              → send(event) = res.write SSE
                       │  SSE · /api/hive
                       ▼
        browser: EventSource → handle()
        วาด hub + sub-agent node บนหน้าเว็บ
```

---

## 5. Layer 0 — `runner.ts` (ชั้นที่คุยกับ OS)

จุดที่ต้อง **เขียนต่างจากสไลด์มากที่สุด** ไฟล์นี้คือที่เดียวที่รู้จัก `child_process`

### 5.1 `resolveBin(cmd)`

```ts
export function resolveBin(cmd: string): string | null
```
- ไล่ทุก entry ใน `process.env.PATH`
- บน `win32` ต้องลองต่อนามสกุลตาม `process.env.PATHEXT` (`.COM;.EXE;.BAT;.CMD;.PS1`) ด้วย — ไม่ใช่แค่ชื่อเปล่า
- คืน **absolute path** หรือ `null` ถ้าไม่เจอ → เรียกใช้ต่อจะได้ `{ ok: false, error: 'not_installed', stdout: '' }` ตามที่สไลด์ออกแบบไว้
- cache ผลไว้ใน `Map` (PATH ไม่เปลี่ยนระหว่างรัน)

### 5.2 `winCmdLine(bin, args)` — helper ใหม่ที่สไลด์ไม่มี

```ts
export function winCmdLine(bin: string, args: string[]): string
```
- quote แต่ละ arg ด้วย `"` และ escape `"` ข้างในเป็น `\"` (กฎ CRT argv)
- escape metacharacter ของ `cmd.exe` ด้วย caret: `& | < > ^ ( ) %` และ `!`
- **ต้องมี unit test** ครอบเคส: ข้อความไทยยาว, มี `"` ซ้อน, มี `&`, มี newline

### 5.3 `runCLI(cmd, args)`

```ts
export function runCLI(cmd: string, args: string[]): Promise<RunResult>
```

คงพฤติกรรมจากสไลด์ + เพิ่ม 3 อย่าง:

| จากสไลด์ (คงไว้) | เหตุผลตามคอมเมนต์ในภาพ |
|---|---|
| `stdio: ['ignore', 'pipe', 'pipe']` | ปิด input = ไม่มี UI โต้ตอบ = headless แท้ ๆ |
| เก็บ chunk เป็น `Buffer[]` แล้ว `Buffer.concat(out).toString('utf8')` **ทีเดียวตอนจบ** | กันภาษาไทยขาดกลาง (multi-byte ถูกตัดคร่อม chunk) |
| `setTimeout(() => child.kill('SIGKILL'), 180_000)` | กันค้างเกิน 3 นาที |

**เพิ่ม:**

1. **Windows branch** — ถ้า `process.platform === 'win32'` และ bin ลงท้าย `.cmd`/`.bat`:
   ```ts
   spawn(process.env.ComSpec ?? 'cmd.exe',
         ['/d', '/s', '/c', winCmdLine(bin, args)],
         { stdio: ['ignore','pipe','pipe'], windowsVerbatimArguments: true, windowsHide: true })
   ```
   POSIX ใช้ `spawn(bin, args, …)` เดิม
2. **`clearTimeout` ใน `close`** — โค้ดในสไลด์ตั้ง `setTimeout` แล้วไม่เคย clear ทำให้ event loop ค้าง ไม่ยอมจบ process หลังงานเสร็จ
3. **เก็บ stderr ด้วย** — จำเป็นสำหรับตรวจ segfault ของ opencode และ error ตอน CLI ยังไม่ login

```ts
export interface RunResult {
  ok: boolean;
  stdout: string;
  stderr?: string;
  code?: number | null;
  error?: 'not_installed' | 'timeout' | 'crashed';
  ms?: number;          // ใช้ทำตัวจับเวลาในโหมด RPG
}
```

4. **`kill()` handle** — คืน handle ให้ผู้เรียกยกเลิกได้ (ปุ่ม "ยกเลิก" ในโหมด RPG + ตอน SSE ปิด)

### 5.4 `stripAnsi(s)`
regex ตัด ANSI escape sequence — Cadenza/Tutti พ่น text ที่มีสีปนมา

---

## 6. Layer 1 — `agents.ts` (แกะ output ที่ฟอร์แมตไม่เหมือนกัน)

**หัวใจ:** CLI แต่ละเจ้าคืน output คนละแบบ — ชั้นนี้ปั้นให้เป็น `AgentAnswer` เหมือนกันหมด

```ts
export interface AgentAnswer {
  ok: boolean;
  text: string;
  cost?: number;        // เฉพาะ maestro — จาก total_cost_usd
  ms?: number;
  mock?: boolean;       // ★ ธงบอกว่าเป็นผลจำลอง
  error?: string;
}
```

### 6.1 `buildCmd(key, prompt)` — argv จริงของแต่ละเจ้า

> ที่เดียวที่คุมทั้ง "รันจริง" และ "โชว์คำสั่งบนจอ" — UI ต้องดึงจากฟังก์ชันนี้ ไม่ hardcode ข้อความ

```ts
function buildCmd(key: AgentKey, prompt: string) {
  switch (key) {
    case 'maestro': return { cmd: 'claude',   args: ['-p', prompt, '--output-format', 'json'] };
    case 'presto':  return { cmd: 'codex',    args: ['exec', '--json', '--skip-git-repo-check', prompt] };
    case 'cadenza':   return { cmd: 'opencode', args: ['run', prompt] };
    case 'tutti':  return { cmd: 'agy',      args: ['--print', prompt] };
  }
}
```

### 6.2 ตัวแกะผลแต่ละแบบ

| ฟังก์ชัน | ฟอร์แมต stdout | วิธีแกะ |
|---|---|---|
| `askMaestro` | **JSON ก้อนเดียว** | `JSON.parse(stdout.trim())` → `.result` (text) + `.total_cost_usd` (cost) |
| `askPresto` | **JSONL** (event ทีละบรรทัด) | `parseCodex()` — เก็บ `agent_message` ก้อน**สุดท้าย** ⚠️ ดูกับดักด้านล่าง |
| `askCadenza` | text ล้วน | `stripAnsi(stdout).trim()` |
| `askTutti` | text ล้วน | `stripAnsi(stdout).trim()` — โครงเดียวกับ Cadenza ต่างแค่ argv |

ทุกตัวต้อง **ทนต่อ output พัง**: `JSON.parse` ห่อ try/catch, ถ้าแกะไม่ได้คืน `{ ok:false, error:'unparseable', text: stdout.slice(0, 500) }` ไม่ใช่ throw

> ⚠️ **กับดัก `parseCodex` — ยืนยันจาก output จริงตอนทำ P1**
> `agent_message` **ไม่ได้อยู่ที่ `type` ของ event** แต่ซ้อนอยู่ใน `item` ของ event ชนิด `item.completed`
> ```jsonc
> {"type":"thread.started","thread_id":"019fac84-…"}
> {"type":"turn.started"}
> {"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"pong"}}
> {"type":"turn.completed","usage":{"input_tokens":16700,…}}
> ```
> ถ้าไล่หา `ev.type === 'agent_message'` ตรง ๆ จะไม่เจออะไรเลย ต้องเช็ค `ev.item?.type`
> เก็บตัวอย่างจริงไว้ที่ `tests/fixtures/cli/` แล้ว (สร้างใหม่ด้วย `npm run capture`)
>
> อีกเรื่อง: `codex exec` จะ**ค้างรอ stdin** ถ้า stdin ถูก pipe เข้ามา — `runCLI` ตั้ง `stdio[0]='ignore'` อยู่แล้วจึงรอด แต่ถ้าไปเรียกจาก shell ตรง ๆ จะค้าง

### 6.3 ตาราง RUNNERS

```ts
export const RUNNERS: Record<AgentKey, (task: string) => Promise<AgentAnswer>> = {
  maestro: askMaestro, presto: askPresto, cadenza: askCadenza, tutti: askTutti,
};
```
ทั้ง 3 โหมดใช้ตารางนี้ร่วมกัน — Pipeline วน `WORKERS.map`, RPG เรียก `RUNNERS[pick.agent]`

---

## 7. Mock fallback + Health check

บนเครื่องนี้ Cadenza พังและ Tutti ไม่มี — ถ้าไม่มีชั้นนี้ demo จะเห็น agent ทำงานจริงแค่ 2 ตัว

### 7.1 `health.ts`

```ts
type CliStatus = 'ok' | 'missing' | 'broken' | 'unauthenticated';
```

probe ตอน boot + expose ที่ `GET /api/health`:

```json
{ "maestro": "ok", "presto": "ok", "cadenza": "broken", "tutti": "missing" }
```

- **`missing`** — `resolveBin()` คืน `null`
- **`broken`** — ⚠️ ต้องตรวจลึกกว่าแค่หาไบนารี เพราะมีเคสที่ไฟล์**อยู่ครบแต่รันไม่ได้** (เจอกับ opencode ตอนทำ P0–P4: Bun segfault ทุกครั้ง) → รัน probe จริง (`--version` timeout 10s) แล้วดู exit code + จับ pattern `panic(main thread)` / `Segmentation fault` ใน stderr
- **`unauthenticated`** — probe timeout หรือ stderr มีคำว่า `login` / `auth`
- cache ผล 60 วินาที (probe ทุก request ช้าเกิน)

### 7.2 `mock.ts`

- คืนคำตอบสังเคราะห์ตามธีมของ agent (Cadenza = เจาะลึกเป็น bullet, Tutti = ภาพกว้าง)
- **ดีเลย์สุ่ม 2–6 วินาที** เพื่อให้เห็นแอนิเมชันขนานสมจริง (การ์ดเปลี่ยนสถานะไม่พร้อมกัน)
- ทุกผลติดธง `mock: true` ที่ไหลไปถึง SSE event และถึง UI

### 7.3 กติกาความซื่อสัตย์ (บังคับ)

- การ์ด agent ที่ใช้ mock ขึ้น **badge `MOCK` สีส้ม** + tooltip บอกเหตุผลจริงที่ probe เจอ (เช่น `agy: ไม่พบคำสั่งนี้บน PATH` หรือ `opencode: panic(main thread): Segmentation fault`)
- แถบ "คำตอบสุดท้าย" ต้องระบุว่ามีกี่ finding ที่มาจาก mock
- `.env`: `ALLOW_MOCK=true|false` — ตั้ง `false` แล้วตัวที่ใช้ไม่ได้จะขึ้นสถานะ error ตรง ๆ (`not_installed`) ตามที่สไลด์ออกแบบไว้เดิม

---

## 8. โหมด 1 — Pipeline

**Route:** `GET /` (`public/index.html`) · **SSE:** `GET /api/run?q=<question>`

### 8.1 `orchestrate.ts`

```ts
// STEP 1 — Maestro วางแผน: แตกโจทย์เป็น 3 subtask (ขอผลเป็น JSON array)
async function plan(question: string): Promise<string[]> {
  const prompt = `แตกโจทย์เป็น subtask research แบบ parallel 3 อัน ตอบเป็น JSON array `
               + `ของ string 3 อันเท่านั้น. โจทย์: ${question}`;
  const res = await askMaestro(prompt);
  return parsePlan(res.text, question);
}

// STEP 2+3 — ยิง worker ทั้ง 3 "พร้อมกัน" (fan-out parallel)
async function dispatch(tasks: string[]): Promise<AgentAnswer[]> {
  const jobs = WORKERS.map((w, i) => RUNNERS[w](tasks[i]));
  return Promise.all(jobs);        // ← ดูข้อ 8.2 ต้องแก้เป็น allSettled
}

// STEP 4 — Maestro รวม finding ทั้งหมดเป็นคำตอบเดียว (fan-in synthesis)
async function synthesize(findings: string[], question: string): Promise<string> {
  const prompt = `รวม finding 3 ก้อนนี้เป็นคำตอบเดียว ตอบโจทย์ '${question}':\n`
               + findings.join('\n\n');
  return (await askMaestro(prompt)).text;
}
```

**`parsePlan(text, question)`** — ต้องทนของจริง:
- Claude มักห่อด้วย markdown fence ` ```json ` → strip fence ก่อน
- ถ้ายัง parse ไม่ได้ ใช้ regex ดึงช่วง `[ … ]` ก้อนแรก
- ถ้ายังไม่ได้อีก → **fallback** เป็น 3 subtask ตั้งต้นที่ประกอบจาก `question` (นี่คือเหตุผลที่ signature ในสไลด์รับ `question` เข้ามาด้วย) เช่น *"<question> — มุมมองด้านเทคนิค"*, *"— ด้าน ecosystem"*, *"— ด้าน production"*
- บังคับความยาว array = 3 (ตัดทิ้ง/เติมด้วย fallback)

### 8.2 ต้องแก้จากสไลด์

| ปัญหา | วิธีแก้ |
|---|---|
| `Promise.all` — worker ตัวเดียวพัง ทำให้ทั้ง pipeline reject | ใช้ `Promise.allSettled` แล้วแปลงตัวที่ reject เป็น `AgentAnswer` ที่ `ok:false` |
| `Promise.all` รอครบทุกตัวถึงจะรู้ผล แต่ในภาพการ์ดเปลี่ยนสถานะ**ไม่พร้อมกัน** | ผูก `.then()` ต่อ job แต่ละตัว → ยิง SSE `worker_result` **ทันทีที่ตัวนั้นเสร็จ** ไม่ต้องรอเพื่อน |

### 8.3 SSE events

| event | payload | ใช้ทำอะไรบน UI |
|---|---|---|
| `phase` | `{ phase: 'plan'\|'assign'\|'work'\|'synthesize'\|'done' }` | เลื่อน stepper |
| `maestro_plan` | `{ text, tasks: string[] }` | เติม body การ์ด Maestro → *"แตกโจทย์เป็น 3 subtask แล้ว"* |
| `task_assigned` | `{ agent, task }` | เติม subtask ลงการ์ด worker |
| `worker_start` | `{ agent, cmdline }` | badge → `กำลังทำงาน` + โชว์คำสั่งจริง |
| `worker_result` | `{ agent, text, ms, mock, ok }` | badge → `เสร็จ` / `ผิดพลาด` |
| `chat` | `{ from, to, text, tag }` | เติมฟีด "สายสื่อสารระหว่าง agent" |
| `result` | `{ text }` | เปิดการ์ด "คำตอบสุดท้าย" |
| `cost` | `{ total }` | badge `Maestro รวม $1.2812` |
| `error` / `done` | | |

### 8.4 UI ที่ต้องได้

**Header** — โลโก้ + `AGENT ORCHESTRA` + subtitle *"ห้องบัญชาการ multi-agent — Maestro รับโจทย์แล้วสั่ง Presto · Cadenza · Tutti ทำงานขนานกัน แล้วสังเคราะห์กลับ (เรียก Agent CLI จริง)"* + ปุ่ม `🧠 Claude Hive →` (ฟ้า) `⚔️ โหมด RPG →` (ทอง) + จุดสถานะ `● ภารกิจ…`

**แถบโจทย์** — `❯` + input + ปุ่ม `▶ เริ่มภารกิจ` (gradient ฟ้า) + preset chips 4 อัน:
- เปรียบเทียบ REST vs GraphQL vs gRPC สำหรับงาน backend ปี 2026
- ควรเลือก PostgreSQL หรือ MongoDB สำหรับแอปใหม่ เพราะอะไร
- แนวทางทำ authentication ที่ปลอดภัยใน web app ยุคนี้
- microservices กับ monolith เลือกยังไงให้เหมาะกับทีมเล็ก

**Stepper** — `1 · วางแผน → 2 · มอบหมาย → 3 · ทำงานขนาน → 4 · สังเคราะห์ → ✓ เสร็จ` (ขั้นที่ active สว่างขึ้น ที่เหลือจาง)

**ซ้าย — `ทีมปฏิบัติการ · PIPELINE`**
- การ์ด **Maestro** เต็มความกว้าง: avatar 🎼 · ชื่อสีม่วง · `CLAUDE CODE · ORCHESTRATOR` · badge สถานะมุมขวา (`● รอ` → `● เสร็จ`) · แถบคำสั่ง monospace `claude -p "<prompt>" --output-format json` · body เริ่มที่ *"— รอรับโจทย์ —"* (italic จาง)
- **เส้นโยง** จากก้น Maestro ลงไปหัวการ์ด worker ทั้ง 3 (border 1px)
- การ์ด worker 3 ใบเรียงแนวนอน — Presto ⚡ (`CODEX · WORKER`, `codex exec --json --skip-g…`), Cadenza 🎹 (`OPENCODE · WORKER`, `opencode run "<task>"`), Tutti 🎻 (`ANTIGRAVITY · WORKER`, `agy --print "<task>"`) แต่ละใบมี accent bar ซ้ายตามสีประจำตัว · body เริ่มที่ *"— ยังไม่ได้รับ subtask —"*

**ขวา — `✎ สายสื่อสารระหว่าง agent`** + badge `● LIVE` (จุดกะพริบเขียว) · ว่างเริ่มต้น: *"ยังไม่มีสัญญาณ — กด "เริ่มภารกิจ" เพื่อให้ agent เริ่มคุยกัน"* · เมื่อมี event เป็นบับเบิลข้อความ: ชื่อผู้พูด + `→ ทีมทั้งหมด` + tag มุมขวา (`สังเคราะห์`) + เนื้อความ (รองรับ bullet list)

**ล่างสุด** — การ์ด **"คำตอบสุดท้าย"** พร้อม subtitle *"Maestro สังเคราะห์จากผลของ worker ทั้งหมด"* + cost badge มุมขวา `Maestro รวม $1.2812` · เนื้อหาเรนเดอร์ markdown แบบ bullet มีหัวข้อตัวหนา

---

## 9. โหมด 2 — Claude Hive

**Route:** `GET /hive.html` · **SSE:** `GET /api/hive?q=<question>`

โหมดนี้ต่างจาก Pipeline ตรงที่ **ไม่ได้ spawn CLI หลายเจ้า** — spawn `claude` ตัวเดียว แล้วให้มันไป spawn sub-agent ของตัวเองผ่าน Task tool เราแค่ "แอบดู" stream

### 9.1 คำสั่งจริงที่รัน

```bash
claude -p "คุณคือหัวหน้าทีมวิจัย และมีสิทธิ์เรียก Task tool เพื่อ spawn sub-agent ของตัวเองได้.
แตกโจทย์นี้ออกเป็น 3 มุมมองย่อย แล้วใช้ Task tool กระจายให้ sub-agent (subagent_type: researcher)
ทำ parallel 3 ตัว. โจทย์: <question>" \
  --output-format stream-json --verbose \
  --allowedTools Task,Agent,WebSearch,WebFetch,Read,Grep,Glob
```

`--allowedTools` คือหัวใจ — ถ้าไม่ให้สิทธิ์ `Task,Agent` Claude จะตอบเองไม่ยอมแตก sub-agent

### 9.2 `hive.ts`

```ts
export interface HiveHandlers {
  onText?:   (text: string) => void;                                    // Claude พิมพ์ข้อความปกติ
  onSpawn?:  (id: string, subagentType: string, task: string) => void;  // แตก sub-agent ใหม่
  onResult?: (id: string, result: string, isError: boolean) => void;    // sub-agent เสร็จ + ผลลัพธ์
  onDone?:   (result: string, cost: number, isError: boolean) => void;  // จบ session (คำตอบสุดท้าย)
  onError?:  (msg: string) => void;                                     // spawn/timeout/claude พัง
}

export function runClaudeHive(prompt: string, h: HiveHandlers) { … }
```

**กลไก 3 ชั้น:**

1. **`pump(chunk)`** — stdout เป็น NDJSON: สะสมลง `buf` → ตัดทีละบรรทัดที่ `\n` → `JSON.parse` → ส่งเข้า `onObj`; บรรทัดที่ parse ไม่ผ่านให้**ข้ามเงียบ ๆ** (CLI แทรก log ที่ไม่ใช่ JSON ได้) — ผูกด้วย `child.stdout.setEncoding('utf8')` + `child.stdout.on('data', pump)`

2. **`onObj(o)`** — route ตาม `o.type`:

| `o.type` | ทำอะไร |
|---|---|
| `assistant` | วน `message.content`: block `type:'text'` → `h.onText()` · block `type:'tool_use'` ที่ `name === 'Task' \|\| 'Agent'` → เก็บ `b.id` ลง `Set seen` แล้ว `h.onSpawn(b.id, b.input.subagent_type ?? 'sub-agent', b.input.description ?? b.input.prompt ?? '')` ⚠️ **claude 2.1.220 ใช้ชื่อ tool ว่า `Agent` ไม่ใช่ `Task`** (ภาพเดโมเป็นรุ่นเก่ากว่า) ต้องรับทั้งสองชื่อ |
| `user` | หา block `tool_result` ที่ `tool_use_id ∈ seen` → `h.onResult(id, blockText(content), is_error)` |
| `result` | `h.onDone(o.result ?? '', o.total_cost_usd ?? 0, o.is_error)` — event ปิดท้าย session ยิงออกมา**ครั้งเดียว** ไม่ว่าสำเร็จหรือพัง |
| อื่น ๆ (`system` init/hook) | ข้าม |

3. **`blockText(content)`** — content ของ `tool_result` เป็นได้ทั้ง `string` และ `array of block` → ปั้นให้เป็น text เดียว:
   ```ts
   if (typeof content === 'string') return content.trim();
   if (Array.isArray(content)) return content.map(c => c?.text ?? '').join('\n').trim();
   return (content as { text?: string })?.text ?? '';
   ```

### 9.3 ฝั่ง server ผูก handler → SSE

```ts
let spawnCount = 0;
let delegated  = false;

await runClaudeHive(prompt, {
  // ก่อน delegate = "แผน", หลัง delegate = "สังเคราะห์"
  onText: (text) => send({ type:'main_text', kind: delegated ? 'synthesis' : 'plan', text }),

  onSpawn: (id, subType, task) => {
    if (!delegated) { delegated = true; send({ type:'phase', phase:'delegate' }); }
    send({ type:'spawn', id, subagent_type: subType, task, index: spawnCount++ });
    send({ type:'phase', phase:'work' });
  },

  onResult: (id, result, isError) => send({ type:'subagent_result', id, result, error: isError }),

  onDone: (result, cost, isError) => {
    send({ type:'phase', phase:'synthesize' });
    if (spawnCount === 0)      // ★ Claude ตอบเองไม่ได้ spawn (Task tool อาจถูกปิดสิทธิ์)
      send({ type:'main_text', kind:'note',
             text:'Claude ตอบเองโดยไม่ spawn sub-agent (ดูสิทธิ์ --allowedTools)' });
    send({ type:'result', text: (isError && !result) ? 'ทำงานไม่สำเร็จ — ดู log ฝั่ง server' : result });
    send({ type:'cost', total: cost });
  },

  onError: (msg) => send({ type:'main_text', kind:'error', text:'claude error: ' + msg }),
});
send({ type:'done' });
```

### 9.4 ⚠️ ต้องกรอง internal metadata ก่อนแสดง

ในภาพเดโม ผล `tool_result` ของ Task tool หลุดขึ้นจอทั้งดุ้น — เป็นข้อความ internal ที่ระบุชัดว่าห้ามอ้างอิง และมีทั้ง `agentId` กับ path `output_file` ดิบ

**กติกา:** ก่อน `send()` ต้องผ่าน `sanitizeToolResult()`:
- ถ้าขึ้นต้นด้วย `Async agent launched successfully` → แทนด้วย `กำลังทำงาน…` (ยังไม่ใช่ผลจริง)
- strip `agentId: <hex>` และ path ที่ขึ้นต้นด้วย `/private/tmp/` หรือ `C:\Users\…\tasks\`
- ตัดความยาวที่ 2,000 ตัวอักษร + ปุ่ม "ดูเพิ่ม"

### 9.5 ฝั่ง client `public/ts/hive.ts`

```ts
const es = new EventSource('/api/hive?q=' + encodeURIComponent(question));
es.onmessage = (e) => handle(JSON.parse(e.data));

function handle(ev: HEvent) {
  switch (ev.type) {
    case 'spawn':            // Claude แตก sub-agent 1 ตัว → เพิ่ม node บนวงโคจร + log
      spawnNode(ev.id, ev.subagent_type, ev.task, ev.index);
      addFeed(`spawn → ${ev.subagent_type}`, ev.task, 'Task');
      break;
    case 'subagent_result':  // sub-agent ตัวนั้นตอบกลับ → เติมผล + เปลี่ยน badge เป็น "เสร็จ"
      setNodeStatus(ev.id, ev.error ? 'error' : 'done');
      setNodeResult(ev.id, ev.result);
      break;
    case 'result': revealSynthesis(ev.text); break;
    case 'cost':   showCost(ev.total);       break;
  }
}
```

`spawnNode(id, type, task, index)` — วาง node เป็นวงกลมรอบ hub: `angle = -90° + index * (360/expected)` (expected เริ่มที่ 3 ขยายเองถ้า spawn เกิน) แล้วลากเส้น SVG กลับ hub

### 9.6 UI

- **Stepper:** `1 · วางแผน → 2 · กระจาย sub-agent → 3 · ทำงานขนาน → 4 · สังเคราะห์`
- **ซ้าย — `○ HIVE · MAESTRO + SUB-AGENTS`:** hub กลางเป็นวงกลมเรืองแสงม่วง 🎼 `Maestro` / `CLAUDE CODE · ORCHESTRATOR` · sub-agent node กระจายรอบ เป็นการ์ดขอบฟ้าเรืองแสง: `🔍 researcher` + badge `เสร็จ` + หัวข้อ task + เส้นคั่น + ผลลัพธ์ย่อ · เส้นเชื่อมสีเขียวจาง node → hub
- **ขวา — `✎ ACTIVITY FEED` / `สายกิจกรรมของ hive`** + badge `● LIVE` (แดง) · ว่างเริ่มต้น: *"ยังไม่มีกิจกรรม — พิมพ์โจทย์แล้วกด "เริ่ม" ให้ Maestro กระจาย sub-agent"* · แต่ละ entry มีแถบสีซ้าย + ชื่อผู้ส่ง + tag มุมขวา (`start` `plan` `Task` `result` `synthesis`)
- **preset chips 4 อัน:** เปรียบเทียบ React 19 กับ Vue 3.5 สำหรับโปรเจกต์ใหม่ปี 2026 · สรุปแนวทาง caching ที่ดีที่สุดสำหรับ REST API · ข้อดีข้อเสียของ microservices เทียบ monolith สำหรับทีมเล็ก · วิธีออกแบบ rate limiting ที่ยืดหยุ่นและกัน abuse

---

## 10. โหมด 3 — RPG Guild

**Route:** `GET /rpg.html` · **SSE:** `GET /api/quest?q=<question>`

### 10.1 Flow — routing ไม่ใช่ fan-out

```
                       question (เควส)
                              │
            ┌─────────────────▼──────────────────┐
            │  ① routeToWorker(question)         │   Maestro เลือกผู้กล้า 1 คน (ตอบ JSON)
            └────┬────────────┬────────────┬─────┘
     เลือก 1 คน   │            │            │  (parsePick)
            ┌────▼─────┐ ┌────▼─────┐ ┌────▼─────┐
            │  Presto  │ │ Cadenza  │ │ Tutti ✓  │   ← ถูกเลือก
            │  bench   │ │  bench   │ │  active  │
            └──────────┘ └──────────┘ └────┬─────┘
                                           │
            ┌──────────────────────────────▼─────┐
            │  ② RUNNERS[pick.agent](question)   │   เฉพาะผู้กล้าที่เลือก run CLI จริง
            └─────────────────┬──────────────────┘
                              │ report
            ┌─────────────────▼──────────────────┐
            │  ③ askMaestro(สรุป report)          │   หัวหน้ากิลด์สรุปเป็น verdict
            └─────────────────┬──────────────────┘
                              │ verdict
                       คำตอบ (verdict)
```

```ts
async function routeToWorker(question: string): Promise<Pick> {
  const prompt = `คุณคือหัวหน้ากิลด์ เลือกผู้กล้า 1 คนที่เหมาะกับเควสนี้ที่สุด ` +
    `ตอบเป็น JSON เท่านั้น {"agent":"presto"|"cadenza"|"tutti","reason":"เหตุผลสั้น ๆ"}. ` +
    `presto=SCOUT ค้นเร็วว่องไว, cadenza=MAGE เจาะลึกเหตุผลแน่น, tutti=SAGE รอบด้านมองภาพกว้าง. ` +
    `เควส: ${question}`;
  return parsePick((await askMaestro(prompt)).text);
}
```
`parsePick()` ใช้กติกาเดียวกับ `parsePlan()` (strip fence → regex `{…}` → fallback) — fallback default = `cadenza` พร้อม reason ว่าเลือกอัตโนมัติ

### 10.2 Cost accounting

Maestro ถูกเรียก **2 ครั้ง** (ประเมิน + สรุป) ต้องสะสม `total_cost_usd` แยกกัน เพื่อแสดงตามในภาพ:
```
ประเมิน $0.0864 · สรุป $0.1039 · รวม $0.1902
```

### 10.3 SSE events

`phase` · `evaluate` (Maestro กำลังอ่านเควส) · `pick` `{agent, reason}` · `hero_move` `{agent, to:'desk'}` · `hero_working` `{agent}` · `hero_tick` `{ms}` (ตัวจับเวลา) · `hero_result` `{agent, text, ms}` · `log` `{who, text}` · `verdict` `{text}` · `cost` `{evaluate, summarize, total}` · `done`

### 10.4 UI

**`▤ กระดานเควส · QUEST BOARD`** — โทนกระดาษ/ทอง ตัดกับพื้นหลังเข้ม: input ขอบทอง + ปุ่ม `▶ รับเควส` + ปุ่ม `■ ยกเลิก` (แดง) · preset chips 4 อัน (เปรียบเทียบ REST vs GraphQL vs gRPC… / ออกแบบ authentication ที่ปลอดภัยสำหรับ web app ยุคนี้ / เลือก PostgreSQL หรือ MongoDB สำหรับแอปใหม่ เพราะอะไร / สรุปวิธีทำ caching ให้ API เร็วขึ้นแบบเข้าใจง่าย)

> ปุ่ม "ยกเลิก" ต้อง **abort ได้จริง** — `DELETE /api/quest/:id` → kill child process + ปิด SSE ไม่ใช่แค่ซ่อน UI

**Stepper 5 ขั้น:** `1 · ประเมิน → 2 · เลือกผู้กล้า → 3 · ผจญภัย → 4 · รายงาน → 5 · บทสรุป` (ขั้น active พื้นทอง)

**`⚑ สำนักงานกิลด์ · GUILD OFFICE`** — ฉาก **isometric** พร้อม caption มุมขวา: *"ตัวละครเดินไปมาในออฟฟิศ — พอได้รับมอบหมาย ผู้กล้าจะเดินไปนั่งทำงานที่โต๊ะตัวเอง (ขึ้นสถานะ "กำลังทำงาน") แล้วเดินมารายงานผลให้หัวหน้า"*

`public/ts/iso.ts` — Canvas 2D:
- projection `screenX = (x - y) * TILE_W/2`, `screenY = (x + y) * TILE_H/2`
- พื้นตาราง ~8×8 tile สลับเฉดจาง + กำแพงสองด้าน + หน้าต่างเรืองแสง 3 บาน
- props: โต๊ะ (กล่อง isometric สีตาม agent) + ต้นไม้กระถาง
- ตัวละคร = แคปซูลสี + เงา + ป้ายชื่อลอยเหนือหัว (Maestro ม่วง · Presto ฟ้า · Cadenza ฟ้าเขียว · Tutti ทอง)
- state machine ต่อตัว: `idle` (เดินสุ่มช้า ๆ) → `walking` (lerp ไปโต๊ะตัวเอง) → `working` (นั่ง + speech bubble `◉ กำลังทำงาน...` + วงแหวนหมุนใต้เท้า) → `reporting` (เดินไปหา Maestro) → `idle`
- `requestAnimationFrame` loop + จัด z-order ตาม `x + y`

**การ์ด Maestro** — `GUILD MASTER · หัวหน้ากิลด์` ขอบทองเรืองแสง + `วางแผน · ประเมิน · สรุป · Claude Code` + stat **pip bar** (INT / WIS / CMD เป็นบล็อกสี่เหลี่ยม 5 ช่อง เติมตามค่า) + แถบคำสั่ง monospace

**`▸ ปาร์ตี้นักผจญภัย · THE PARTY`** — 3 การ์ดเรียงกัน แต่ละใบ: avatar · ชื่อ · `SCOUT · นักสำรวจ` · badge `พร้อม` · คำโปรย · stat pip 3 แถว · แถบคำสั่ง

**ตัวที่ถูกเลือก** — ริบบิ้นทแยง **`CHOSEN!`** มุมขวาบน + ขอบเรืองแสง + การ์ดสว่างขึ้น (อีก 2 ใบหรี่ลง) + กล่องเหตุผลจาก `pick.reason` (พื้นเข้ม ขอบซ้ายสี) + ผลลัพธ์เป็น bullet มี ◆ นำหน้า + **ตัวจับเวลาเดินจริง** มุมล่าง (`◔ 14.9s`)

**`✎ บันทึกการผจญภัย`** + `● LIVE` — log สไตล์บทสนทนา แถบสีซ้ายตามผู้พูด เช่น
- *Maestro — หัวหน้ากิลด์ Maestro เพ่งมองเควส แล้วประเมินว่าใครในปาร์ตี้ดีเหมาะที่สุด…*
- *Maestro — เลือก 🎹 Cadenza ให้ออกเดินทาง! — งานออกแบบ authentication ที่ปลอดภัยต้องเจาะลึกเรื่องภัยคุกคามและ trade-off ซึ่งเป็นจุดแข็งของนักวิเคราะห์*
- *Cadenza — 🎹 Cadenza กลับไปที่โต๊ะ เริ่มลงมือทำ "ผนึกยันต์พิทักษ์ประตูเมือง"…*
- *Cadenza — 🎹 Cadenza เดินมารายงานผลให้หัวหน้ากิลด์!*

**การ์ด `คำวินิจฉัยของหัวหน้ากิลด์`** — ขอบทอง + subtitle *"Maestro สรุปจากรายงานของ 🎹 Cadenza"* + cost 3 บรรทัดมุมขวา + เนื้อหา bullet มี ✗ นำหน้าหัวข้อตัวหนา + ปิดท้ายด้วย *"สรุปหนึ่งประโยค: …"*

**Footer** — `routing pattern · หัวหน้ากิลด์ Maestro=Claude Code · ผู้กล้า: Presto=Codex · Cadenza=OpenCode · Tutti=Antigravity`

---

## 11. ชั้น SSE ที่ใช้ร่วมกัน

### 11.1 `src/sse.ts`

```ts
export function sse(req: Request, res: Response) {
  res.writeHead(200, {
    'Content-Type':      'text/event-stream; charset=utf-8',
    'Cache-Control':     'no-cache, no-transform',
    'Connection':        'keep-alive',
    'X-Accel-Buffering': 'no',        // กัน nginx/proxy buffer ทั้งก้อน
  });
  const hb = setInterval(() => res.write(': ping\n\n'), 15_000);   // heartbeat
  const send = (o: unknown) => res.write(`data: ${JSON.stringify(o)}\n\n`);
  req.on('close', () => { clearInterval(hb); /* kill children ของ session นี้ */ });
  return { send, close: () => { clearInterval(hb); res.end(); } };
}
```

- ผูก `req.on('close')` → **kill child process ทุกตัวของ session นั้น** ไม่งั้นผู้ใช้ปิดแท็บแล้ว CLI ยังรันกินเครื่องต่อจนครบ 180 วินาที
- session registry: `Map<sessionId, ChildProcess[]>`

### 11.2 ฝั่ง client `public/ts/sse.ts`

- ห่อ `EventSource` + **auto-close เมื่อได้ event `done`** — `EventSource` reconnect เองอัตโนมัติเมื่อ server ปิด connection ถ้าไม่ `es.close()` มันจะยิงงานใหม่ซ้ำไม่รู้จบ
- จัดการ `onerror` → แสดงสถานะ "หลุดการเชื่อมต่อ" แล้วปิด ไม่ปล่อยให้ retry เงียบ ๆ

---

## 12. Theme / CSS

จัดทุกค่าเป็น CSS custom properties ใน `theme.css` ชุดเดียว แล้วให้ `pipeline.css` / `hive.css` / `rpg.css` ใช้ต่อ

```css
:root {
  --bg-0:#0a0a14; --bg-1:#0f0f1c; --bg-2:#12121f;   /* navy เกือบดำ */
  --card:rgba(255,255,255,.03); --border:rgba(255,255,255,.08);
  --text:#e8e8f0; --muted:#8b8ba7; --dim:#5a5a72;

  --maestro:#a78bfa;   /* ม่วง   */
  --presto:#38bdf8;    /* ฟ้า    */
  --cadenza:#2dd4bf;     /* ฟ้าเขียว */
  --tutti:#fbbf24;    /* ทอง    */

  --ok:#34d399; --err:#f87171; --live:#ef4444; --mock:#fb923c;
  --font: 'IBM Plex Sans Thai', system-ui, sans-serif;
  --mono: 'JetBrains Mono', 'Cascadia Code', monospace;
}
```

- **การ์ด** — glassmorphism: `background: var(--card)` + `border: 1px solid var(--border)` + `backdrop-filter: blur(12px)` + `border-radius: 14px` + accent bar ซ้าย 3px สีประจำ agent
- **แถบคำสั่ง** — พื้น `#0a0a12` + `font-family: var(--mono)` + `font-size: 12px` + สีจาง (ให้อ่านออกแต่ไม่แย่งความสนใจ)
- **badge LIVE** — จุดกลม 6px + `@keyframes pulse` (opacity 1 → .3)
- **stepper** — ขั้น active: พื้นจาง + ขอบสี + ตัวอักษรสว่าง; ขั้นที่ยังไม่ถึง: `opacity .35`
- **RPG** — overlay พาเลตต์ทอง/กระดาษ (`--paper:#e8dcc0`, `--gold:#c9a227`) ทับธีมเดิม + ฟอนต์หัวข้อ letter-spacing กว้าง
- **ฟอนต์ไทย** — โหลด IBM Plex Sans Thai ผ่าน `@font-face` แบบ self-host (ตัดพึ่ง CDN) เพราะ UI เกือบทั้งหมดเป็นภาษาไทย
- **responsive** — ต่ำกว่า 1100px ให้คอลัมน์ซ้าย/ขวาเรียงลงล่าง; การ์ด worker 3 ใบ → grid 1 คอลัมน์

---

## 13. แผนงานเป็นเฟส

| เฟส | งาน | เกณฑ์ผ่าน (exit criteria) |
|---|---|---|
| ~~**P0** Foundation~~ ✅ | scaffold, `package.json`, tsconfig 2 ตัว, `types.ts`, `runner.ts` + Windows spawn branch + `winCmdLine()` + unit test | **ผ่านแล้ว** — 43 เทสต์เขียว, `npm run smoke:p0` ได้ `result: "พร้อม"` + `total_cost_usd` กลับมาครบ ภาษาไทยไม่เพี้ยน |
| ~~**P1** Agent layer~~ ✅ | `parsers.ts`, `agents.ts`, `mock.ts`, `health.ts`, `dispatch.ts` | **ผ่านแล้ว** — 105 เทสต์เขียว, `npm run smoke:p1` รายงานสถานะครบ 4 ตัวถูกต้อง (ตอนนั้น `cadenza=broken` เพราะ opencode ยัง segfault · ปัจจุบันเป็น `ok`) และตัวที่ใช้ไม่ได้ตกไป mock พร้อมธง `mock:true` |
| ~~**P2** Pipeline~~ ✅ | `orchestrate.ts`, `sse.ts`, `app.ts`, `server.ts`, `/api/run`, หน้า Pipeline + CSS + client TS | **ผ่านแล้ว** — 146 เทสต์เขียว, รันจริงในเบราว์เซอร์: Cadenza เสร็จ 4.7s · Tutti 6.0s · Presto 169.6s (ทยอยเสร็จไม่พร้อมกัน = ขนานจริง) → คำตอบสังเคราะห์ 2,182 ตัวอักษร + badge `Maestro รวม $0.1664` + ป้าย MOCK |
| ~~**P3** Hive~~ ✅ | `hive.ts` (pump + `blockText` + `sanitizeToolResult`), `hive-session.ts`, `/api/hive`, หน้า Hive | **ผ่านแล้ว** — 184 เทสต์เขียว, รันจริง: sub-agent 3 ตัวโผล่จาก Task tool จริง วางเป็นวงรอบ hub พร้อมเส้นโยง → ทุกตัว `done` → คำตอบสังเคราะห์ 1,736 ตัวอักษร + `$0.4810` · ตรวจทั้งหน้าแล้วไม่มี metadata หลุด |
| ~~**P4** RPG~~ ✅ | `parsePick`, `rpg.ts` routing, `/api/quest`, `iso.ts` renderer, quest board + party + verdict | **ผ่านแล้ว** — 210 เทสต์เขียว, รันจริง: เลือก **Presto** (Cadenza/Tutti คงสถานะ `พร้อม` ไม่ถูกเรียกเลย = routing จริง) → ริบบิ้น CHOSEN! + เหตุผล → ตัวจับเวลา 14.1s → verdict 1,003 ตัวอักษร + `ประเมิน $0.0935 / สรุป $0.0859 / รวม $0.1794` |
| ~~**P5** Polish~~ ✅ | ปุ่มยกเลิกครบ 3 หน้า, เปลี่ยน EventSource → fetch stream, error state, responsive, README | **ผ่านแล้ว** — 212 เทสต์เขียว · เทสต์อัตโนมัติพิสูจน์สายโซ่ `client abort → req close → sse abort → runCLI → killTree` แล้วนับ process ยืนยันว่ากลับเท่าเดิม · responsive ผ่าน 18 ชุด (3 หน้า × 6 ความกว้าง) |

ลำดับนี้บังคับ — P2/P3/P4 ทุกตัวยืนบน P0+P1 ทำ P0 ให้แน่นก่อน ไม่งั้นจะไปเจอปัญหา Windows spawn ตอนอยู่กลางงาน UI

---

## 14. ความเสี่ยง & ข้อควรระวัง

| # | ความเสี่ยง | ผลกระทบ | วิธีรับมือ |
|---|---|---|---|
| 1 | **Windows `.cmd` spawn** — Node 20+ บล็อก | ทุกอย่างพังตั้งแต่ต้น | branch พิเศษใน `runCLI` + `winCmdLine()` + test (ข้อ 5.2) |
| 2 | **ภาษาไทยขาดกลาง** — multi-byte ถูกตัดคร่อม chunk | คำตอบอ่านไม่ออก | เก็บเป็น `Buffer[]` แล้ว `concat().toString('utf8')` ทีเดียว ห้าม `toString()` ต่อ chunk |
| 3 | **CLI พังแบบ "มีไฟล์แต่รันไม่ได้"** — เคยเจอกับ opencode (Bun segfault) แล้วต่อมามันหายเองเพราะถูกอัปเดตเป็น v1.18.11 · **ห้ามฮาร์ดโค้ดสถานะ CLI ไว้ในโค้ดหรือเอกสาร** | ถ้าเชื่อแค่ `resolveBin` จะรายงานว่าใช้ได้แล้วไปพังตอน dispatch · ถ้าฮาร์ดโค้ดว่าพังก็จะ mock ทั้งที่ใช้ได้แล้ว | health probe รัน `--version` จริงทุกครั้ง แล้วจับ `panic(main thread)` / `Segmentation fault` → `broken` + badge `MOCK` (cache 60 วินาที · re-probe ได้ด้วย `force`) |
| 4 | **`agy` ไม่ได้ติดตั้ง** | Tutti ใช้งานไม่ได้ | `resolveBin` → `null` → mock + badge |
| 5 | **Claude ไม่ยอม spawn sub-agent** ในโหมด Hive | หน้าจอว่างเปล่า ผู้ใช้งง | ตรวจ `spawnCount === 0` แล้วส่ง note อธิบาย (ข้อ 9.3) |
| 6 | **Prompt injection ผ่าน newline — ยืนยันแล้วว่าเกิดจริง** ทดสอบ `"ถาม\ndir"` พบว่า cmd.exe ตัด argument ที่บรรทัดแรก แล้วเอา `dir` ไปรันเป็นคำสั่งใหม่ | รันคำสั่งไม่พึงประสงค์ + argument ถูกตัดเงียบ ๆ | `sanitizePrompt()` ใน `agents.ts` เป็นด่านบังคับ: ทิ้งอักขระควบคุม ยุบ whitespace ทุกชนิดเหลือช่องว่างเดียว ตัดที่ 2,000 ตัวอักษร · `& " % < > ^ \|` ปล่อยผ่านได้เพราะ `winCmdLine` escape แล้ว · **ห้ามใช้ `shell: true`** (ทดสอบแล้วมันตัด arg ที่ช่องว่าง ผ่านแค่ 1/13 เคส) |
| 7 | **CLI ยังไม่ login** | ค้างรอ auth จนครบ timeout 180 วินาที | health probe ตรวจ + timeout probe สั้น 10 วินาที + สถานะ `unauthenticated` บอกผู้ใช้ให้ไป login ก่อน |
| 8 | **Child process ค้าง** เมื่อผู้ใช้ปิดแท็บ | กินเครื่อง + กินเงิน | session registry + `req.on('close')` → kill (ข้อ 11.1) — ต้องใช้ `killTree()` เท่านั้น ดูข้อ 11 ด้านล่าง |
| 15 | **`EventSource` อ่าน HTTP status/body ไม่ได้ — เจอตอนทำ P5** ตอน server ตอบ 429 (ชนโควตา) มันยิงแค่ event `error` เปล่า ๆ หน้าเว็บเลยขึ้นว่า "การเชื่อมต่อหลุด" ทั้งที่สาเหตุจริงคือมีภารกิจอื่นรันอยู่ | บอกผู้ใช้ผิดสาเหตุ แก้ปัญหาไม่ถูกจุด | เปลี่ยนไปใช้ `fetch` + `ReadableStream` แทน — อ่าน status/body ได้ตรง ๆ · ไม่ reconnect เองจนยิงงานซ้ำ · และ `AbortController` ทำให้ปุ่มยกเลิกสั่งตัดการเชื่อมต่อได้ชัดเจน |
| 14 | **`requestAnimationFrame` หยุดเมื่อแท็บถูกซ่อน — เจอตอนทำ P4** ฉาก isometric ว่างเปล่าสนิทเพราะเบราว์เซอร์พัก rAF ตอน `visibilityState === 'hidden'` เฟรมแรกจึงไม่เคยถูกวาด | ผู้ใช้ที่เปิดหน้าไว้เบื้องหลังแล้วสลับกลับมาเห็นกล่องว่าง | วาดหนึ่งเฟรมแบบ synchronous ทันทีใน `start()` + ผูก `visibilitychange` ให้รีเซ็ตนาฬิกาแล้ววาดใหม่ตอนกลับมาดู |
| 13 | **stream ของ Hive มีบทสนทนาของ sub-agent ปนมาด้วย — เจอตอนทำ P3** ทั้ง prompt ที่ orchestrator สั่ง sub-agent และคำตอบภายในไหลมาในสตรีมเดียวกัน ถ้าไม่กรอง `onText` จะจับข้อความของ sub-agent ไปแสดงเป็น "แผน" ของ orchestrator | UI แสดงข้อความผิดตัว ผู้ใช้เข้าใจผิดว่า orchestrator พูดแบบนั้น | กรองด้วย **`parent_tool_use_id`**: `null` = ของ orchestrator, มีค่า = ของ sub-agent ให้ข้ามไป (ยืนยันจาก fixture จริง) |
| 12 | **เพดานความยาว prompt มีสองชั้น อย่าใช้ค่าเดียวกัน — เจอตอนรัน P2 จริง** เอาเพดานของ "โจทย์ผู้ใช้" (2,000) ไปตัด prompt สังเคราะห์ที่ระบบประกอบเอง ผลคือ finding ของ Presto ตัวเดียวก็กินเต็มโควตา **finding ของอีก 2 ตัวหายเงียบ ๆ ทั้งก้อน** (รู้ได้เพราะ Maestro บ่นเองในคำตอบว่า "ได้รับมาแค่ก้อนเดียว") | สังเคราะห์จากข้อมูลไม่ครบโดยไม่มีสัญญาณเตือน | แยกเป็น `MAX_PROMPT_CHARS=2000` (นโยบาย บังคับที่ขอบ API) กับ `MAX_CMDLINE_PROMPT_CHARS=7000` (ข้อจำกัด OS ใช้ใน `buildCmd`) + `MAX_FINDING_CHARS=1900` ต่อ finding พร้อมมาร์ก `…(ตัดทอน)` ให้เห็น · **วัดจริงแล้ว cmd.exe รับได้ ~8,191**: 8,000 ผ่าน 12,000 พัง exit 1 |
| 11 | **`child.kill()` ฆ่าได้แค่ cmd.exe** — ยืนยันแล้วตอนทำ P0 เส้นทาง `.cmd` คือ cmd.exe → node ซ้อนกัน ตัว node ที่อยู่ข้างในรอด ถือปลาย stdout ไว้ → event `close` ไม่มีวันมา → **promise ค้างตลอดกาล timeout ใช้ไม่ได้จริง** | งานที่ค้างไม่มีวันจบ ผู้ใช้เห็นการ์ดหมุนตลอด | `killTree()` ใน `runner.ts` ใช้ `taskkill /PID <pid> /T /F` + grace timer 3 วินาทีกันเหนียว (มีเทสต์นับ orphan process คุมไว้) |
| 9 | **ค่าใช้จ่ายจริง** — ในภาพเห็น $0.19 (RPG) ถึง $1.28 (Hive) ต่อการรัน 1 ครั้ง | บิลบานถ้ากดรัวหรือ EventSource reconnect วนลูป | auto-close ตอน `done` + debounce ปุ่ม + `.env` `MAX_CONCURRENT_RUNS=1` + โชว์ cost ทุกครั้ง |
| 10 | **Internal metadata หลุดขึ้นจอ** (เห็นในภาพเดโม) | รั่ว agentId/path + ผู้ใช้สับสน | `sanitizeToolResult()` (ข้อ 9.4) |

---

## 15. วิธี verify

### 15.1 Smoke test ราย CLI (ก่อนเขียนโค้ด)

```bash
claude -p "ตอบว่า pong" --output-format json
```

```bash
codex exec --json --skip-git-repo-check "ตอบว่า pong"
```

```bash
opencode run "ตอบว่า pong"
```

```bash
agy --print "ตอบว่า pong"
```

> คาดหมายบนเครื่องนี้: 3 คำสั่งแรกผ่าน, `agy` ไม่พบคำสั่ง — ตรงกับตารางข้อ 3
> (ตอนทำ P0–P4 `opencode` ยัง segfault อยู่ ภายหลังถูกอัปเดตเป็น v1.18.11 แล้วใช้ได้)

### 15.2 Unit tests

```bash
npm test
```
ต้องครอบ: `winCmdLine()` (ไทย + `"` + `&`) · `parsePlan()` (JSON เปล่า / ห่อ fence / พังสิ้นเชิง → fallback) · `parseCodex()` (JSONL หลาย event เอาก้อนสุดท้าย) · `blockText()` (string / array / object) · `parsePick()` (agent ไม่ถูกต้อง → fallback)

### 15.3 ตรวจ SSE stream ดิบ

```bash
curl -N "http://localhost:3000/api/run?q=REST%20vs%20GraphQL"
```
ต้องเห็น `data: {...}` ไหลออกมาเป็นระยะ ไม่ใช่ค้างแล้วมาทีเดียวตอนจบ (ถ้าค้าง = โดน buffer)

### 15.4 Health check

```bash
curl http://localhost:3000/api/health
```

### 15.5 Checklist เทียบภาพ

| ตรวจ | ภาพอ้างอิง |
|---|---|
| Header + ปุ่มสลับโหมด + subtitle | `214205`, `215003` |
| Preset chips 4 อัน (Pipeline) ข้อความตรงเป๊ะ | `215003` |
| Stepper 5 ขั้น Pipeline | `214950` |
| การ์ด Maestro + เส้นโยง + worker 3 ใบ + สถานะเริ่มต้น *"— ยังไม่ได้รับ subtask —"* | `214950`, `215212` |
| ฟีด "สายสื่อสารระหว่าง agent" + badge LIVE | `214205` |
| การ์ด "คำตอบสุดท้าย" + cost badge | `214906` |
| Hive hub + sub-agent node + เส้นเชื่อม | `214231`, `214245` |
| Activity feed + tag สี | `214231` |
| Quest board + ปุ่มรับเควส/ยกเลิก | `215312` |
| Guild office isometric + speech bubble | `215234`, `215327` |
| การ์ด CHOSEN! + ตัวจับเวลา | `215356` |
| บันทึกการผจญภัย + verdict + cost 3 บรรทัด | `215407`, `215420` |

### 15.6 ตรวจ process ไม่ค้าง (Windows)

หลังปิดแท็บกลางคัน:
```bash
tasklist | findstr /i "claude codex opencode node"
```
ต้องไม่เหลือ CLI ค้าง

---

## ภาคผนวก — สรุปสิ่งที่แผนนี้ "ต่างจากโค้ดในสไลด์"

สไลด์เขียนบน macOS และเป็นโค้ดสอน แผนนี้เพิ่ม 7 จุดที่จำเป็นต่อการรันจริงบนเครื่องนี้:

1. **Windows spawn branch** + `winCmdLine()` — สไลด์ `spawn(bin, args)` ตรง ๆ จะได้ `EINVAL`
2. **`clearTimeout` ใน `close`** — สไลด์ตั้ง `setTimeout` แล้วไม่เคย clear → process ไม่ยอมจบ
3. **`Promise.allSettled` + per-worker callback** — สไลด์ใช้ `Promise.all` ซึ่งพังทั้งชุดถ้าตัวเดียวล้ม และไม่สตรีมผลตัวที่เสร็จก่อน
4. **Mock fallback + health probe เชิงลึก** — เครื่องนี้มี CLI ใช้ได้จริงแค่ 2 จาก 4
5. **`sanitizeToolResult()`** — สไลด์ปล่อย internal metadata ของ Task tool ขึ้นจอ
6. **Session registry + kill on disconnect** — สไลด์ไม่มีการเก็บกวาด child process
7. **เก็บ stderr** — จำเป็นต่อการแยก `broken` ออกจาก `missing` และ `unauthenticated`
8. **เปลี่ยนชื่อ agent ทั้งชุด** — `Athena/Orion/Luna/Atlas` → `Maestro/Presto/Cadenza/Tutti` เป็นศัพท์ดนตรีที่ความหมายตรงกับบทบาท และล็อคกับชื่อผลิตภัณฑ์ *AGENT ORCHESTRA* (ดูหัวข้อ 2) — เวลาเทียบกับสกรีนช็อตใน `img/` ต้องแปลงชื่อก่อน
