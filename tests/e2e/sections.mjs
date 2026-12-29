/**
 * Browser test of class sections: two reg files (SEC_1, SEC_2) into one
 * course, filling in the section of a student already enrolled, filters on
 * the student list, scores, reg file and user list, and an examination for
 * one section only. Makes its own course and students, so it can be re-run.
 * Needs the app on BASE_URL, the dev seed (npm run seed:dev) and .env.local
 * pointing at the same LOCAL Supabase. Run: npm run test:e2e:sections
 */
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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

const run = String(Date.now()).slice(-5);
const code = `SEC${run}`;
const A = `68${run}1`; // section 1, already in the course without a section
const B = `68${run}2`; // section 1
const C = `68${run}3`; // section 2
const dir = mkdtempSync(join(tmpdir(), 'sections-'));
const regFile = (section, lines) => {
  const path = join(dir, `2569_2_${code}_SEC_${section}.csv`);
  writeFileSync(path, ['STUDENT_CODE,NAME_TH,NAME_EN', ...lines].join('\n') + '\n');
  return path;
};

const teacher = must(await db.from('profiles').select('id').eq('staff_id', 'T001').single());
const courseId = crypto.randomUUID();
must(await db.from('courses').insert({ id: courseId, code, name: 'ทดสอบหมู่เรียน', academic_year: 2569, semester: 2, created_by: teacher.id }));
must(await db.from('course_teachers').upsert({ course_id: courseId, teacher_id: teacher.id, role: 'owner' }, { onConflict: 'course_id,teacher_id' }));
const { data: made, error: madeError } = await db.auth.admin.createUser({
  email: `${A}@students.exam.local`, password: 'DevPass1234', email_confirm: true,
  app_metadata: { role: 'student', student_id: A }, user_metadata: { full_name: 'นายหนึ่ง ทดสอบ' },
});
if (madeError) throw new Error(madeError.message);
must(await db.from('course_enrollments').insert({ course_id: courseId, student_id: made.user.id }));

const sections = async () => {
  const rows = must(await db.from('course_enrollments').select('section, student:profiles!course_enrollments_student_id_fkey (student_id)').eq('course_id', courseId));
  return Object.fromEntries(rows.map((r) => [r.student.student_id, r.section]));
};
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

const browser = await chromium.launch();
const newPage = async (id, pw = 'DevPass1234') => {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true })).newPage();
  await page.goto(BASE + '/login');
  await page.fill('#identifier', id);
  await page.fill('#password', pw);
  await page.click('form:has(#identifier) button[type=submit]');
  await page.waitForURL(/\/(teacher|student|admin)$/);
  const toThai = page.locator('header button:has-text("ภาษาไทย")');
  if (await toThai.count()) await toThai.click();
  await page.waitForSelector('header button:has-text("English")');
  return page;
};
const shot = async (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
const main = (page) => page.locator('main').innerText();

try {
  const page = await newPage('T001');
  const courseUrl = `${BASE}/teacher/courses/${courseId}`;

  // ------------------------------------------------------------ import
  const importFile = async (path, before = async () => {}) => {
    await page.goto(courseUrl + '/import');
    await page.setInputFiles('#import-file', path);
    await before();
    await page.click('button:has-text("ตรวจสอบไฟล์")');
    await page.waitForSelector('text=ผลการตรวจสอบไฟล์');
    return main(page);
  };
  const confirm = async () => {
    await page.click('button:has-text("ยืนยันนำเข้า")');
    await page.waitForSelector('text=ผลการนำเข้า');
  };
  const file1 = regFile(1, [`${A},นายหนึ่ง ทดสอบ,Mr. NUENG THOTSOP`, `${B},นางสาวสอง ทดสอบ,Miss SONG THOTSOP`]);
  let text = await importFile(file1);
  check('section is filled in from the file name', (await page.inputValue('#import-section')) === '1');
  check('student already in the course gets a section', text.includes('ปรับหมู่เรียน: 1') && text.includes('หมู่ 1'), text);
  await shot(page, 'import-section');
  await page.fill('#import-section', '9');
  check('changing the section asks for a new check', (await main(page)).includes('อีกครั้งก่อนยืนยัน') && (await page.locator('button:has-text("ยืนยันนำเข้า")').count()) === 0);
  await page.fill('#import-section', '1');
  await confirm();
  await importFile(regFile(2, [`${C},นายสาม ทดสอบ,Mr. SAM THOTSOP`]));
  await confirm();
  check('both files are in one course', same(await sections(), { [A]: '1', [B]: '1', [C]: '2' }), JSON.stringify(await sections()));

  text = await importFile(file1);
  check('importing the same file again changes nothing', text.includes('ไม่มีรายการที่ต้องนำเข้า'), text);
  text = await importFile(regFile(2, [`${B},นางสาวสอง ทดสอบ,Miss SONG THOTSOP`]));
  check('a move between sections is shown', text.includes('ย้ายจากหมู่ 1 ไปหมู่ 2'), text);
  text = await importFile(file1, () => page.fill('#import-section', ''));
  check('no section: stored sections are kept', text.includes('ไม่มีรายการที่ต้องนำเข้า'), text);

  // ------------------------------------------------------------ students
  await page.goto(courseUrl + '?tab=students');
  const cells = async () => (await page.getByTestId('student-section').allInnerTexts()).join();
  check('student list shows sections', (await cells()) === '1,1,2', await cells());
  await shot(page, 'students-sections');
  await page.getByTestId('section-filter').getByText('หมู่ 2 (1)').click();
  await page.waitForURL('**section=2**');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=student-section]').length === 1);
  check('filter keeps one section', (await cells()) === '2', await cells());
  await page.getByTestId('bulk-select-all').check();
  await page.getByTestId('bulk-section').click();
  await page.fill('#bulk-section-value', '3');
  await page.getByTestId('bulk-yes').click();
  await page.getByText('บันทึกหมู่เรียนแล้ว 1 คน').waitFor();
  check('section set by hand, others untouched', same(await sections(), { [A]: '1', [B]: '1', [C]: '3' }), JSON.stringify(await sections()));
  must(await db.from('course_enrollments').update({ section: '2' }).eq('course_id', courseId).eq('section', '3'));

  // ------------------------------------------------------------ examination for section 1
  await page.goto(`${BASE}/teacher/exams/new?course=${courseId}`);
  await page.fill('#title', `สอบหมู่ 1 ${run}`);
  await page.getByLabel('เฉพาะหมู่ที่เลือก').check();
  await page.click('main form button[type=submit]');
  await page.getByText('เลือกอย่างน้อย 1 หมู่').waitFor();
  check('"only chosen sections" needs a section', true);
  await page.getByLabel('หมู่ 1 (2 คน)').check();
  await page.getByTestId('exam-audience').scrollIntoViewIfNeeded();
  await shot(page, 'exam-audience');
  await page.click('main form button[type=submit]');
  await page.waitForURL(/\/teacher\/exams\/[0-9a-f-]{36}$/);
  const exam1 = page.url().split('/').pop();
  check('examination shows its sections', (await page.locator('h1').innerText()).includes('เฉพาะหมู่ 1'));
  check('saved for section 1 only', must(await db.from('examinations').select('sections').eq('id', exam1).single()).sections?.join() === '1');
  await page.getByLabel('ทุกหมู่ในรายวิชา').check();
  await page.click('button:has-text("บันทึกการตั้งค่า")');
  await page.getByText('บันทึกการตั้งค่าเรียบร้อย').waitFor();
  check('can be opened to all sections', must(await db.from('examinations').select('sections').eq('id', exam1).single()).sections === null);
  must(await db.from('examinations').update({ sections: ['1'] }).eq('id', exam1));

  // One essay each, published now; section 2 has its own examination.
  const exam2 = crypto.randomUUID();
  must(await db.from('examinations').insert({ id: exam2, course_id: courseId, title: `สอบหมู่ 2 ${run}`, sections: ['2'], start_at: iso(-5), end_at: iso(60), created_by: teacher.id }));
  const ids = Object.fromEntries(must(await db.from('profiles').select('id, student_id').in('student_id', [A, B, C])).map((p) => [p.student_id, p.id]));
  for (const [examId, max, who, score] of [[exam1, 10, A, 8], [exam2, 20, C, 10]]) {
    const q = crypto.randomUUID();
    must(await db.from('examination_questions').insert({ id: q, examination_id: examId, position: 1, title: 'อธิบาย', description: 'อธิบาย', max_score: max, question_type: 'essay', content: { max_length: 2000 } }));
    must(await db.from('question_answer_keys').insert({ question_id: q, answer_key: { guide: '' } }));
    must(await db.from('examinations').update({ start_at: iso(-5), end_at: iso(60) }).eq('id', examId));
    must(await db.from('examinations').update({ status: 'published' }).eq('id', examId));
    const s = must(await db.from('examination_sessions').insert({ examination_id: examId, student_id: ids[who], deadline_at: iso(60), status: 'submitted' }).select('id').single());
    must(await db.from('submissions').insert({ session_id: s.id, question_id: q, status: 'graded', is_final: true, max_score: max, manual_score: score, answer: { text: 'x' }, source_code: '' }));
  }

  // ------------------------------------------------------------ scores and reg file
  await page.goto(`${courseUrl}?tab=scores&scale=20`);
  text = await main(page);
  check('all sections: note about separate files', text.includes('ถ้าต้องการไฟล์แยกหมู่'), text);
  const csv = async () => {
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-reg').click()]);
    const path = join(dir, d.suggestedFilename());
    await d.saveAs(path);
    return [d.suggestedFilename(), readFileSync(path, 'utf8')];
  };
  const [, all] = await csv();
  check("other section's exam does not lower the score", all === `student_code,score\r\n${A},16\r\n${B},0\r\n${C},10\r\n`, all);
  await shot(page, 'scores-all');
  await page.getByTestId('section-filter').getByText('หมู่ 1 (2)').click();
  await page.waitForURL('**section=1**');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=score-row]').length === 2);
  const [name, one] = await csv();
  check('reg file of one section', name === `reg_score_${code}_2569-2_SEC_1.csv` && one === `student_code,score\r\n${A},16\r\n${B},0\r\n`, name + one);
  await shot(page, 'scores-section-1');
  await page.click('button:has-text("แสดงคะแนน")');
  await page.waitForURL('**chosen=1**');
  check('applying options keeps the section', page.url().includes('section=1') && (await page.getByTestId('score-row').count()) === 2, page.url());

  for (const [path, row] of [['submissions', 'submission-row'], ['monitor', 'monitor-row']]) {
    await page.goto(`${BASE}/teacher/exams/${exam1}/${path}?section=1`);
    const n1 = await page.getByTestId(row).count();
    await page.goto(`${BASE}/teacher/exams/${exam1}/${path}?section=2`);
    check(`${path} page filters by section`, n1 === 1 && (await page.getByTestId(row).count()) === 0);
  }

  // ------------------------------------------------------------ students see only their own
  must(await db.auth.admin.updateUserById(ids[C], { password: 'DevPass1234' }));
  must(await db.from('examination_sessions').delete().eq('examination_id', exam2));
  for (const [id, own, other] of [[A, 'สอบหมู่ 1', 'สอบหมู่ 2'], [C, 'สอบหมู่ 2', 'สอบหมู่ 1']]) {
    const student = await newPage(id);
    const seen = await main(student);
    check(`student in ${own} sees only that examination`, seen.includes(own) && !seen.includes(other), seen);
    if (id === C) {
      const res = await student.goto(`${BASE}/student/exams/${exam1}`);
      check('link to the other section\'s examination does not open', res.status() === 404 || !(await student.content()).includes(`สอบหมู่ 1 ${run}`), String(res.status()));
    }
  }

  // ------------------------------------------------------------ administrator
  const admin = await newPage('ADM001');
  const found = async (value, q = '') => {
    await admin.goto(`${BASE}/admin/users`);
    if (q) await admin.fill('#q', q);
    await admin.selectOption('#course-filter', value);
    await admin.click('form[role=search] button[type=submit]');
    await admin.waitForURL('**course=**');
    return main(admin);
  };
  text = await found(courseId);
  check('admin: everyone in the course, with course and section', [A, B, C].every((x) => text.includes(x)) && text.includes(`${code} (2/2569) หมู่ 1`), text);
  await shot(admin, 'users-course');
  text = await found(`${courseId}:2`);
  check('admin: one section', text.includes(C) && !text.includes(A) && !text.includes(B), text);
  text = await found('none', run);
  check('admin: students of a course are not in "no course"', ![A, B, C].some((x) => text.includes(x)), text);
  must(await db.from('course_enrollments').update({ status: 'dropped' }).eq('student_id', ids[B]));
  text = await found('none', run);
  check('admin: a dropped student is in "no course"', text.includes(B) && !text.includes(A), text);
} catch (e) {
  check('no unexpected error', false, e.stack);
} finally {
  await browser.close();
  await db.from('examinations').delete().eq('course_id', courseId);
  await db.from('courses').delete().eq('id', courseId);
  for (const p of (await db.from('profiles').select('id').in('student_id', [A, B, C])).data ?? []) await db.auth.admin.deleteUser(p.id);
}
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
