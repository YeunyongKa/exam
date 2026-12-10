# Online Programming Examination System

ระบบสอบเขียนโปรแกรมออนไลน์สำหรับนักศึกษาปริญญาตรี
Next.js (App Router) · TypeScript · Tailwind CSS · Supabase (Postgres + Auth) · Zod · Lucide

> **สถานะ: Phase 1 เสร็จแล้ว** (project initialization, authentication, database, role management)
> Phase 2–8 (course/exam management, Monaco editor, Judge0, auto-save/timer, anti-cheating/SEB, reports, load testing) ยังไม่ได้ทำ แต่ database schema รองรับไว้ครบแล้ว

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
| `npm run test:e2e` | browser smoke test (ต้องรัน app + seed ก่อน) |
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
  types/database.ts             # generated จาก Supabase
supabase/
  config.jsonc                  # ค่า Supabase local (ปิด signup, password ≥ 8)
  migrations/                   # SQL migrations
scripts/                        # create-admin, seed-dev
tests/unit, tests/db, tests/e2e
```

## 9. ข้อจำกัดที่ทราบ (Phase 1)

- ยังไม่มีหน้าสร้าง/แก้รายวิชาและการสอบ (Phase 2) — dashboard ของอาจารย์แสดงข้อมูลจริงจาก DB แต่ยังเป็นแบบอ่านอย่างเดียว
- ลืมรหัสผ่าน: ให้ admin reset ใน `/admin/users` (นักศึกษาส่วนใหญ่ไม่มี email จริง จึงไม่ทำ reset ทาง email)
- อาจารย์ที่สร้างรายวิชาแล้วถูก admin ถอดออก ยังอ่านข้อมูลรายวิชานั้นได้ (แต่แก้ไขไม่ได้) เพราะ policy อนุญาตให้ผู้สร้างอ่าน — จะทบทวนใน Phase 2
- Rate limit ตอน DB มีปัญหาจะ "fail open" (ไม่บล็อกนักศึกษาระหว่างสอบ) และ log error ไว้
- ยังไม่ได้ทดสอบกับ Supabase Cloud จริง (ทดสอบกับ Supabase local stack ที่ใช้ image เดียวกัน)
