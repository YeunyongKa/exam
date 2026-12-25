/**
 * Browser test of permanently deleting an archived examination that a
 * student has started: close, archive, type the title, delete.
 * Needs the app running on BASE_URL, the dev seed loaded (npm run seed:dev)
 * and .env.local pointing at the same LOCAL Supabase.
 * Run: npm run test:e2e:delete-exam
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
const must = ({ error }) => {
  if (error) throw new Error(error.message);
};

const { data: course } = await db.from('courses').select('id').eq('code', 'CS101').single();
const { data: teacher } = await db.from('profiles').select('id').eq('staff_id', 'T001').single();
const { data: student } = await db.from('profiles').select('id').eq('student_id', '65000001').single();
const examId = crypto.randomUUID();
const title = `Delete E2E ${String(Date.now()).slice(-5)}`;
const iso = (m) => new Date(Date.now() + m * 60_000).toISOString();
must(await db.from('examinations').insert({
  id: examId, course_id: course.id, title, start_at: iso(-5), end_at: iso(60), created_by: teacher.id,
}));
must(await db.from('examination_languages').insert({ examination_id: examId, language_key: 'python3' }));
const qid = crypto.randomUUID();
must(await db.from('examination_questions').insert({
  id: qid, examination_id: examId, position: 1, title: 'Echo', max_score: 10, description: 'print 1',
}));
must(await db.from('test_cases').insert({ question_id: qid, position: 1, input: '', expected_output: '1' }));
must(await db.from('examinations').update({ status: 'published' }).eq('id', examId));
must(await db.from('examination_sessions').insert({ examination_id: examId, student_id: student.id, deadline_at: iso(60) }));

const browser = await chromium.launch();
try {
  const page = await (await browser.newContext({ deviceScaleFactor: 2 })).newPage();
  await page.goto(BASE + '/login');
  await page.fill('#identifier', 'T001');
  await page.fill('#password', 'DevPass1234');
  await page.click('form:has(#identifier) button[type=submit]');
  await page.waitForURL('**/teacher');
  const toThai = page.locator('header button:has-text("ภาษาไทย")');
  if (await toThai.count()) await toThai.click();
  await page.waitForSelector('header button:has-text("English")');

  await page.goto(`${BASE}/teacher/exams/${examId}`);
  const form = page.locator('[data-testid=delete-archived]');
  check('no permanent delete while published', (await form.count()) === 0);
  for (const [label, next] of [['ปิดการสอบ', 'จัดเก็บ'], ['จัดเก็บ', 'นำกลับมา']]) {
    await page.locator(`button:text-is("${label}")`).click();
    await page.locator('button:text-is("ใช่")').click();
    await page.locator(`button:text-is("${next}")`).waitFor();
  }
  await form.waitFor();
  check('says how many students started', (await page.locator('[data-testid=delete-archived-count]').innerText()).includes('1 คน'));
  const button = form.locator('button[type=submit]');
  check('button disabled before typing', await button.isDisabled());
  await page.fill('#delete-title', title.slice(0, -1));
  check('button disabled with a wrong title', await button.isDisabled());
  await page.fill('#delete-title', title);
  check('button enabled with the right title', await button.isEnabled());
  if (SHOTS) await form.locator('xpath=..').locator('xpath=..').screenshot({ path: `${SHOTS}/delete-archived.png` });
  await button.click();
  await page.waitForURL(`**/teacher/courses/${course.id}`);
  check('back on the course page without the examination', !(await page.locator('main').innerText()).includes(title));
  const { data: left } = await db.from('examinations').select('id').eq('id', examId);
  check('examination is gone', left?.length === 0);
  const { data: sessions } = await db.from('examination_sessions').select('id').eq('examination_id', examId);
  check('student work is gone', sessions?.length === 0);
} catch (e) {
  check('no unexpected error', false, e.message);
} finally {
  await browser.close();
  await db.from('examinations').delete().eq('id', examId);
}
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
