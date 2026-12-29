/**
 * Browser test of dropping, re-enrolling and removing many or all students of
 * a course. Makes its own course with the five seeded students, so it can be
 * re-run. Needs the app on BASE_URL, the dev seed (npm run seed:dev) and
 * .env.local pointing at the same LOCAL Supabase.
 * Run: npm run test:e2e:bulk-drop
 */
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

process.loadEnvFile('.env.local');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const SHOTS = process.env.E2E_SCREENSHOTS || '';
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${ok ? '' : extra}`);

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error('This E2E only runs against a local Supabase');
const db = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const must = ({ data, error }) => {
  if (error) throw new Error(error.message);
  return data;
};
const iso = (m) => new Date(Date.now() + m * 60_000).toISOString();

const SIDS = [1, 2, 3, 4, 5].map((n) => `6500000${n}`);
const teacher = must(await db.from('profiles').select('id').eq('staff_id', 'T001').single());
const students = must(await db.from('profiles').select('id, student_id').in('student_id', SIDS).order('student_id'));
const courseId = crypto.randomUUID();
const examId = crypto.randomUUID();
const code = `BD${String(Date.now()).slice(-6)}`;
must(await db.from('courses').insert({
  id: courseId, code, name: 'ทดสอบถอนหลายคน', academic_year: 2569, semester: 2, created_by: teacher.id,
}));
must(await db.from('course_teachers').upsert({ course_id: courseId, teacher_id: teacher.id, role: 'owner' }, { onConflict: 'course_id,teacher_id' }));
must(await db.from('course_enrollments').insert(students.map((s) => ({ course_id: courseId, student_id: s.id }))));
// Student 1 is in an examination right now.
must(await db.from('examinations').insert({
  id: examId, course_id: courseId, title: 'Bulk drop E2E', start_at: iso(-5), end_at: iso(60), created_by: teacher.id,
}));
must(await db.from('examination_sessions').insert({ examination_id: examId, student_id: students[0].id, deadline_at: iso(60) }));

const statuses = async () =>
  must(await db.from('course_enrollments').select('status').eq('course_id', courseId)).map((r) => r.status).sort().join();

const made = {};
const browser = await chromium.launch();
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
  await page.goto(BASE + '/login');
  await page.fill('#identifier', 'T001');
  await page.fill('#password', 'DevPass1234');
  await page.click('form:has(#identifier) button[type=submit]');
  await page.waitForURL('**/teacher');
  const toThai = page.locator('header button:has-text("ภาษาไทย")');
  if (await toThai.count()) await toThai.click();
  await page.waitForSelector('header button:has-text("English")');

  await page.goto(`${BASE}/teacher/courses/${courseId}?tab=students`);
  const bar = page.getByTestId('bulk-enrollments');
  const all = page.getByTestId('bulk-select-all');
  const confirmBox = page.getByTestId('bulk-confirm');
  const tick = (sid) => page.getByLabel(`เลือก ${sid}`, { exact: true }).check();
  check('no actions before anyone is ticked', (await page.getByTestId('bulk-drop').count()) === 0);

  // ---------------------------------------------------- some students
  await tick(SIDS[0]);
  await tick(SIDS[1]);
  check('counts the ticked students', (await bar.innerText()).includes('เลือกแล้ว 2 คน'));
  await page.getByTestId('bulk-drop').click();
  const asked = await confirmBox.innerText();
  check('asks with the number of students', asked.includes('ถอนนักศึกษา 2 คน'), asked);
  check('warns about the student in an examination', asked.includes('มี 1 คนกำลังสอบอยู่'), asked);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bulk-drop-confirm.png` });
  await confirmBox.getByText('ยกเลิก').click();
  check('cancel changes nothing', (await statuses()) === 'active,active,active,active,active', await statuses());
  await page.getByTestId('bulk-drop').click();
  await page.getByTestId('bulk-yes').click();
  await bar.getByText('ถอนนักศึกษาแล้ว 2 คน').waitFor();
  check('only the two are dropped', (await statuses()) === 'active,active,active,dropped,dropped', await statuses());

  // ---------------------------------------------------- everyone
  await all.check();
  await page.getByTestId('bulk-drop').click();
  check('all: counts only students still enrolled', (await confirmBox.innerText()).includes('ถอนนักศึกษา 3 คน'));
  await page.getByTestId('bulk-yes').click();
  await bar.getByText('ถอนนักศึกษาแล้ว 3 คน').waitFor();
  check('everyone is dropped', !(await statuses()).includes('active'), await statuses());

  await all.check();
  await page.getByTestId('bulk-reactivate').click();
  await bar.getByText('คืนสถานะแล้ว 5 คน').waitFor();
  check('everyone is back', !(await statuses()).includes('dropped'), await statuses());

  // ---------------------------------------------------- search, then all found
  await all.check();
  await page.fill('#q', SIDS[4]);
  await page.press('#q', 'Enter');
  await page.waitForURL('**q=65000005**');
  await bar.getByText('เลือกทั้งหมดที่ค้นพบ (1 คน)').waitFor();
  await all.check();
  await page.getByTestId('bulk-remove').click();
  check('search: only the students found are affected', (await confirmBox.innerText()).includes('ลบนักศึกษา 1 คน'));
  await page.getByTestId('bulk-yes').click();
  await bar.getByText('ลบนักศึกษาออกจากรายวิชาแล้ว 1 คน').waitFor();
  check('one enrolment removed', (await statuses()) === 'active,active,active,active', await statuses());

  // ---------------------------------------------------- remove everyone
  await page.goto(`${BASE}/teacher/courses/${courseId}?tab=students`);
  await all.check();
  await page.getByTestId('bulk-remove').click();
  await page.getByTestId('bulk-yes').click();
  await bar.getByText('ลบนักศึกษาออกจากรายวิชาแล้ว 4 คน').waitFor();
  check('the course is empty', (await statuses()) === '', await statuses());
  const kept = must(await db.from('profiles').select('is_active').in('student_id', SIDS));
  check('accounts are kept', kept.length === 5 && kept.every((p) => p.is_active));
  const sessions = must(await db.from('examination_sessions').select('id').eq('examination_id', examId));
  check('exam work is kept', sessions.length === 1);

  // ---------------------------------------------------- delete accounts
  // Made-up students: one plain, one also in another course, one with exam work.
  for (const [i, kind] of ['plain', 'elsewhere', 'work'].entries()) {
    const { data, error } = await db.auth.admin.createUser({
      email: `${code}-${kind}@students.exam.local`.toLowerCase(), password: 'DevPass1234', email_confirm: true,
      app_metadata: { role: 'student', student_id: `${code}${i}` }, user_metadata: { full_name: `ลบ ${kind}` },
    });
    if (error) throw new Error(error.message);
    made[kind] = data.user.id;
  }
  const enroll = (ids) => db.from('course_enrollments').insert(ids.map((id) => ({ course_id: courseId, student_id: id })));
  must(await enroll(Object.values(made)));
  const cs101 = must(await db.from('courses').select('id').eq('code', 'CS101').single());
  must(await db.from('course_enrollments').insert({ course_id: cs101.id, student_id: made.elsewhere }));
  must(await db.from('examination_sessions').insert({ examination_id: examId, student_id: made.work, deadline_at: iso(60) }));
  const left = async () =>
    must(await db.from('profiles').select('id').in('id', Object.values(made))).map((p) => Object.keys(made).find((k) => made[k] === p.id)).sort().join();

  await page.reload();
  await all.check();
  await page.getByTestId('bulk-delete').click();
  check('delete is blocked while someone is in an examination',
    (await confirmBox.innerText()).includes('มี 1 คนกำลังสอบอยู่') && (await page.getByTestId('bulk-yes').count()) === 0);
  must(await db.from('examination_sessions').update({ status: 'submitted' }).eq('student_id', made.work));
  await page.reload();
  await all.check();
  await page.getByTestId('bulk-delete').click();
  const del = await confirmBox.innerText();
  check('delete: says what is deleted and kept', del.includes('ลบบัญชีนักศึกษา 1 คน') && del.includes('รายวิชาอื่น') && del.includes('มีคำตอบหรือคะแนนสอบ'), del);
  check('delete needs the course code', await page.getByTestId('bulk-yes').isDisabled());
  await page.getByTestId('bulk-include-work').check();
  check('ticking includes the student with exam work', (await confirmBox.innerText()).includes('ลบบัญชีนักศึกษา 2 คน'));
  await page.getByTestId('bulk-include-work').uncheck();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bulk-delete-confirm.png` });
  await page.fill('#bulk-delete-code', code);
  await page.getByTestId('bulk-yes').click();
  await bar.getByText('ลบบัญชีออกจากระบบแล้ว 1 คน').waitFor();
  check('only the unused account is deleted', (await left()) === 'elsewhere,work', await left());
  check('everyone left the course', (await statuses()) === '', await statuses());
  must(await enroll([made.work]));
  await page.reload();
  await all.check();
  await page.getByTestId('bulk-delete').click();
  await page.getByTestId('bulk-include-work').check();
  await page.fill('#bulk-delete-code', code);
  await page.getByTestId('bulk-yes').click();
  await bar.getByText('ลบบัญชีออกจากระบบแล้ว 1 คน').waitFor();
  check('account with exam work is deleted when ticked', (await left()) === 'elsewhere', await left());
} catch (e) {
  check('no unexpected error', false, e.message);
} finally {
  await browser.close();
  for (const id of Object.values(made)) await db.auth.admin.deleteUser(id);
  await db.from('examinations').delete().eq('id', examId);
  await db.from('courses').delete().eq('id', courseId);
}
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
