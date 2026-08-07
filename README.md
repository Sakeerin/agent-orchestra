# AGENT ORCHESTRA

> ห้องบัญชาการ multi-agent — **Maestro** รับโจทย์แล้วสั่ง **Presto · Cadenza · Tutti** ทำงาน แล้วสังเคราะห์กลับ

เว็บแอปที่ทำให้ "การสั่งงาน AI agent หลายตัว" มองเห็นได้ — ไม่ได้เรียก API แต่ **spawn Agent CLI จริง**
เป็น subprocess แล้วสตรีมสิ่งที่มันทำกลับมาวาดบนหน้าเว็บแบบเรียลไทม์

```bash
npm install
npm run dev
```

เปิด <http://localhost:3000>

---

## หน้าตา

| Pipeline | Claude Hive |
|---|---|
| ![Pipeline](docs/shots/pipeline.png) | ![Claude Hive](docs/shots/hive.png) |
| Maestro แตกโจทย์ → worker 3 ตัวรันขนานกัน | hub เดียวตรงกลาง แตก sub-agent ออกรอบวง |

![RPG Guild](docs/shots/rpg.png)

*RPG Guild — กระดานเควส · ออฟฟิศกิลด์แบบ isometric · ปาร์ตี้ผู้กล้าพร้อมค่าสเตตัส*

> ภาพเป็นสถานะก่อนเริ่มงาน — พอกดเริ่มแล้วการ์ดจะทยอยเปลี่ยนสถานะ
> มี sub-agent โผล่บนวงโคจร และตัวละครในฉาก RPG จะเดินไปนั่งทำงานที่โต๊ะ

## สามโหมด — คนละ orchestration pattern

| โหมด | หน้า | Pattern | เกิดอะไรขึ้น |
|---|---|---|---|
| **Pipeline** | `/` | fan-out / fan-in | Maestro แตกโจทย์เป็น 3 subtask → worker 3 ตัวรัน **ขนานกัน** → สังเคราะห์รวม |
| **Claude Hive** | `/hive.html` | nested sub-agent | `claude` ตัวเดียวใช้ Task tool แตก sub-agent **ของตัวเอง** — เราแค่แอบดู stream |
| **RPG Guild** | `/rpg.html` | routing | หัวหน้ากิลด์เลือกผู้กล้า **1 คน** ที่เหมาะที่สุด มีแค่คนนั้นที่ได้ออกลุย |

## คาสต์ตัวละคร

| ชื่อ | บทบาท | RPG class | CLI | คำสั่งที่รันจริง |
|---|---|---|---|---|
| **Maestro** 🎼 | ORCHESTRATOR | GUILD MASTER | `claude` | `claude -p "…" --output-format json` |
| **Presto** ⚡ | WORKER | SCOUT · นักสำรวจ | `codex` | `codex exec --json --skip-git-repo-check "…"` |
| **Cadenza** 🎹 | WORKER | MAGE · นักเวทวิเคราะห์ | `opencode` | `opencode run "…"` |
| **Tutti** 🎻 | WORKER | SAGE · นักคัมภีร์ | `agy` | `agy --print "…"` |

ชื่อทั้งหมดเป็นศัพท์ดนตรีที่ความหมายตรงกับหน้าที่ — *maestro* คุมวง, *presto* จังหวะเร็วที่สุด,
*cadenza* ท่อนเดี่ยวโชว์ฝีมือ, *tutti* ทั้งวงเล่นพร้อมกัน

---

## ต้องมีอะไรบ้าง

- **Node.js 22+**
- Agent CLI ที่อยากใช้ (ตัวไหนไม่มีก็ยังรันได้ — ดูหัวข้อ mock ด้านล่าง)

ดูสถานะ CLI บนเครื่องได้ที่ <http://localhost:3000/api/health> หรือ

```bash
npm run smoke:p1
```

### เมื่อ CLI บางตัวใช้ไม่ได้

ระบบ probe CLI ทุกตัวด้วย `--version` ก่อนใช้งาน แล้วจำแนกเป็น `ok` / `missing` / `broken` / `unauthenticated`
ตัวที่ใช้ไม่ได้จะตกไปใช้ **mock worker** เพื่อให้ demo ครบทุกโหมดได้

ที่ต้องรันจริงไม่ใช่แค่เช็คว่ามีไฟล์บน PATH เพราะ **"ติดตั้งแล้ว" ไม่เท่ากับ "ใช้ได้"** — ระหว่างพัฒนา
โปรเจกต์นี้ `opencode` เคย segfault ทุกครั้งที่รัน (Bun crash บน Windows) ทั้งที่ไฟล์อยู่ครบ
แล้วต่อมาก็หายเองเพราะถูกอัปเดตเป็น v1.18.11 สถานะจึงเปลี่ยนได้ตลอดโดยที่โค้ดไม่ต้องแก้อะไร

กติกาเหล็ก: **ผลจำลองต้องดูออกว่าเป็นของปลอมเสมอ** — ทั้งป้าย `MOCK` สีส้มบนการ์ด, หมายเหตุท้ายคำตอบ,
และตัวเนื้อความเองที่ขึ้นต้นด้วย `[MOCK]` เผื่อมีคนคัดลอกข้อความออกไปที่อื่น

ปิด mock ได้ด้วย `ALLOW_MOCK=false` แล้วตัวที่ใช้ไม่ได้จะขึ้น error ตรง ๆ

---

## การตั้งค่า

คัดลอก `.env.example` เป็น `.env`

| ตัวแปร | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `PORT` | `3000` | พอร์ตเว็บ |
| `ALLOW_MOCK` | `true` | ใช้ผลจำลองแทน CLI ที่พัง/ไม่มี |
| `MAX_CONCURRENT_RUNS` | `1` | จำกัดงานพร้อมกัน — **กันกดรัวจนบิลบาน** |

> ⚠️ **การรันแต่ละครั้งมีค่าใช้จ่ายจริง** วัดได้บนเครื่องพัฒนา: Pipeline ~$0.17 · RPG ~$0.18 · Hive ~$0.48
> ต่อการรัน 1 ครั้ง ตัวเลขจริงจะแสดงบนหน้าเว็บทุกครั้งที่งานจบ
>
> ตัวเลขข้างบนวัดตอนที่ worker 2 ใน 3 ตัวยังใช้ mock อยู่ — **ยิ่ง CLI ใช้ได้จริงมากตัว ค่าใช้จ่ายยิ่งสูงขึ้น**
> (mock ไม่เสียเงิน) ดูสถานะปัจจุบันด้วย `npm run smoke:p1` ก่อนถ้าอยากประเมินค่าใช้จ่ายให้แม่น

---

## คำสั่ง

| คำสั่ง | ทำอะไร |
|---|---|
| `npm run dev` | build client แล้วรันเซิร์ฟเวอร์แบบ watch |
| `npm run watch:client` | คอมไพล์ TS ฝั่งเบราว์เซอร์แบบ watch (รันคู่กับ dev ตอนแก้ UI) |
| `npm test` | รันเทสต์ทั้งหมด |
| `npm run typecheck` | ตรวจชนิดฝั่งเซิร์ฟเวอร์ |
| `npm run build` | build ทั้ง server และ client |
| `npm start` | รันจาก `dist/` |
| `npm run smoke:p0` | ยืนยันว่าเรียก `claude` จริงได้ (**มีค่าใช้จ่าย**) |
| `npm run smoke:p1` | ตรวจสถานะ CLI ทั้ง 4 ตัว (ฟรี) |
| `npm run capture` | เก็บ output จริงของ CLI เป็น fixture (**มีค่าใช้จ่าย**) |
| `npm run capture:hive` | เก็บ stream-json ของ Hive เป็น fixture (**มีค่าใช้จ่าย**) |

---

## โครงสร้าง

```
src/
├── runner.ts         ชั้นเดียวที่คุยกับ OS — spawn, quoting, killTree
├── parsers.ts        แกะ output ที่ฟอร์แมตต่างกันของแต่ละ CLI
├── agents.ts         ข้อมูลตัวละคร + argv + sanitizePrompt
├── health.ts         probe CLI → ok / missing / broken / unauthenticated
├── mock.ts           ผลจำลองเมื่อ CLI ใช้ไม่ได้
├── dispatch.ts       ตัดสินใจว่าจะใช้ของจริงหรือ mock
├── orchestrate.ts    โหมด 1 — Pipeline
├── hive.ts           โหมด 2 — stream pump + sanitizer
├── hive-session.ts   โหมด 2 — ชั้นโหมด
├── rpg.ts            โหมด 3 — RPG Guild
├── sse.ts            ท่อ Server-Sent Events
├── app.ts            Express app (ฉีด dependency ได้ เทสต์ยกขึ้นมาบนพอร์ตสุ่มได้)
└── server.ts         จุดเริ่ม

public/ts/            โค้ดฝั่งเบราว์เซอร์ (คอมไพล์ไป public/js/)
tests/fixtures/cli/   output จริงของ CLI ที่บันทึกไว้ให้ parser เทสต์ด้วย
```

---

## เรื่องที่ต้องรู้ถ้าจะแก้โค้ดต่อ

รายละเอียดเต็มอยู่ใน [`implementation_plan.md`](implementation_plan.md) หัวข้อ *ความเสี่ยง & ข้อควรระวัง*
สรุปข้อที่เจ็บที่สุด:

**บน Windows ห้าม `spawn` ไฟล์ `.cmd` ตรง ๆ** — Node 20+ โยน `EINVAL` แบบ synchronous
ต้องยิงผ่าน `cmd.exe /d /s /c` แล้ว quote บรรทัดคำสั่งเอง (`winCmdLine()`)
และ **ห้ามใช้ `shell: true`** — ทดสอบแล้วมันตัดอาร์กิวเมนต์ที่ช่องว่างแบบเงียบ ๆ ผ่านแค่ 1 จาก 13 เคส

**`child.kill()` ฆ่าได้แค่ cmd.exe** ตัว node ที่อยู่ข้างในรอด แล้วยังถือปลาย stdout ไว้
→ event `close` ไม่มีวันมา → promise ค้างตลอดกาล ต้องใช้ `taskkill /T /F` (`killTree()`)

**newline ใน prompt = command injection** — `"ถาม\ndir"` ทำให้ cmd.exe รัน `dir` ต่อ
`sanitizePrompt()` เป็นด่านบังคับที่ `buildCmd` เรียกทุกครั้ง

**เพดานความยาวมีสองชั้น** — `MAX_PROMPT_CHARS` (2,000) สำหรับโจทย์ผู้ใช้
กับ `MAX_CMDLINE_PROMPT_CHARS` (7,000) สำหรับข้อจำกัด cmd.exe (~8,191 วัดจริงแล้ว)
เอามาปนกันเมื่อไหร่ prompt สังเคราะห์จะถูกตัดจน finding หายไปเงียบ ๆ

**stream ของ Hive มีบทสนทนาของ sub-agent ปนมา** — กรองด้วย `parent_tool_use_id`
(`null` = ของ orchestrator) ไม่งั้น UI จะเอา prompt ของ sub-agent ไปแสดงเป็นแผนของ orchestrator

**ก่อนเขียน parser ให้ CLI ตัวใหม่ ให้เก็บ output จริงก่อนเสมอ** — `npm run capture`
ตัวอย่าง: `codex --json` ซ่อน `agent_message` ไว้ใน `item` ไม่ใช่ที่ `type` ของ event
และ claude 2.1.220 ตั้งชื่อ tool ว่า `Agent` ไม่ใช่ `Task`
