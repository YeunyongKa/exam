# Online Programming Examination System

ระบบสอบเขียนโปรแกรมออนไลน์สำหรับนักศึกษาปริญญาตรี
Next.js (App Router) · TypeScript · Tailwind CSS · Supabase (Postgres + Auth) · Zod · Lucide

> **สถานะ: Phase 1–4 เสร็จแล้ว** (Phase 1: project initialization, authentication, database, role management · Phase 2: course and examination management · Phase 3: student examination interface and Monaco Editor · Phase 4: Judge0 integration and automatic grading)
> Phase 5–8 (auto-save/timer/submission management, anti-cheating/SEB, reports, load testing) ยังไม่ได้ทำ แต่ database schema รองรับไว้ครบแล้ว

---

## 1. สิ่งที่มีใน Phase 1

| ส่วน | รายละเอียด |
|---|---|
| Authentication | Supabase Auth แบบ email + password. นักศึกษาพิมพ์ **student ID**, อาจารย์/admin พิมพ์ **email หรือ staff ID**. Server แปลง ID เป็น email ฝั่ง server (ไม่เปิดเผยว่า ID มีอยู่จริงหรือไม่ — error message เหมือนกันทุกกรณี) |
| Session | `@supabase/ssr` เก็บ session ใน cookie, `src/proxy.ts` refresh token ทุก request และ redirect ไป `/login` ถ้ายังไม่ login |
| Authorization | Data Access Layer `src/lib/auth/dal.ts` อ่าน role + `is_active` จาก `profiles` ทุก request (role change / suspend มีผลทันที) และ RLS ใน database เป็นชั้นสุดท้าย |
| Roles | `student` → `/student`, `teacher` → `/teacher`, `admin` → `/admin` (admin เข้า teacher area ได้) |
| Admin | หน้า `/admin/users`: ค้นหา/กรอง, สร้างผู้ใช้, เปลี่ยน role, แก้ student/staff ID, reset password, suspend/activate. กันไม่ให้ admin ลดสิทธิ์ตัวเอง และกันไม่ให้ระบบเหลือ admin 0 คน |
| Account | `/account`: แก้ชื่อ, ภาษา, เปลี่ยนรหัสผ่าน (ต้องใส่รหัสเดิม) |
| Database | 17 ตาราง normalized + enum types + indexes + triggers + RLS ครบทุกตาราง (ดูหัวข้อ 5) |
| Security | Rate limiting ที่ใช้ได้บน serverless (เก็บใน Postgres), audit log (trigger + application events), security headers, Zod validation ทุก input, secret key ใช้เฉพาะ server (`server-only`) |
| i18n | ภาษาไทย (default) / English สลับได้ทุกหน้า |
| Tests | Unit 32 tests, RLS integration 44 tests (รันกับ Supabase จริงแบบ local), browser E2E 22 checks |

## 1.1 สิ่งที่มีใน Phase 2 (Course and examination management)

| ส่วน | รายละเอียด |
|---|---|
| รายวิชา | อาจารย์และ admin สร้าง/แก้ไขรายวิชา (รหัส, ชื่อ, ปีการศึกษา, ภาคเรียน, เปิด/ปิดใช้งาน) อาจารย์ที่สร้างเป็นผู้รับผิดชอบหลักอัตโนมัติ, admin มอบหมาย/ถอดอาจารย์ (ผู้รับผิดชอบหลัก/ผู้สอน/ผู้ช่วยสอน) และลบรายวิชาที่ยังไม่มีการสอบ |
| ลงทะเบียนนักศึกษา | วางรหัสนักศึกษาหลายคนพร้อมกัน (บัญชีที่มีอยู่แล้ว), ถอน/คืนสถานะ, ลบออก, ค้นหา |
| นำเข้าจาก Excel | `/teacher/courses/[id]/import` (อาจารย์) และ `/admin/users/import` (admin, ไม่ผูกรายวิชา) อัปโหลด `.xlsx` หรือ `.csv` (UTF-8 หรือ Windows-874) → **ตรวจสอบก่อน** (แสดงทุกแถวว่าจะสร้างบัญชีใหม่ / เพิ่มเข้ารายวิชา / มีอยู่แล้ว / ผิดพลาด) → ยืนยัน หาแถวหัวตารางเอง, รองรับหัวคอลัมน์ไทย/อังกฤษ, คำนำหน้า + ชื่อ + นามสกุลแยกคอลัมน์ได้, รหัสที่ Excel เก็บเป็นตัวเลขไม่หาย ถ้าไม่มีคอลัมน์รหัสผ่าน ระบบสุ่มรหัสผ่านให้และให้ดาวน์โหลดเป็น `.xlsx` ครั้งเดียว (ไม่เก็บไว้) บัญชีที่มีอยู่แล้วไม่ถูกแก้ชื่อหรือรหัสผ่าน |
| การสอบ | สร้าง/แก้ไข: ชื่อ, คำอธิบาย, คำชี้แจง, เวลาเริ่ม/สิ้นสุด (กรอกเป็นเวลาไทย เก็บเป็น UTC), เวลาทำต่อคน, ภาษาที่อนุญาต, การแสดงคะแนน, กฎการควบคุมการสอบ (ใช้งานจริงใน Phase 6) |
| สถานะการสอบ | ฉบับร่าง → เผยแพร่ → ปิด → จัดเก็บ (ย้อนได้: ยกเลิกการเผยแพร่ถ้ายังไม่มีใครเริ่มสอบ, เปิดใหม่, นำกลับมา) การเผยแพร่ถูกตรวจใน database: ต้องมีโจทย์, ทุกโจทย์มี test case, มีภาษาที่อนุญาต, เวลาสิ้นสุดยังไม่ผ่าน |
| โจทย์ | เพิ่ม/แก้/ลบ/เรียงลำดับ, คะแนนเต็ม, time limit, memory limit, วิธีคิดคะแนน (ตามสัดส่วน/ต้องผ่านทั้งหมด), วิธีเปรียบเทียบ output, โค้ดเริ่มต้นต่อภาษา |
| Test case | public (นักศึกษาเห็น) / hidden (ใช้ตรวจเท่านั้น), น้ำหนัก, หมายเหตุสำหรับอาจารย์ |
| ล็อกเนื้อหา | เมื่อมีนักศึกษาเริ่มสอบแล้ว โจทย์ test case และภาษาที่อนุญาตแก้ไม่ได้ (บังคับด้วย trigger ใน database) เพื่อให้ทุกคนถูกตรวจด้วยเกณฑ์เดียวกัน |
| ทำสำเนาการสอบ | คัดลอกการตั้งค่า โจทย์ test case เป็นฉบับร่างใหม่ (ไม่คัดลอกคำตอบนักศึกษา) |
| นักศึกษา | หน้า `/student/exams/[id]`: รายละเอียด เวลา ภาษา คำชี้แจง กฎการสอบ (โจทย์แสดงเมื่อถึงเวลาเริ่มเท่านั้น) |
| Tests | Unit 59 tests, database 60 tests (RLS 44 + Phase 2 16), browser E2E: Phase 1 22 checks + Phase 2 34 checks |

## 1.2 สิ่งที่มีใน Phase 3 (Student examination interface and Monaco Editor)

| ส่วน | รายละเอียด |
|---|---|
| เริ่มสอบ | หน้า `/student/exams/[id]` มีปุ่ม **เริ่มทำข้อสอบ** เมื่อถึงเวลาสอบ session ถูกสร้างใน database ผ่าน RPC `start_examination_session` เท่านั้น (ตรวจการลงทะเบียน สถานะ และเวลาด้วยนาฬิกา database) deadline = min(เวลาสิ้นสุด, เวลาเริ่ม + เวลาทำต่อคน) กดซ้ำหรือเปิดสองแท็บก็ได้ session เดียว และ deadline ไม่ถูกขยาย บันทึก `session_start` / `session_resume` ลง `exam_activity_logs` และเก็บ IP / user agent |
| หน้าทำข้อสอบ | `/student/take/[id]` เต็มจอ ไม่มีเมนูรบกวน: ข้อมูลนักศึกษา, รายวิชา + ชื่อการสอบ, ตัวนับเวลาถอยหลัง, ปุ่มเลือกข้อ (มีจุดบอกว่าข้อไหนบันทึกแล้ว/ยังมีส่วนที่ยังไม่บันทึก), โจทย์ (Markdown: ตาราง, code block; HTML ดิบไม่ถูก render), คะแนนเต็ม, time/memory limit, ตัวอย่างจาก public test case เท่านั้น |
| Monaco Editor | โหลดจาก server ของแอปเอง (`public/monaco`, คัดลอกจาก `node_modules` ตอน `npm install`) ไม่พึ่ง CDN, syntax highlighting, เลขบรรทัด, auto-indent, วงเล็บคู่สี, auto-completion (keyword, built-in และ snippet Python เช่น `for`, `def`, `readints`), ขีดเส้นใต้ข้อผิดพลาดที่ชัดเจน (วงเล็บไม่ครบ, string ไม่ปิด, ลืม `:`, ผสม tab/space), ธีมสว่าง/มืด, ขนาดตัวอักษร, shortcut ของ Monaco + Ctrl/⌘+S บันทึก, ปุ่มกลับไปใช้โค้ดเริ่มต้น (undo ได้) |
| เลือกภาษา | แสดงเฉพาะภาษาที่การสอบอนุญาต (ตอนนี้ Python 3) โค้ดแต่ละภาษาแยกกัน และระบบบันทึกภาษาที่เลือก |
| บันทึกคำตอบ | กดบันทึก / Ctrl+S, เปลี่ยนข้อ, ออกจาก editor, สลับแท็บ/ย่อหน้าต่าง, ก่อนหมดเวลา 5 วินาที และเตือนก่อนปิดหน้าถ้ายังมีส่วนที่ไม่ได้บันทึก แสดงสถานะ กำลังบันทึก / บันทึกแล้ว (เวลา) / ยังไม่ได้บันทึก / บันทึกไม่สำเร็จ RLS รับเฉพาะ session ของตัวเอง ก่อน deadline และภาษาที่อนุญาต เปิดหน้าใหม่ได้โค้ดล่าสุดคืน |
| ตัวนับเวลา | ใช้นาฬิกา database (`examination_server_time`) ชดเชยนาฬิกาเครื่องนักศึกษาที่ผิด เปลี่ยนสีเมื่อเหลือ 10 และ 2 นาที เมื่อหมดเวลา editor กลายเป็นอ่านอย่างเดียวและ database ไม่รับการบันทึกอีก |
| หลังหมดเวลา | หน้าการสอบแสดงสถานะและปุ่ม **ดูคำตอบที่บันทึกไว้** (อ่านอย่างเดียว) |
| อาจารย์ | ปุ่ม **ตัวอย่างมุมมองนักศึกษา** ในหน้าการสอบ (`/teacher/preview/[id]`) เห็นหน้าจอเหมือนนักศึกษา ไม่แสดง hidden test case ไม่บันทึก ไม่นับเวลา |
| Tests | Unit 76 tests, database 81 tests (Phase 3 เพิ่ม 21), browser E2E Phase 3 43 checks |

ยังไม่มีใน Phase 3 (ตามแผน): ปุ่ม Run Code / Submit Answer และผลตรวจ (Phase 4–5), auto-save เป็นระยะ, ส่งอัตโนมัติเมื่อหมดเวลา และ heartbeat (Phase 5), โหมดเต็มจอ บันทึกพฤติกรรม และ Safe Exam Browser (Phase 6) — การสอบที่ติ๊ก "ต้องใช้ Safe Exam Browser" จะเริ่มสอบไม่ได้จนกว่า Phase 6 จะตรวจ SEB ฝั่ง server ได้จริง

## 1.3 สิ่งที่มีใน Phase 4 (Judge0 integration and automatic grading)

| ส่วน | รายละเอียด |
|---|---|
| Run Code | ปุ่ม **Run Code** (หรือ Ctrl/⌘+Enter) รันโค้ดบน Judge0 กับ **test case ตัวอย่าง (public) เท่านั้น** หรือติ๊ก **รันด้วย input ของฉัน** เพื่อพิมพ์ stdin เอง แสดงผลราย test case: ผ่าน/ไม่ผ่าน, input, output ที่คาดหวัง, output ของนักศึกษา, stderr, เวลา และหน่วยความจำ ไม่บันทึกและไม่ให้คะแนน |
| ขั้นตอนตามสเปก | เบราว์เซอร์ส่งโค้ดไป server (Server Action) → server ตรวจ session ใน database (`examination_can_run`: เป็น session ของตัวเอง ยังไม่หมดเวลา ภาษาได้รับอนุญาต) → ส่งให้ Judge0 → รับผล → ส่งกลับนักศึกษา **โค้ดนักศึกษาไม่เคยรันบน Vercel** และ Judge0 API key อยู่ฝั่ง server เท่านั้น |
| Submit Answer | ปุ่ม **Submit Answer** (มีถามยืนยัน) → RPC `submit_answer` ตรวจ session และบันทึกโค้ดเป็นคำตอบล่าสุด → server ดึง test case **ทั้งหมดรวม hidden** ด้วย service role → รันบน Judge0 → เปรียบเทียบ output ตามวิธีที่อาจารย์ตั้ง (exact / ไม่สนช่องว่างท้ายบรรทัด / ไม่สนช่องว่าง) → `record_submission_grading` **คิดคะแนนใน database** แล้วบันทึกผลราย test case ส่งใหม่ได้จนหมดเวลา ครั้งล่าสุดเป็นครั้งที่ใช้ (`is_final`, unique index กันซ้ำ) ระหว่างที่ครั้งก่อนยังตรวจไม่เสร็จจะส่งซ้ำไม่ได้ |
| ผลตรวจ | Accepted, Wrong Answer, Compilation Error (Python: SyntaxError/IndentationError/TabError), Runtime Error, Time Limit Exceeded, Memory Limit Exceeded และ "ระบบตรวจขัดข้อง" |
| คะแนน | ตามสัดส่วน: คะแนนเต็ม × (น้ำหนัก test case ที่ผ่าน / น้ำหนักทั้งหมด) ปัดทศนิยม 2 ตำแหน่ง, หรือ ต้องผ่านทั้งหมด: ได้เต็มหรือ 0 คะแนนอัตโนมัติ (`auto_score`) เขียนได้เฉพาะ service role ผ่าน function ใน database เท่านั้น นักศึกษาและอาจารย์แก้ไม่ได้ ทุกการเปลี่ยนคะแนนถูก audit |
| สิ่งที่นักศึกษาเห็น | สถานะการส่ง (เวลา, รอตรวจ/ตรวจแล้ว/ตรวจไม่สำเร็จ), ผลของ test case ตัวอย่าง, คะแนนและจำนวน test case ที่ผ่าน **เฉพาะเมื่ออาจารย์เปิด "แสดงคะแนนให้นักศึกษา"** (RPC `examination_submission_summary`) hidden test case (input, expected output, output) ไม่ถูกส่งถึงเบราว์เซอร์นักศึกษาในทุกกรณี (มี test ตรวจ response ทุกตัว) |
| Judge0 ล่ม | Run Code แสดงข้อความชัดเจน, Submit เก็บคำตอบไว้ในสถานะ "ตรวจไม่สำเร็จ" นักศึกษากดส่งใหม่ได้ และอาจารย์กด **ตรวจใหม่** ได้ภายหลัง คำตอบไม่หาย |
| อาจารย์ | หน้า **ผลการตรวจคำตอบ** (`/teacher/exams/[id]/submissions`): สถานะการเชื่อมต่อ Judge0, ตารางคะแนนรายข้อของทุกคน (คะแนน + ผ่านกี่ test case), ปุ่ม **ตรวจใหม่เฉพาะที่ตรวจไม่สำเร็จ** / **ตรวจใหม่ทั้งหมด** (ครั้งละ 25 รายการ) หน้ารายละเอียดแสดง source code และผลทุก test case รวม hidden (input, expected, output, stderr, เวลา, หน่วยความจำ) และปุ่มตรวจใหม่ |
| Preview ของอาจารย์ | ในหน้าตัวอย่างมุมมองนักศึกษา อาจารย์ Run Code ได้ และมีปุ่ม **ตรวจทุก test case** (รวม hidden + คะแนนที่จะได้) เพื่อทดสอบโจทย์ก่อนเผยแพร่ ไม่บันทึกอะไร |
| Rate limit | Run Code 20 ครั้ง/นาที, Submit 10 ครั้ง/นาที ต่อคน |
| Tests | Unit 95 tests, database 103 tests (Phase 4 เพิ่ม 22 รวม test กับ Judge0 จริง: ถูก/ผิด/syntax error/runtime error/TLE/MLE), browser E2E Phase 4 39 checks (รวมกรณี Judge0 ล่มแล้วอาจารย์ตรวจใหม่) |

ยังไม่มีใน Phase 4 (ตามแผน): ปุ่มส่งข้อสอบทั้งชุด, ส่งอัตโนมัติเมื่อหมดเวลา, auto-save เป็นระยะ และ heartbeat (Phase 5) — ตอนนี้คำตอบที่ **Submit** แล้วเท่านั้นที่มีคะแนน ข้อที่บันทึกไว้แต่ไม่ได้กด Submit ยังไม่ถูกตรวจ; ให้คะแนนเอง/manual review, dashboard ผลสอบเต็มรูปแบบ และ export Excel (Phase 7)

## 1.4 โจทย์วัด logic แบบตรวจอัตโนมัติ (ไม่รันโค้ด ไม่ใช้ AI)

| ส่วน | รายละเอียด |
|---|---|
| ประเภทโจทย์ใหม่ | ตอนเพิ่มโจทย์ เลือกประเภทได้ 6 แบบ: **เขียนโปรแกรม** (แบบเดิม, รันกับ test case), **ปรนัย**, **เรียงบรรทัดโค้ด** (Parsons), **เติมโค้ดในช่องว่าง**, **ทายผลลัพธ์ของโค้ด**, **หาบรรทัดที่ผิด** ประเภทเปลี่ยนไม่ได้หลังสร้าง |
| ปรนัย | พิมพ์คำถามใน "รายละเอียดโจทย์" (ใส่โค้ดได้), ตัวเลือก 2–10 ข้อ ติ๊กข้อที่ถูก เลือกได้ว่า **ตอบได้ข้อเดียว** หรือ **ตอบได้หลายข้อ** และ **สลับลำดับตัวเลือกให้นักศึกษาแต่ละคน** (ลำดับคงที่สำหรับนักศึกษาคนเดิม) คะแนน: ข้อเดียว = ถูกได้เต็ม; หลายข้อแบบบางส่วน = (เลือกถูก − เลือกผิด) ÷ จำนวนข้อที่ถูก ไม่ต่ำกว่า 0 |
| เรียงบรรทัดโค้ด | อาจารย์วางโค้ดที่ถูกต้อง ทุกบรรทัดที่ไม่ว่างเป็น 1 ชิ้น ระบบสลับลำดับให้ตอนบันทึก (เลือกแบบที่ห่างจากเฉลยที่สุด) นักศึกษาลากหรือกด ↑ ↓ เลือกได้ว่าให้นักศึกษาจัดย่อหน้าเอง (← →) สำหรับ Python บรรทัดซ้ำกัน เช่น `}` สลับกันได้ไม่ถือว่าผิด |
| เติมช่องว่าง | อาจารย์ครอบคำตอบด้วย `{{ }}` เช่น `for (int i = 0; {{i < n}}; i++)` รับหลายคำตอบคั่นด้วย `\|\|\|` เช่น `{{i < n \|\|\| i <= n - 1}}` (ใช้ `\|\|` ในคำตอบได้) ตั้งได้ว่าไม่สนช่องว่าง (ค่าเริ่มต้น) และไม่สนตัวพิมพ์เล็ก/ใหญ่ |
| ทายผลลัพธ์ | โค้ด + ผลลัพธ์ที่ถูก (และผลลัพธ์อื่นที่ยอมรับได้อีก 1 แบบ) เปรียบเทียบด้วยกฎเดียวกับโจทย์เขียนโปรแกรม (ไม่สนช่องว่างท้ายบรรทัด / ตรงทุกตัว / ไม่สนช่องว่าง) + ไม่สนตัวพิมพ์ได้ |
| หาบรรทัดที่ผิด | อาจารย์คลิกเลขบรรทัดที่ผิดในตัวอย่าง (เลือกได้หลายบรรทัด) และเลือกได้ว่าจะบอกนักศึกษาหรือไม่ว่าผิดกี่บรรทัด นักศึกษาคลิกบรรทัดเพื่อเลือก |
| คะแนน | "ต้องถูกทั้งหมด" หรือ "บางส่วน": เติมช่องว่าง = ช่องที่ถูก ÷ ทั้งหมด; ทายผลลัพธ์ = บรรทัดที่ตรง ÷ จำนวนบรรทัด; หาบรรทัดผิด = (ที่หาเจอ − ที่เลือกผิด) ÷ จำนวนบรรทัดผิด ไม่ต่ำกว่า 0 (กันการเลือกทุกบรรทัด); เรียงบรรทัด = ความคืบหน้าจากลำดับที่สลับไว้ไปสู่ลำดับที่ถูก (วัดด้วย longest common subsequence) ไม่แตะเลยได้ 0 |
| ความปลอดภัยของเฉลย | เฉลยอยู่ในตาราง `question_answer_keys` ที่อ่านได้เฉพาะอาจารย์ของรายวิชา (RLS) สิ่งที่นักศึกษาเห็น (`examination_questions.content`) ไม่มีคำตอบ และถูกล็อกเหมือน test case เมื่อมีนักศึกษาเริ่มสอบแล้ว |
| การตรวจ | **database ตรวจเอง** (`private.grade_logic_answer`) ทุกครั้งที่นักศึกษาบันทึก (บันทึกอัตโนมัติ 1.2 วินาทีหลังแก้ และเมื่อเปลี่ยนข้อ/ออกจากหน้า) ผ่าน RPC `save_logic_answer` คำตอบล่าสุดก่อนหมดเวลาคือคำตอบที่ใช้ — ไม่ต้องกด Submit, ไม่ใช้ Judge0 |
| กันการเดาคำตอบ | คะแนนของโจทย์ประเภทนี้นักศึกษาเห็น **หลัง session จบแล้วเท่านั้น** (และต้องเปิด "แสดงคะแนนให้นักศึกษา") จึงลองตอบซ้ำเพื่อหาคำตอบระหว่างสอบไม่ได้ |
| อาจารย์ | หน้า preview มีปุ่ม **ตรวจคำตอบ (ทดลอง)** ใช้เฉลยจริงแต่ไม่บันทึก, หน้ารายละเอียดคำตอบแสดงคำตอบนักศึกษาเทียบเฉลย (สีเขียว/แดง), ปุ่ม "ตรวจใหม่" ใช้ได้กับโจทย์ประเภทนี้ด้วย (`regrade_logic_submission`), การ duplicate การสอบคัดลอกเฉลยด้วย |
| การเผยแพร่ | การสอบที่มีแต่โจทย์ประเภทนี้ไม่ต้องเลือกภาษาและไม่ต้องมี test case แต่ทุกข้อต้องมีเฉลย (`question_without_answer_key`) |
| Tests | Unit 118 tests, database 120 tests, browser E2E `npm run test:e2e:logic` 21 checks |

## 1.5 นำเข้ารายชื่อจาก reg.up.ac.th และรีเซ็ตรหัสผ่านนักศึกษา

Migration: `20261212000400_student_roster_import.sql` (รันหลัง migration 11; เพิ่ม 2 คอลัมน์ใน `profiles` ไม่แก้/ลบข้อมูลเดิม)

| ส่วน | รายละเอียด |
|---|---|
| ไฟล์ reg | อัปโหลด CSV ที่ดาวน์โหลดจาก reg.up.ac.th ได้ทันที ที่ รายวิชา → นักศึกษา → นำเข้าจาก Excel / CSV: `STUDENT_CODE` = ชื่อผู้ใช้, `NAME_TH` = ชื่อที่แสดง, `NAME_EN` (ตัด Mr./Miss/Mrs. และช่องว่างซ้ำออก) เก็บใน `profiles.full_name_en`; `COURSE_CODE` ในไฟล์คือรหัสหลักสูตร จึงไม่ใช้ |
| ชื่อไฟล์ | `2569_2_2221321_SEC_1.csv` = ปี 2569 ภาค 2 วิชา 2221321 ตอนเรียน 1 ระบบแสดงให้เห็นตอนตรวจไฟล์ และเตือนถ้าไม่ตรงกับรายวิชา/ภาค/ปีที่กำลังนำเข้า (ไม่บล็อก) |
| รหัสผ่านเริ่มต้น | เลือกได้: **รหัสนักศึกษา@ชื่ออังกฤษ** (ตัวแรกพิมพ์ใหญ่ เช่น `68020602@Peeraphon`, ค่าเริ่มต้น) หรือ **สุ่ม** คนที่ไม่มีชื่ออังกฤษได้รหัสสุ่ม คอลัมน์รหัสผ่านในไฟล์ (ถ้ามี) ใช้ก่อนเสมอ ดาวน์โหลดรายการรหัสผ่านได้ครั้งเดียวหลังนำเข้า |
| บังคับเปลี่ยนรหัสผ่าน | ตัวเลือก (ไม่บังคับ): ติ๊กแล้ว `profiles.must_change_password = true` ทุกหน้า (`requireRole`) และ Server Action ที่ระบุ role (`authorize(...roles)`) จะพาไปหน้า บัญชีของฉัน จนกว่าจะเปลี่ยนรหัส คอลัมน์นี้แก้ได้เฉพาะ service role (ผู้ใช้ไม่มีสิทธิ์ UPDATE) |
| นำเข้าซ้ำ | บัญชีที่มีอยู่แล้วไม่ถูกสร้างซ้ำและ**ไม่ถูกเปลี่ยนรหัสผ่าน** ถูกเพิ่ม/คืนสถานะในรายวิชา ชื่อไม่เปลี่ยนเว้นแต่ติ๊ก "ปรับชื่อของบัญชีที่มีอยู่แล้วให้ตรงกับไฟล์" (บันทึกใน audit log) ชื่ออังกฤษที่ยังว่างจะถูกเติมให้ |
| รีเซ็ตรหัสผ่าน | แท็บ นักศึกษา ของรายวิชา → **รีเซ็ตรหัสผ่าน** ต่อคน: กลับเป็นรหัสเริ่มต้น หรือกำหนดเอง และเลือกให้เปลี่ยนเมื่อเข้าสู่ระบบครั้งถัดไปได้ ทำได้เฉพาะอาจารย์ของรายวิชานั้นกับนักศึกษาที่อยู่ในรายวิชา (ตรวจด้วย RLS ของ `course_enrollments`) และ admin; บันทึก `course.reset_student_password` ใน audit log |
| ข้อควรรู้ | รหัสแบบ รหัส@ชื่อ เดาได้ถ้ารู้รหัสและชื่อของนักศึกษา จึงแนะนำให้ติ๊กบังคับเปลี่ยนรหัสผ่านด้วย |
| Tests | Unit 125 tests (เพิ่ม 7), database เพิ่ม 5 tests, browser E2E `npm run test:e2e:roster` 23 checks |


## 1.5.1 ส่งออกคะแนนเก็บไป reg.up.ac.th

ไม่มี migration (อ่านข้อมูลที่มีอยู่แล้วเท่านั้น)

| เรื่อง | รายละเอียด |
|---|---|
| ที่ไหน | หน้ารายวิชา แท็บ **คะแนน** (`/teacher/courses/[id]?tab=scores`) เฉพาะอาจารย์ของรายวิชาและแอดมิน (RLS) |
| เลือก | การสอบที่จะรวม (ค่าเริ่มต้น: ทุกการสอบที่ไม่ใช่ฉบับร่าง), ปรับคะแนนรวมเป็นเต็ม N (ไม่บังคับ, ปัดทศนิยม 2 ตำแหน่ง), ไม่ใส่นักศึกษาที่ไม่ได้สอบเลย |
| คะแนน | คะแนนของการสอบ = ผลรวม `final_score` ของ submission สุดท้ายทุกข้อ (คะแนนที่อาจารย์ให้เองก่อน ไม่มีก็ใช้คะแนนอัตโนมัติ) เท่ากับคอลัมน์ "รวม" ในหน้าผลการตรวจ การสอบที่ไม่ได้เข้าสอบนับเป็น 0 ในคะแนนรวม |
| ไฟล์สำหรับ reg | `GET /api/teacher/courses/[id]/scores?format=reg` → CSV หัวตาราง `student_code,score`, ขึ้นบรรทัดแบบ CRLF, ไม่มี BOM, ทศนิยมไม่เกิน 2 ตำแหน่ง (ตรงกับไฟล์ตัวอย่างนำเข้าคะแนนของ reg) |
| Excel สรุป | `?format=xlsx` ลำดับ, รหัส, ชื่อ, คะแนนแต่ละการสอบ (ไม่ได้สอบ = "ขาด"), รวม, คะแนนเก็บที่ปรับแล้ว |
| ลำดับ | นักศึกษาที่ active ในรายวิชา เรียงตามรหัสนักศึกษา (ลำดับเดียวกับรายชื่อจาก reg) |
| เตือน | ถ้ายังมีคำตอบที่ Judge0 ตรวจไม่เสร็จ หน้าจอแสดงคำเตือนสีแดง |

## 1.6 ส่งข้อสอบก่อนหมดเวลา

Migration: `20261212000500_finish_exam_early.sql` (รันหลัง migration 12; เพิ่มค่า enum 1 ค่าและฟังก์ชัน 1 ตัว ไม่แก้/ลบข้อมูลเดิม รันซ้ำได้)

| ส่วน | รายละเอียด |
|---|---|
| นักศึกษา | ปุ่ม **ส่งข้อสอบ** (สีเขียว มุมขวาบนข้างตัวจับเวลา) → หน้าต่างยืนยันบอกเวลาที่เหลือ, ข้อที่ยังไม่ได้ตอบ และข้อเขียนโปรแกรมที่ยังไม่ได้กด Submit กับโค้ดล่าสุด → กดยืนยัน ระบบบันทึกทุกข้อที่ค้างก่อน (ถ้าบันทึกไม่สำเร็จจะไม่ส่ง) แล้วพากลับหน้าการสอบพร้อมข้อความ "ส่งข้อสอบเรียบร้อยแล้ว" และเวลาที่ส่ง |
| ฐานข้อมูล | RPC `finish_examination_session(session_id)`: เฉพาะ session ของตัวเองที่ยังไม่หมดเวลา ตั้ง `status = 'submitted'`, `submitted_at = now()` และบันทึก `session_submit` ใน `exam_activity_logs` กฎการเขียนทุกตัวต้องการ `status = 'in_progress'` อยู่แล้ว จึงบันทึก/รัน/Submit เพิ่มไม่ได้อีกและเปิดใหม่ไม่ได้ กดซ้ำได้ผลเดิม |
| คะแนน | เหมือนตอนหมดเวลา: ปรนัยและโจทย์ตรรกะตรวจทันทีที่บันทึก, โจทย์เขียนโปรแกรมใช้ผล Submit ครั้งล่าสุด |
| อาจารย์ | หน้าผลการตรวจ คอลัมน์ "สถานะการสอบ" แสดง **ส่งแล้ว** + เวลาที่ส่ง หรือ **หมดเวลา** (เดิมขึ้น "กำลังทำ" แม้หมดเวลาแล้ว) |
| Tests | unit `finishChecklist`, database `tests/db/finish-exam.test.ts` |


## 1.7 แก้เฉลยหลังมีคนสอบแล้ว และตรวจใหม่อัตโนมัติ

Migration: `20261212000600_answer_key_corrections.sql` (รันหลัง migration 13 / `000500`; เพิ่ม 2 คอลัมน์ ตาราง 1 ตาราง ฟังก์ชันและ trigger ไม่แก้/ลบข้อมูลเดิม รันซ้ำได้)

| ส่วน | รายละเอียด |
|---|---|
| ที่ไหน | หน้าโจทย์ เมื่อมีนักศึกษาเริ่มสอบแล้ว จะมีการ์ด **แก้เฉลยและตรวจใหม่** (ตัวโจทย์ยังล็อกเหมือนเดิม) |
| แก้เฉลย | ปรนัย: ติ๊กตัวเลือกที่ถูกเพิ่ม (ข้อตอบได้คำตอบเดียว ติ๊กหลายตัว = ตัวใดก็ได้เต็ม), เติมคำ: เพิ่มคำตอบที่ยอมรับ `a ||| b`, ทายผลลัพธ์: เพิ่มผลลัพธ์ที่ยอมรับ (สูงสุด 5), หาบรรทัดบั๊ก: คลิกบรรทัดใหม่ (จำนวนบั๊กที่บอกนักศึกษาปรับตาม), Parsons: เรียงบรรทัดเดิมใหม่ ฐานข้อมูลตรวจว่าเฉลยใหม่ตรงกับสิ่งที่นักศึกษาเห็น (`private.answer_key_problem`) |
| ให้คะแนนฟรีทั้งข้อ | ทุกประเภทโจทย์: ทุกคนที่เริ่มสอบได้คะแนนเต็ม ตอบหรือไม่ก็ตาม (คนที่ไม่ได้ตอบได้ submission แบบ placeholder, คนที่เริ่มสอบทีหลังก็ได้) ยกเลิกได้ ระบบตรวจตามเฉลยปกติอีกครั้ง |
| test case (โจทย์เขียนโปรแกรม) | แก้ expected output / น้ำหนัก หรือลบ test case ที่ผิด ตรวจใหม่จาก stdout ที่เก็บไว้ตอนส่ง ไม่ต้องรัน Judge0 ใหม่ แก้ input หรือเพิ่ม test case ยังทำไม่ได้ |
| ตรวจใหม่ | ทำในฐานข้อมูลใน transaction เดียวกับการแก้ ล็อก session ของการสอบระหว่างแก้ เพื่อไม่ให้มีคำตอบที่ถูกตรวจด้วยเฉลยเก่า คะแนนที่อาจารย์ให้เอง (manual_score) คงเดิม |
| ประวัติ | `answer_key_corrections`: ใคร เมื่อไร เหตุผล เฉลยเดิม/ใหม่ จำนวนคำตอบที่ตรวจใหม่ จำนวนคนที่คะแนนเปลี่ยน คะแนนรวมก่อน/หลัง แสดงในหน้าโจทย์และหน้าผลการตรวจของการสอบ แก้ได้ผ่านฟังก์ชันเท่านั้น |
| Tests | Unit เพิ่ม 7, database เพิ่ม 9 (`tests/db/answer-key-corrections.test.ts`), browser E2E `npm run test:e2e:answer-key` 9 checks |

## 1.8 บันทึกพฤติกรรม ตรวจจับการสลับแท็บ และบังคับโหมดเต็มจอ

Migration: `20261212000700_exam_proctoring.sql` (รันหลัง migration 14 / `000600`; เพิ่มฟังก์ชัน 4 ตัวและ index 1 ตัว ไม่แก้/ลบข้อมูลเดิม รันซ้ำได้)

ใช้ค่าที่ตั้งในการสอบ (การควบคุมการสอบ) ซึ่งมีอยู่แล้วแต่ก่อนหน้านี้ยังไม่มีผล

| ส่วน | รายละเอียด |
|---|---|
| บังคับเต็มจอ | `require_fullscreen`: เปิดหน้าสอบจะมีหน้าจอบังทั้งหมดพร้อมปุ่ม **เข้าสู่โหมดเต็มจอ** ออกจากเต็มจอ (Esc) เมื่อไรหน้าจอบังจะกลับมาทันทีจนกว่าจะกดเข้าใหม่ แสดงจำนวนครั้งเทียบกับ `max_fullscreen_exits` เวลาสอบเดินต่อและคำตอบไม่หาย เบราว์เซอร์ที่ไม่รองรับ (เช่น Safari บน iPhone) ไม่ถูกบล็อก แต่มีแถบแจ้ง และยังบันทึกการสลับแท็บ |
| สลับแท็บ / ออกจากหน้า | ตรวจ `visibilitychange` (สลับแท็บ ย่อหน้าต่าง) และ `blur` ที่หน้ายังมองเห็นอยู่เกิน 0.6 วินาที (สลับไปโปรแกรม/หน้าต่างอื่น) นับเป็นการออกจากหน้า 1 ครั้งต่อการออก 1 ครั้ง กลับมาแล้วมีหน้าต่างเตือนพร้อมตัวนับ "ออกจากหน้าสอบแล้ว N ครั้ง (ไม่เกิน M ครั้ง)" และป้ายตัวนับที่หัวหน้าสอบ เกิน `max_tab_switch_warnings` แจ้งว่าอาจารย์จะได้รับแจ้ง การสลับแท็บที่ทำให้หลุดเต็มจอไม่นับซ้ำเป็นการออกจากเต็มจอ |
| คัดลอก/วาง | `allow_copy_paste = false`: บล็อก copy / cut / paste และการลากข้อความจากภายนอกมาวาง ทั้งใน Monaco ช่องคำตอบ และตัวโจทย์ (ลากเรียงบรรทัด Parsons ยังใช้ได้) มีข้อความแจ้งสั้น ๆ และบันทึกพร้อมจำนวนตัวอักษรที่พยายามวาง ถ้าอนุญาตก็ยังบันทึก (severity info) |
| คลิกขวา | `allow_right_click = false`: บล็อกเมนูคลิกขวาของเบราว์เซอร์และของ Monaco และบันทึก |
| ตัวเลือกอื่น | `allow_leave_page = true`: บันทึกแต่ไม่เตือน/ไม่ติดธง, `show_warnings = false`: ไม่แสดงคำเตือน/ตัวนับให้นักศึกษา (ยังบล็อกและบันทึกตามปกติ หน้าจอบังเต็มจอยังทำงาน) |
| ไม่ลงโทษอัตโนมัติ | ไม่หักคะแนน ไม่ยุติการสอบ เมื่อเกินกำหนด เหตุการณ์ถูกบันทึกเป็น `review_required` และ `examination_sessions.review_status` เปลี่ยนเป็น `required` ให้อาจารย์ตัดสิน |
| การบันทึก | เบราว์เซอร์ส่งเป็นชุด (≤ 50 ต่อครั้ง) ไปที่ `POST /api/exam/activity` (same-origin เท่านั้น, rate limit 120 ครั้ง/นาที) เก็บคิวไว้ใน localStorage จนเซิร์ฟเวอร์รับ เน็ตหลุดหรือรีโหลดก็ไม่หาย ตอนปิดหน้าใช้ `sendBeacon` |
| ฐานข้อมูล | RPC `log_exam_activity(session_id, events)` เป็นทางเดียวที่เขียนได้: เฉพาะ session ของตัวเองที่ยังสอบอยู่ (+2 นาทีหลังหมดเวลา) ชนิดเหตุการณ์ที่ฝั่ง server สร้างเอง (`session_start`, `session_submit` ฯลฯ) ปลอมไม่ได้ ตัด key ของ details ที่ไม่รู้จัก เวลาใช้นาฬิกาฐานข้อมูล (เวลาเครื่องนักศึกษาเก็บไว้อ้างอิงใน `client_event_at`) severity และธงคำนวณใน DB จำกัด 3,000 เหตุการณ์ต่อ session นักศึกษายังไม่มีสิทธิ์ INSERT/UPDATE/DELETE/SELECT ตาราง `exam_activity_logs` จึงลบหรือแก้บันทึกไม่ได้ |
| อาจารย์ | หน้าการสอบ / หน้าผลการตรวจ → **พฤติกรรมระหว่างสอบ**: ตารางรายคน (ออกจากหน้า, ออกจากเต็มจอ, คัดลอก/วาง, คลิกขวา, เวลานอกหน้าสอบ, เหตุการณ์ล่าสุด, ธง **ต้องตรวจสอบ**) คนที่ติดธงขึ้นก่อน กรองเฉพาะที่ติดธงได้ อัปเดตอัตโนมัติทุก 15 วินาทีระหว่างสอบ คลิก **ไทม์ไลน์** ดูทุกเหตุการณ์ตามเวลา (ข้อที่เปิดอยู่ ถูกบล็อกหรือไม่ เวลาที่หายไป IP/เบราว์เซอร์) และกด **ทำเครื่องหมายว่าตรวจแล้ว** (บันทึกใน audit log) |
| ข้อจำกัด | เป็นการตรวจจากเบราว์เซอร์ ป้องกันคนที่ตั้งใจโกงด้วยอุปกรณ์อื่นหรือแก้โค้ดในเบราว์เซอร์ไม่ได้ ใช้เป็นหลักฐานประกอบการพิจารณา ถ้าต้องการล็อกเครื่องจริงต้องใช้ Safe Exam Browser (ยังไม่ทำ) |
| Tests | Unit เพิ่ม 11 (`tests/unit/proctoring.test.ts`), database `tests/db/proctoring.test.ts` 9 tests |

## 1.9 เพิ่มเวลาสอบให้นักศึกษารายคน

Migration: `20261213000500_session_time_extensions.sql` (รันหลัง `20261212000700`; เพิ่มคอลัมน์ `examination_sessions.extra_seconds` ตาราง `session_time_extensions` และฟังก์ชัน ไม่แก้/ลบข้อมูลเดิม รันซ้ำได้)

| ส่วน | รายละเอียด |
|---|---|
| ที่ไหน | หน้า **ไทม์ไลน์พฤติกรรม** ของนักศึกษาแต่ละคน (พฤติกรรมระหว่างสอบ → ไทม์ไลน์) มีการ์ด **เพิ่มเวลาสอบให้นักศึกษาคนนี้** ใส่จำนวนนาที (1–600, มีปุ่ม +5/+10/+15/+30) และเหตุผล |
| กำลังสอบอยู่ | นาทีที่เพิ่มต่อจากเวลาที่เหลือ เกินเวลาสิ้นสุดของการสอบได้ หน้าสอบของนักศึกษาถามเซิร์ฟเวอร์ทุก 30 วินาที (และทันทีที่หมดเวลา) ตัวนับเวลาจึงเพิ่มเองพร้อมแถบแจ้ง ไม่ต้องรีโหลด |
| หมดเวลาแล้ว / ส่งแล้ว | ปุ่มเปลี่ยนเป็น **เปิดให้สอบต่อ** เวลาที่ให้เริ่มนับเมื่อนักศึกษากลับเข้าหน้าสอบ (กด "เข้าสอบต่อ", เปิดหน้าสอบ หรือหน้าที่เปิดค้างไว้ตรวจเวลา) ต้องกลับเข้าภายใน 30 นาที ระหว่างรอ session ยังปิดอยู่ ถ้าเพิ่มอีกจะบวกเข้ากับนาทีที่รอ คำตอบเดิมอยู่ครบ การสอบที่ถูกยุติ (terminated) หรือไม่ได้เผยแพร่อยู่ เพิ่มเวลาไม่ได้ (migration `20261213000800_reopen_counts_from_return.sql`, `public.claim_reopened_time`) |
| ฝั่งเซิร์ฟเวอร์ | `public.extend_examination_session` (เฉพาะอาจารย์ของการสอบและแอดมิน) กฎเวลาปิดเดียวทุกจุด `private.session_closes_at = least(deadline_at, end_at + extra_seconds)` ใช้ในการบันทึกคำตอบ Run/Submit ส่งข้อสอบ บันทึกพฤติกรรม และการแสดงคะแนน ถ้าเลื่อนเวลาสิ้นสุดของการสอบให้เร็วขึ้น คนที่ได้เวลาเพิ่มก็ปิดเร็วขึ้นเท่ากัน |
| บันทึก | ทุกครั้งมีแถวใน `session_time_extensions` (ใคร กี่นาที เหตุผล เวลาเดิม/ใหม่ เปิดให้สอบต่อหรือไม่) แสดงในไทม์ไลน์ และ `audit_logs` action `exam.session_time_extended` หน้า **พฤติกรรมระหว่างสอบ** มีป้าย +N นาที |
| Tests | Unit เพิ่ม 1, database 8 (`tests/db/time-extension.test.ts`), browser E2E `npm run test:e2e:time-extension` 7 checks |

## 1.10 Safe Exam Browser (SEB)

Migration: `20261213000600_safe_exam_browser.sql` (รันหลัง `20261213000500_session_time_extensions.sql`; เพิ่มคอลัมน์ `examination_seb_settings.quit_password`, ตาราง `examination_seb_grants`, trigger 3 ตัว และเอาบรรทัดที่ปฏิเสธการสอบ SEB ทุกครั้งออกจาก RPC `start_examination_session` ไม่แก้/ลบข้อมูลเดิม รันซ้ำได้)

การสอบที่ติ๊ก **ต้องใช้ Safe Exam Browser** ใช้งานได้จริงแล้ว (ก่อนหน้านี้เริ่มสอบไม่ได้เลย)

| ส่วน | รายละเอียด |
|---|---|
| อาจารย์ | หน้าการสอบ → การ์ด **Safe Exam Browser (SEB)**: ตั้ง **รหัสออก** (ไม่บังคับ) กดบันทึก แล้วกด **ดาวน์โหลดไฟล์ .seb** นำไฟล์ไปไว้ที่เครื่องในห้องแล็บ หรือให้นักศึกษากดปุ่ม **เปิดใน Safe Exam Browser** ในหน้าการสอบ (ลิงก์ `sebs://…` พร้อม token ลงชื่อ เพราะ SEB โหลดไฟล์โดยไม่มี cookie) เปลี่ยนรหัสออกแล้วต้องดาวน์โหลดไฟล์ใหม่ |
| ไฟล์ .seb | plist ไม่เข้ารหัส: `startURL` = หน้าการสอบ, `sendBrowserExamKey`, เต็มจอ, ล้าง cookie ตอนเปิด/ปิด, ไม่มีหน้าตั้งค่า, `quitURL` = `/seb/quit` (+ ยืนยันก่อนออก), `hashedQuitPassword` = SHA-256 ของรหัสออก (ไฟล์ไม่มีรหัสจริง) |
| การตรวจฝั่ง server | Config Key คำนวณจากเนื้อหาไฟล์ (SEB-JSON → SHA-256 ตาม [สเปก SEB](https://safeexambrowser.org/developer/seb-config-key.html); ทดสอบเทียบกับไฟล์ที่ SEB จริงสร้างแล้วได้ค่าตรงกัน) ทุก request ตรวจ `X-SafeExamBrowser-ConfigKeyHash` = SHA-256(URL + Config Key) โดย proxy ส่ง URL จริงต่อให้ใน header `x-exam-request-url` ถ้าไม่มี header (SEB บน macOS ส่ง header ใน fetch ไม่ได้) หน้าเว็บส่งค่าจาก JavaScript API `SafeExamBrowser.security.configKey` แทน ถ้าอาจารย์ใส่ **Browser Exam Key** ไว้ (ขั้นสูง) ต้องตรง `X-SafeExamBrowser-RequestHash` ด้วย |
| สิทธิ์ใน database | ผ่านการตรวจแล้ว server เขียน "SEB grant" 5 นาทีลง `examination_seb_grants` (service role เท่านั้น นักศึกษาอ่าน/เขียนไม่ได้) หน้าสอบต่ออายุทุก 1 นาที trigger บน `examination_sessions` ไม่ยอมสร้าง session ถ้าไม่มี grant (และตั้ง `seb_verified`) และ trigger บน `student_answers` / `submissions` ปฏิเสธการเขียนของนักศึกษา (`SEB_REQUIRED`) จึงบันทึก/ส่งคำตอบจากเบราว์เซอร์ปกติไม่ได้แม้เรียก API ตรง การรันโค้ดตรวจ grant ใน server action การตรวจ/ตรวจใหม่โดย service role และอาจารย์ไม่ถูกกระทบ |
| นักศึกษา | หน้าการสอบมีกล่องสีเหลือง **ต้องใช้ Safe Exam Browser** พร้อมปุ่มเปิดใน SEB / ดาวน์โหลดไฟล์ เปิดหน้าสอบจากเบราว์เซอร์ปกติจะเห็นหน้าจอ **ต้องเปิดการสอบใน Safe Exam Browser** แทนข้อสอบ ระหว่างสอบถ้า SEB หลุดจะมีแถบแดงแจ้ง และบันทึก `seb_check_failed` ในพฤติกรรมระหว่างสอบ ส่งข้อสอบแล้วใน SEB จะมีปุ่มแดง **ออกจาก Safe Exam Browser** |
| ข้อจำกัด | Config Key คำนวณได้จากไฟล์ .seb (ไฟล์ไม่ใช่ความลับ ตามการออกแบบของ SEB) คนที่ตั้งใจปลอม header ด้วยเครื่องมือพิเศษยังทำได้ ถ้าต้องการเข้มขึ้นให้ใส่ Browser Exam Key ของ SEB รุ่นที่ติดตั้งในห้องแล็บ; ลิงก์ `sebs://` ต้องใช้ HTTPS (บน Vercel ใช้ได้) ถ้าแก้ไฟล์ .seb เองด้วย SEB Config Tool ต้องใส่ Config Key ของไฟล์นั้นในช่องขั้นสูง |
| Tests | Unit เพิ่ม 12 (`tests/unit/seb.test.ts`) |

## 2. ความต้องการของระบบ

- Node.js 20.9+ (ทดสอบด้วย Node 22)
- Supabase project (ฟรีได้) — หรือ Docker สำหรับรัน Supabase แบบ local
- Judge0 (Phase 4): Judge0 CE บน RapidAPI (ง่ายที่สุด จ่ายตามใช้) หรือ self-host บน VM ของมหาวิทยาลัย — ดูหัวข้อ 4.1

## 3. ติดตั้งแบบ Local (แนะนำสำหรับพัฒนา)

```bash
npm install
npx supabase start          # ต้องมี Docker; จะแสดง URL และ keys
cp .env.example .env.local  # ใส่ค่า API_URL, PUBLISHABLE_KEY, SECRET_KEY จาก supabase start
npm run db:reset            # apply migrations ทั้งหมด
npm run seed:dev            # สร้าง test accounts + รายวิชาตัวอย่าง
npm run dev                 # http://localhost:3000
```

### Test accounts (DEVELOPMENT เท่านั้น — รหัสผ่าน `DevPass1234` ทุกบัญชี)

| Role | เข้าสู่ระบบด้วย | หมายเหตุ |
|---|---|---|
| admin | `admin@dev.exam.local` หรือ `ADM001` | |
| teacher | `teacher1@dev.exam.local` หรือ `T001` | เป็นเจ้าของรายวิชา CS101 |
| teacher | `teacher2@dev.exam.local` หรือ `T002` | ไม่มีรายวิชา (ใช้ทดสอบว่ามองไม่เห็นของคนอื่น) |
| student | `65000001` – `65000004` | ลงทะเบียน CS101 |
| student | `65000005` | ไม่ได้ลงทะเบียนวิชาใด |

`seed:dev` จะไม่ยอมรันกับ Supabase ที่ไม่ใช่ localhost (ต้องตั้ง `ALLOW_DEV_SEED=true` เอง) — **ห้ามรันกับ production**

## 4. ติดตั้งบน Supabase Cloud

1. สร้าง project ที่ <https://supabase.com/dashboard> (เลือก region ใกล้ที่สุด เช่น Singapore)
2. **Authentication → Sign In / Providers**
   - ปิด **Allow new users to sign up** (ผู้ใช้ทุกคนถูกสร้างโดย admin/อาจารย์เท่านั้น)
   - Email provider: เปิดไว้, ปิด **Confirm email** (บัญชีนักศึกษาใช้ email สังเคราะห์ที่ส่งเมลไม่ได้)
   - Minimum password length: 8
3. **Authentication → Rate Limits**: เพิ่ม *sign-ups and sign-ins* เป็นอย่างน้อย 300 ต่อ 5 นาที
   (login ทุกครั้งวิ่งผ่าน server ของ Vercel ทำให้ Supabase เห็น IP ของ Vercel ไม่กี่ตัว ถ้าใช้ค่า default 30 นักศึกษาทั้ง lab จะ login ไม่ได้ตอนเริ่มสอบ)
4. Apply migrations — เลือกวิธีใดวิธีหนึ่ง:
   - **CLI (แนะนำ):** `npx supabase login` → `npx supabase link --project-ref <ref>` → `npx supabase db push`
   - **SQL Editor:** เปิดไฟล์ใน `supabase/migrations/` แล้วรัน **ตามลำดับชื่อไฟล์** ทีละไฟล์
   - **อัปเกรดจาก Phase 1** (รัน migration 1–5 ไปแล้ว): รันเพิ่ม `20261211000100_course_exam_management.sql` แล้วตามด้วย `20261211000200_student_exam_session.sql`
   - **อัปเกรดจาก Phase 2** (รัน migration 1–6 ไปแล้ว): รันเพิ่ม `20261211000200_student_exam_session.sql` แล้วตามด้วย `20261211000300_judge0_grading.sql`
   - **อัปเกรดจาก Phase 3** (รัน migration 1–7 ไปแล้ว): รันเพิ่มเฉพาะ `20261211000300_judge0_grading.sql` ไฟล์เดียว
   - **เพิ่มโจทย์วัด logic** (รัน migration 1–8 ไปแล้ว): รันเพิ่ม `20261212000100_logic_questions.sql`
   - **เพิ่มโจทย์ปรนัย** (รัน migration 1–9 ไปแล้ว): รันเพิ่ม `20261212000200_multiple_choice_type.sql` แล้วตามด้วย `20261212000300_multiple_choice.sql` (ต้องรันแยกกันตามลำดับ)
   - ทุกไฟล์ migration ไม่แก้หรือลบข้อมูล และรันซ้ำได้
5. **Project Settings → API Keys**: คัดลอก Project URL, Publishable key, Secret key ใส่ `.env.local` (หรือ Vercel env)
6. **Data API settings**: ตรวจว่า exposed schemas เป็น `public` (และ `graphql_public`) เท่านั้น — **ห้ามเพิ่ม `private`**

### สร้าง Administrator คนแรก

วิธีที่ 1 — script (ต้องมี `.env.local` ที่ชี้ไป project นั้น):

```bash
npm run create-admin -- --email you@university.ac.th --name "ชื่อ นามสกุล" --staff-id A001
# script จะถามรหัสผ่าน (หรือตั้ง ADMIN_PASSWORD=... ก่อนรัน)
```

วิธีที่ 2 — ผ่าน Dashboard:
1. Authentication → Users → **Add user** → Create new user (ติ๊ก Auto Confirm)
2. SQL Editor รัน: `select private.bootstrap_admin('you@university.ac.th');`

หลังจากนั้นให้ admin สร้างผู้ใช้คนอื่นจากหน้า `/admin/users`

## 4.1 ตั้งค่า Judge0 (Phase 4)

แอปต้องการ Judge0 ที่ server ของ Vercel เรียกถึงได้ทาง HTTPS ตั้งค่าด้วย environment variables (ฝั่ง server เท่านั้น ห้ามขึ้นต้นด้วย `NEXT_PUBLIC_`):

| ตัวแปร | ค่า |
|---|---|
| `JUDGE0_URL` | URL ของ Judge0 เช่น `https://judge0.your-university.ac.th` หรือ `https://judge0-ce.p.rapidapi.com` |
| `JUDGE0_API_KEY` | token ของ Judge0 (self-host: ค่า `AUTHN_TOKEN`, RapidAPI: API key) |
| `JUDGE0_AUTH_HEADER` | (ไม่ต้องใส่ก็ได้) ชื่อ header ของ key: ค่าเริ่มต้น `X-Auth-Token`, ถ้า URL เป็น rapidapi.com ใช้ `X-RapidAPI-Key` ให้อัตโนมัติ |
| `JUDGE0_MAX_CPU_SECONDS` / `JUDGE0_MAX_WALL_SECONDS` / `JUDGE0_MAX_MEMORY_KB` | (ไม่บังคับ) เพดานที่ Judge0 ยอมรับ ค่าเริ่มต้น 15 / 20 / 512000 ตามค่า default ของ Judge0 ถ้าอาจารย์ตั้ง limit สูงกว่านี้ ระบบจะลดให้เท่าเพดาน |
| `JUDGE0_TIMEOUT_SECONDS` | (ไม่บังคับ) รอผลนานสุด ค่าเริ่มต้น 60 วินาที |

**ควรเลือกแบบไหน:** เริ่มด้วย **ทางเลือก A (RapidAPI)** ง่ายที่สุด ไม่ต้องดูแลเครื่อง ใช้เวลาตั้งค่า 10 นาที จ่ายตามจำนวนที่ใช้ ถ้าใช้สอบบ่อยหรือหลายวิชาจนค่าใช้จ่ายสูง ค่อยขอ VM จากฝ่าย IT ของมหาวิทยาลัยแล้วย้ายไป **ทางเลือก B (self-host)** โดยเปลี่ยนแค่ env 2 ตัว ไม่ต้องแก้โค้ด

**ประมาณการใช้งาน:** Judge0 นับ 1 submission ต่อ 1 test case ที่รัน: กด Run Code 1 ครั้ง = จำนวน test case ตัวอย่างของข้อนั้น, กด Submit 1 ครั้ง = จำนวน test case ทั้งหมดของข้อนั้น ตัวอย่าง นักศึกษา 40 คน × 5 ข้อ × (Run 10 ครั้ง × 3 ตัวอย่าง + Submit 2 ครั้ง × 10 test case) ≈ 10,000 submission ต่อการสอบ 1 ครั้ง

**ทางเลือก A — Judge0 CE บน RapidAPI (ง่ายที่สุด)**
1. สมัครบัญชีที่ <https://rapidapi.com> แล้วเปิด <https://rapidapi.com/judge0-official/api/judge0-ce>
2. แท็บ **Pricing** เลือกแผนแล้วกด **Subscribe** (ผูกบัตรเครดิต) ราคา ณ ปลายปี 2026: แผน Basic จ่ายตามจริงประมาณ US$0.0017 ต่อ submission (การสอบตามตัวอย่างข้างบน ≈ US$17), แผน Pro US$44.99/เดือน ได้ 2,000 submission/วัน (ไม่พอสำหรับวันสอบ 40 คน เกินแล้วคิดเพิ่ม) ตรวจราคาล่าสุดในหน้า Pricing ก่อนสมัคร
3. แท็บ **Endpoints** คัดลอกค่า `X-RapidAPI-Key`
4. ใน Vercel: Project → **Settings → Environment Variables** เพิ่ม `JUDGE0_URL` = `https://judge0-ce.p.rapidapi.com` และ `JUDGE0_API_KEY` = key ที่คัดลอกมา (เลือก Production) แล้ว **Deployments → … → Redeploy**

**ทางเลือก B — Self-host (ไม่มีค่าบริการต่อครั้ง เหมาะเมื่อใช้บ่อย)**
1. เตรียม VM Linux (Ubuntu 22.04, 4 vCPU / 8 GB RAM ขึ้นไป) ที่ใช้ **cgroup v1** (Judge0 1.13.1 ซึ่งยังเป็นรุ่นล่าสุด ไม่รองรับ cgroup v2: แก้ `/etc/default/grub` ให้มี `GRUB_CMDLINE_LINUX="systemd.unified_cgroup_hierarchy=0"` แล้ว `sudo update-grub && sudo reboot`)
2. ติดตั้ง Docker แล้วดาวน์โหลด `judge0-v1.13.1.zip` จาก <https://github.com/judge0/judge0/releases/tag/v1.13.1> แล้วแตกไฟล์ (ขั้นตอนเต็มอยู่ในหน้า release นั้น)
3. แก้ `judge0.conf`: ตั้ง `REDIS_PASSWORD`, `POSTGRES_PASSWORD` และ **`AUTHN_TOKEN=<สุ่มยาวๆ>`** (ถ้าไม่ตั้ง ใครก็ใช้ Judge0 ของเราได้) ถ้าเครื่องแรงพอเพิ่ม `COUNT=` (จำนวน worker) ได้
4. `docker compose up -d db redis` รอ 10 วินาที แล้ว `docker compose up -d`
5. ตั้ง HTTPS หน้า Judge0 (เช่น Caddy / Nginx + Let's Encrypt) ให้ Vercel เรียกได้ เปิดเฉพาะพอร์ต 443
6. ทดสอบ: `curl -H "X-Auth-Token: <token>" https://<judge0>/about` ต้องได้ `{"version":"1.13.1",...}`
7. ใส่ `JUDGE0_URL` และ `JUDGE0_API_KEY` (= `AUTHN_TOKEN`) ใน Vercel แล้ว Redeploy

**ตรวจว่าใช้งานได้:** เข้าสู่ระบบด้วยบัญชีผู้ดูแลระบบ → หน้าหลักมีการ์ด **ระบบรันโค้ด (Judge0)** แสดงว่าใช้ RapidAPI หรือ self-host กด **ทดสอบการเชื่อมต่อ** ระบบจะรันโปรแกรม Python สั้นๆ จริง 1 ครั้ง ถ้าไม่ผ่านจะบอกสาเหตุเป็นภาษาไทย (ยังไม่ได้ Redeploy, key ผิด/ยังไม่ Subscribe, โควตาหมด, URL ผิด, language id ไม่ตรง) อาจารย์ดูสถานะได้ที่หน้า **ผลการตรวจคำตอบ** ของการสอบ และลอง **ตัวอย่างมุมมองนักศึกษา** → **ตรวจทุก test case**

ค่าที่วางใน Vercel ถ้ามีช่องว่าง/ขึ้นบรรทัดใหม่/เครื่องหมายคำพูดติดมา หรือ URL ไม่มี `https://` ระบบตัดและเติมให้เอง

Language ID: Python 3 ใช้ id `71` (Judge0 CE) ถ้า Judge0 ของคุณใช้ id อื่น (ดู `GET /languages`) ให้แก้ `programming_languages.judge0_language_id` ใน SQL Editor

## 5. Database (supabase/migrations)

| ไฟล์ | เนื้อหา |
|---|---|
| `…0100_schema.sql` | enum types + ทุกตาราง + indexes + constraints |
| `…0200_functions_triggers.sql` | RLS helper functions (`private.*`, `SECURITY DEFINER`, `search_path=''`), triggers (profile จาก auth.users, updated_at, audit, server-side session deadline, answer revision), RPC `admin_update_user`, `check_rate_limit`, `write_audit_log`, `private.bootstrap_admin` |
| `…0300_rls_policies.sql` | GRANT ระดับ column + RLS policies ทุกตาราง |
| `…0400_reference_data.sql` | ภาษาโปรแกรม (Python 3 เปิด; C, C++, Java, Dart ปิดไว้) + system settings |
| `20261211000100_course_exam_management.sql` | **Phase 2**: policy รายวิชา (อาจารย์ที่ถูกถอดออกมองไม่เห็นอีก), trigger ตรวจสถานะ/ความพร้อมก่อนเผยแพร่, ล็อกโจทย์เมื่อมีคนเริ่มสอบ, RPC `reorder_exam_questions`, `duplicate_examination`, `examination_publish_problems`, `examination_is_locked` + grants (รวม `service_role`) |
| `20261211000200_student_exam_session.sql` | **Phase 3**: RPC `start_examination_session` (เริ่ม/กลับมาทำต่อ, ตรวจสิทธิ์และเวลาใน database, บันทึก activity log), `examination_server_time` (นาฬิกา database สำหรับตัวนับเวลา) + grants (รวม `service_role`) |
| `20261211000300_judge0_grading.sql` | **Phase 4**: RPC `examination_can_run` (ตรวจ session ก่อนรันโค้ด), `submit_answer` (สร้าง submission + บันทึกคำตอบ, กันส่งซ้อน), `record_submission_grading` (**service_role เท่านั้น**: บันทึกผลราย test case และคิดคะแนนใน database), `examination_submission_summary` (สิ่งที่นักศึกษาเห็น: ไม่มีคะแนนจนกว่าอาจารย์เปิด ไม่มี hidden test case) + grants (รวม `service_role`) |
| `20261212000100_logic_questions.sql` | โจทย์วัด logic: `question_type`, `content`, ตาราง `question_answer_keys` (อาจารย์เท่านั้น), คอลัมน์ `answer` / `logic_feedback`, ฟังก์ชันตรวจ `private.grade_logic_answer`, RPC `save_logic_answer`, `preview_logic_answer`, `regrade_logic_submission` (service_role), ปรับ `exam_publish_problems`, `examination_submission_summary`, `duplicate_examination` |
| `20261212000200_multiple_choice_type.sql` | เพิ่มค่า `multiple_choice` ใน enum `question_type` (แยกไฟล์เพราะ enum ใหม่ต้อง commit ก่อนใช้) |
| `20261212000300_multiple_choice.sql` | เพิ่มการตรวจโจทย์ปรนัยใน `private.grade_logic_answer` |
| `20261213000600_safe_exam_browser.sql` | Safe Exam Browser: `examination_seb_settings.quit_password`, ตาราง `examination_seb_grants` (service role เท่านั้น), `private.seb_grant_ok`, trigger `enforce_seb_grant` บน `student_answers` / `submissions`, `enforce_seb_on_session_start` บน `examination_sessions`, `start_examination_session` ไม่ปฏิเสธการสอบ SEB เองอีก |
| `…0500_service_role_grants.sql` | GRANT ตาราง/sequence ใน `public` ให้ `service_role` แบบ explicit (บาง Supabase project ไม่มี default privileges ทำให้เจอ "permission denied for table profiles") |

ตาราง: `profiles`, `courses`, `course_teachers`, `course_enrollments`, `programming_languages`, `system_settings`, `examinations`, `examination_seb_settings`, `examination_languages`, `examination_questions`, `test_cases`, `examination_sessions`, `student_answers`, `submissions`, `grading_results`, `exam_activity_logs`, `audit_logs` (+ `private.rate_limits`)

หลักการ security ที่ RLS บังคับ (ทุกข้อมี test ใน `tests/db/rls.test.ts`):

- `anon` ไม่มีสิทธิ์ใดๆ เลย
- role มาจาก `app_metadata` (แก้ได้เฉพาะ service role) — ผู้ใช้แก้ `user_metadata` เองไม่ทำให้ได้สิทธิ์เพิ่ม; ผู้ใช้แก้ได้แค่ `full_name`, `preferred_locale` ของตัวเอง
- นักศึกษาเห็นเฉพาะรายวิชาที่ลงทะเบียน, การสอบที่ publish แล้ว, โจทย์เมื่อถึงเวลาเริ่มสอบเท่านั้น, และ **test case แบบ public เท่านั้น** (hidden test case ไม่ออกจาก database ไปถึงนักศึกษาในทุกกรณี)
- SEB keys แยกตาราง (`examination_seb_settings`) นักศึกษาอ่านไม่ได้
- อาจารย์จัดการได้เฉพาะรายวิชาที่ได้รับมอบหมาย; admin จัดการได้ทุกอย่าง; มอบหมายอาจารย์ให้รายวิชาได้เฉพาะ admin
- session ของการสอบถูกสร้างโดย backend เท่านั้น, `deadline_at` คำนวณจากนาฬิกา database (ไม่เชื่อนาฬิกาเครื่องนักศึกษา)
- นักศึกษา auto-save คำตอบได้เฉพาะ session ของตัวเอง, ภาษาที่การสอบอนุญาต, ก่อน deadline และก่อนส่ง
- คะแนนอัตโนมัติ (`auto_score`) เขียนได้เฉพาะ backend; อาจารย์ใส่ได้เฉพาะ `manual_score` (≤ max) + review note; ทุกการเปลี่ยนคะแนนถูก audit
- นักศึกษาเห็นคะแนนเมื่ออาจารย์เปิด `show_scores_to_students` เท่านั้น และเห็นผล grading เฉพาะ public test case
- 1 คำถาม ส่ง final ได้ครั้งเดียว (unique index)
- user ที่ถูก suspend เสียสิทธิ์ทันที แม้ JWT ยังไม่หมดอายุ

## 6. Deploy บน Vercel

1. Push โค้ดขึ้น GitHub แล้ว Import project ใน Vercel (Framework: Next.js, ไม่ต้องตั้ง build command เพิ่ม)
2. Environment Variables (Production + Preview):
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SYNTHETIC_EMAIL_DOMAIN`, `NEXT_PUBLIC_APP_TIME_ZONE`, `JUDGE0_URL`, `JUDGE0_API_KEY` (หัวข้อ 4.1)
3. Supabase → Authentication → URL Configuration: ตั้ง **Site URL** เป็น URL ของ Vercel
4. Deploy แล้ว login ด้วย admin ที่สร้างไว้

**ห้าม** ใส่ `SUPABASE_SECRET_KEY` หรือ `JUDGE0_API_KEY` ในตัวแปรที่ขึ้นต้นด้วย `NEXT_PUBLIC_`

การตรวจคำตอบเกิดใน request ของ Server Action (หน้าทำข้อสอบตั้ง `maxDuration = 60` วินาที, หน้าตรวจใหม่ของอาจารย์ 300 วินาที) Vercel ที่เปิด Fluid compute (ค่าเริ่มต้น) รองรับทั้ง Hobby และ Pro

## 7. คำสั่งที่ใช้บ่อย

| คำสั่ง | ทำอะไร |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run lint` · `npm run typecheck` | ESLint · TypeScript |
| `npm test` | unit tests |
| `npm run test:db` | RLS / grants integration tests (ต้อง `supabase start` ก่อน; ข้ามอัตโนมัติถ้าไม่ใช่ localhost) |
| `npm run test:e2e` | browser smoke test Phase 1 (ต้องรัน app + seed ก่อน) |
| `npm run test:e2e:phase2` | browser test Phase 2: รายวิชา, นำเข้า Excel, การสอบ, โจทย์, test case (รันซ้ำได้) |
| `npm run test:e2e:phase3` | browser test Phase 3: เริ่มสอบ, Monaco, บันทึก/กลับมาทำต่อ, ตัวนับเวลา (รวมนาฬิกาเครื่องผิด), หมดเวลา, preview ของอาจารย์ (ต้องใช้ Supabase local + seed) |
| `npm run test:e2e:phase4` | browser test Phase 4: Run Code, input เอง, syntax error, TLE, Submit + คะแนน, hidden test case ไม่หลุดถึงเบราว์เซอร์, หน้าอาจารย์, ตรวจใหม่ (ต้องมี Judge0 ใน `JUDGE0_URL`; ตั้ง `E2E_JUDGE0_CONTAINER=<ชื่อ container>` เพื่อทดสอบกรณี Judge0 ล่มด้วย) |
| `npm run test:e2e:logic` | browser test โจทย์วัด logic: อาจารย์สร้าง 4 ประเภทผ่านฟอร์ม, ตรวจทดลองใน preview, นักศึกษาตอบแล้ว database ตรวจ, หน้าเฉลยของอาจารย์ (ต้องใช้ Supabase local + seed) |
| `npm run test:e2e:roster` | browser test นำเข้า CSV จาก reg, รหัสผ่าน รหัส@ชื่อ, บังคับเปลี่ยนรหัส, นำเข้าซ้ำ/ปรับชื่อ, อาจารย์รีเซ็ตรหัสผ่าน (ต้องใช้ Supabase local + seed) |
| `npm run loadtest -- setup\|run\|cleanup\|all` | จำลองนักศึกษา 80 คนสอบพร้อมกันผ่านเว็บจริง แล้วตรวจว่าคำตอบครบ (ใช้ข้อมูลทดสอบแยก ลบได้) — วิธีใช้กับระบบจริงดู [docs/load-test.md](docs/load-test.md) |
| `npm run db:reset` | ล้าง DB local แล้ว apply migrations ใหม่ |
| `npm run db:types` | generate `src/types/database.ts` จาก schema |
| `npm run seed:dev` · `npm run create-admin` | ข้อมูลทดสอบ · admin คนแรก |

## 8. โครงสร้างโปรเจกต์

```
src/
  proxy.ts                      # Next 16 "proxy" (เดิมคือ middleware): refresh session + redirect
  app/
    (auth)/login/               # หน้า login + form (useActionState)
    (app)/layout.tsx            # app shell: header, nav ตาม role, ภาษา, logout
    (app)/page.tsx              # "/" → redirect ไปหน้าของ role
    (app)/student|teacher|admin # dashboards (ข้อมูลจริงผ่าน RLS)
    (app)/admin/users/          # จัดการผู้ใช้
    (app)/account/              # โปรไฟล์ + เปลี่ยนรหัสผ่าน
    (exam)/student/take/[id]    # หน้าทำข้อสอบเต็มจอ (Phase 3)
    (exam)/teacher/preview/[id] # ตัวอย่างมุมมองนักศึกษาสำหรับอาจารย์
  lib/
    auth/dal.ts                 # getCurrentUser / requireRole / authorize (แหล่งความจริงเรื่องสิทธิ์)
    auth/roles.ts               # กฎ role → path, safe redirect (pure, unit-tested)
    auth/identifier.ts, login.ts# student ID / email → email สำหรับ Supabase Auth
    actions/                    # Server Actions: auth, users (admin), account
    supabase/                   # server / browser / admin(service role) / proxy clients
    validation/                 # Zod schemas
    rate-limit.ts, audit.ts     # rate limit + audit log ผ่าน Postgres
    i18n/                       # พจนานุกรม ไทย/อังกฤษ
  components/ui/                # Button, Field, Card, Badge, Alert
  components/exam/              # ExamWorkspace, CodeEditor (Monaco), Python completions + syntax underline
  lib/exam/                     # pure helpers: timer, drafts, python-lint (unit-tested), judge types, submission summary
  lib/judge0/                   # Judge0 client (batch + poll), grading pipeline, verdict/score rules (unit-tested)
  lib/actions/judge.ts          # Server Actions: runCode, submitAnswer, regrade
  components/exam/judge-panel   # ผลการรัน / สถานะการส่ง
  app/(app)/teacher/exams/[id]/submissions  # ผลการตรวจคำตอบ + ตรวจใหม่ (Phase 4)
  types/database.ts             # generated จาก Supabase
supabase/
  config.jsonc                  # ค่า Supabase local (ปิด signup, password ≥ 8)
  migrations/                   # SQL migrations
scripts/                        # create-admin, seed-dev
tests/unit, tests/db, tests/e2e
```

## 9. ข้อจำกัดที่ทราบ

- คะแนนมาจากการกด **Submit Answer** เท่านั้น ข้อที่บันทึกไว้แต่ไม่ได้ Submit ยังไม่ถูกตรวจ จนกว่า Phase 5 (ส่งอัตโนมัติเมื่อหมดเวลา) — ควรบอกนักศึกษาให้กด Submit ทุกข้อ
- การตรวจรอผลใน request เดียว (ปกติ 1–5 วินาที) ถ้า Judge0 ช้า/ล่ม submission จะอยู่ในสถานะ "ตรวจไม่สำเร็จ" ให้อาจารย์กด **ตรวจใหม่** ไม่มีการตรวจอัตโนมัติเบื้องหลัง
- ความเร็วตอนนักศึกษาทั้งห้องกด Submit พร้อมกันขึ้นกับจำนวน worker ของ Judge0 (Phase 8 จะทดสอบโหลด 30–50 คน)
- Memory Limit Exceeded: Judge0 ไม่มีสถานะแยก ระบบตัดสินจาก `MemoryError` หรือโปรแกรมถูก kill ที่ใช้หน่วยความจำ ≥ 95% ของ limit
- ถ้าอาจารย์เปิด "แสดงคะแนนให้นักศึกษา" ระหว่างสอบ นักศึกษาจะเห็นคะแนนและจำนวน hidden test case ที่ผ่านทันทีหลัง Submit (อาจใช้ลองผิดลองถูกได้) ปกติควรเปิดหลังสอบ
- การขีดเส้นใต้ข้อผิดพลาดใน editor เป็นการตรวจแบบง่ายในเบราว์เซอร์ ข้อผิดพลาดจริง (SyntaxError, traceback) ได้จาก Run Code
- ยังไม่มี auto-save เป็นระยะและการส่งอัตโนมัติเมื่อหมดเวลา (Phase 5) ตอนนี้บันทึกเมื่อกดบันทึก เปลี่ยนข้อ ออกจาก editor สลับแท็บ และก่อนหมดเวลา ถ้าเน็ตหลุดตอนบันทึกจะแสดง "บันทึกไม่สำเร็จ" ให้กดบันทึกอีกครั้ง
- Safe Exam Browser: ดูข้อจำกัดในหัวข้อ 1.10 (เช่น Config Key คำนวณได้จากไฟล์ .seb ถ้าต้องการเข้มขึ้นให้ใส่ Browser Exam Key)
- นำเข้านักศึกษาได้ครั้งละไม่เกิน 1,000 คน / 2 MB; ไฟล์ `.xls` แบบเก่าต้องบันทึกเป็น `.xlsx` ก่อน
- อาจารย์สร้างบัญชีนักศึกษาได้เฉพาะผ่านการนำเข้าเข้ารายวิชาของตน และแก้ชื่อ/รีเซ็ตรหัสผ่านนักศึกษาไม่ได้ (ให้ admin ทำที่ `/admin/users`)
- ลืมรหัสผ่าน: ให้ admin reset ใน `/admin/users` (นักศึกษาส่วนใหญ่ไม่มี email จริง จึงไม่ทำ reset ทาง email)
- Rate limit ตอน DB มีปัญหาจะ "fail open" (ไม่บล็อกนักศึกษาระหว่างสอบ) และ log error ไว้
- ยังไม่ได้ทดสอบกับ Supabase Cloud จริง (ทดสอบกับ Supabase local stack ที่ใช้ image เดียวกัน)
