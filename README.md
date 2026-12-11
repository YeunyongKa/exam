# Online Programming Examination System

ระบบสอบเขียนโปรแกรมออนไลน์สำหรับนักศึกษาปริญญาตรี
Next.js (App Router) · TypeScript · Tailwind CSS · Supabase (Postgres + Auth) · Zod · Lucide

> **สถานะ: Phase 1–3 เสร็จแล้ว** (Phase 1: project initialization, authentication, database, role management · Phase 2: course and examination management · Phase 3: student examination interface and Monaco Editor)
> Phase 4–8 (Judge0, auto-save/timer/submission, anti-cheating/SEB, reports, load testing) ยังไม่ได้ทำ แต่ database schema รองรับไว้ครบแล้ว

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

## 2. ความต้องการของระบบ

- Node.js 20.9+ (ทดสอบด้วย Node 22)
- Supabase project (ฟรีได้) — หรือ Docker สำหรับรัน Supabase แบบ local
- (Phase 4) Judge0 instance หรือ API key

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
   - **อัปเกรดจาก Phase 2** (รัน migration 1–6 ไปแล้ว): รันเพิ่มเฉพาะ `20261211000200_student_exam_session.sql` ไฟล์เดียว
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

## 5. Database (supabase/migrations)

| ไฟล์ | เนื้อหา |
|---|---|
| `…0100_schema.sql` | enum types + ทุกตาราง + indexes + constraints |
| `…0200_functions_triggers.sql` | RLS helper functions (`private.*`, `SECURITY DEFINER`, `search_path=''`), triggers (profile จาก auth.users, updated_at, audit, server-side session deadline, answer revision), RPC `admin_update_user`, `check_rate_limit`, `write_audit_log`, `private.bootstrap_admin` |
| `…0300_rls_policies.sql` | GRANT ระดับ column + RLS policies ทุกตาราง |
| `…0400_reference_data.sql` | ภาษาโปรแกรม (Python 3 เปิด; C, C++, Java, Dart ปิดไว้) + system settings |
| `20261211000100_course_exam_management.sql` | **Phase 2**: policy รายวิชา (อาจารย์ที่ถูกถอดออกมองไม่เห็นอีก), trigger ตรวจสถานะ/ความพร้อมก่อนเผยแพร่, ล็อกโจทย์เมื่อมีคนเริ่มสอบ, RPC `reorder_exam_questions`, `duplicate_examination`, `examination_publish_problems`, `examination_is_locked` + grants (รวม `service_role`) |
| `20261211000200_student_exam_session.sql` | **Phase 3**: RPC `start_examination_session` (เริ่ม/กลับมาทำต่อ, ตรวจสิทธิ์และเวลาใน database, บันทึก activity log), `examination_server_time` (นาฬิกา database สำหรับตัวนับเวลา) + grants (รวม `service_role`) |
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
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SYNTHETIC_EMAIL_DOMAIN`, `NEXT_PUBLIC_APP_TIME_ZONE`
3. Supabase → Authentication → URL Configuration: ตั้ง **Site URL** เป็น URL ของ Vercel
4. Deploy แล้ว login ด้วย admin ที่สร้างไว้

**ห้าม** ใส่ `SUPABASE_SECRET_KEY` ในตัวแปรที่ขึ้นต้นด้วย `NEXT_PUBLIC_`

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
  lib/exam/                     # pure helpers: timer, drafts, python-lint (unit-tested)
  types/database.ts             # generated จาก Supabase
supabase/
  config.jsonc                  # ค่า Supabase local (ปิด signup, password ≥ 8)
  migrations/                   # SQL migrations
scripts/                        # create-admin, seed-dev
tests/unit, tests/db, tests/e2e
```

## 9. ข้อจำกัดที่ทราบ

- ยังไม่มีการรันโค้ด/ส่งคำตอบ/ตรวจคะแนน (Phase 4–5) นักศึกษาเขียนและบันทึกโค้ดได้แล้ว
- การขีดเส้นใต้ข้อผิดพลาดใน editor เป็นการตรวจแบบง่ายในเบราว์เซอร์ (วงเล็บ, string, `:`, indentation) ไม่ใช่ Python interpreter จริง ข้อผิดพลาดจริงจะมาจาก Judge0 ใน Phase 4
- ยังไม่มี auto-save เป็นระยะและการส่งอัตโนมัติเมื่อหมดเวลา (Phase 5) ตอนนี้บันทึกเมื่อกดบันทึก เปลี่ยนข้อ ออกจาก editor สลับแท็บ และก่อนหมดเวลา ถ้าเน็ตหลุดตอนบันทึกจะแสดง "บันทึกไม่สำเร็จ" ให้กดบันทึกอีกครั้ง
- การสอบที่ติ๊ก "ต้องใช้ Safe Exam Browser" ยังเริ่มสอบไม่ได้ (รอ Phase 6)
- การตั้งค่า SEB keys ยังไม่มีหน้าจอ (Phase 6) แต่ติ๊ก "ต้องใช้ Safe Exam Browser" ได้แล้ว
- นำเข้านักศึกษาได้ครั้งละไม่เกิน 1,000 คน / 2 MB; ไฟล์ `.xls` แบบเก่าต้องบันทึกเป็น `.xlsx` ก่อน
- อาจารย์สร้างบัญชีนักศึกษาได้เฉพาะผ่านการนำเข้าเข้ารายวิชาของตน และแก้ชื่อ/รีเซ็ตรหัสผ่านนักศึกษาไม่ได้ (ให้ admin ทำที่ `/admin/users`)
- ลืมรหัสผ่าน: ให้ admin reset ใน `/admin/users` (นักศึกษาส่วนใหญ่ไม่มี email จริง จึงไม่ทำ reset ทาง email)
- Rate limit ตอน DB มีปัญหาจะ "fail open" (ไม่บล็อกนักศึกษาระหว่างสอบ) และ log error ไว้
- ยังไม่ได้ทดสอบกับ Supabase Cloud จริง (ทดสอบกับ Supabase local stack ที่ใช้ image เดียวกัน)
