/**
 * Browser test of extra time for one student: the teacher adds minutes on the
 * behaviour timeline, the student's open examination page picks them up by
 * itself; then the session runs out and the teacher reopens it, once with
 * the student's page open and once while the student is away (the minutes
 * start only when the student comes back).
 * Needs the app running on BASE_URL, the dev seed loaded (npm run seed:dev)
 * and .env.local pointing at the same LOCAL Supabase.
 * Run: npm run test:e2e:time-extension
 *
 * Every run creates a new examination in CS101, so it can be re-run.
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

const STUDENT = '65000004';
const { data: course } = await db.from('courses').select('id').eq('code', 'CS101').single();
const { data: teacher } = await db.from('profiles').select('id').eq('staff_id', 'T001').single();
const examId = crypto.randomUUID();
const iso = (m) => new Date(Date.now() + m * 60_000).toISOString();
const must = ({ error }) => {
  if (error) throw new Error(error.message);
};
must(await db.from('examinations').insert({
  id: examId, course_id: course.id, title: `Extra time E2E ${String(Date.now()).slice(-5)}`,
  start_at: iso(60), end_at: iso(120), created_by: teacher.id,
}));
must(await db.from('examination_languages').insert({ examination_id: examId, language_key: 'python3' }));
const qid = crypto.randomUUID();
must(await db.from('examination_questions').insert({
  id: qid, examination_id: examId, position: 1, title: 'Echo', max_score: 10, description: 'print 1',
}));
must(await db.from('test_cases').insert({ question_id: qid, position: 1, input: '', expected_output: '1' }));
// Ends in 3 minutes, no duration: the session closes with the examination.
must(await db.from('examinations').update({ start_at: iso(-5), end_at: iso(3) }).eq('id', examId));
must(await db.from('examinations').update({ status: 'published' }).eq('id', examId));

async function login(page, id, pw = 'DevPass1234') {
  await page.goto(BASE + '/login');
  await page.fill('#identifier', id);
  await page.fill('#password', pw);
  await Promise.all([page.waitForLoadState('networkidle'), page.click('form:has(#identifier) button[type=submit]')]);
  await page.waitForTimeout(500);
  const toThai = page.locator('header button:has-text("ภาษาไทย")');
  if (await toThai.count()) {
    await toThai.click();
    await page.waitForSelector('header button:has-text("English")');
  }
}
const timerSeconds = async (page) => {
  const text = (await page.locator('[data-testid=timer]').innerText()).trim();
  const parts = text.match(/[\d]+/g)?.map(Number) ?? [];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return -1;
};

const browser = await chromium.launch();
try {
  // Student starts the examination.
  const sp = await (await browser.newContext()).newPage();
  await login(sp, STUDENT);
  await sp.goto(`${BASE}/student/exams/${examId}`);
  await Promise.all([sp.waitForURL(`**/student/take/${examId}`), sp.click('[data-testid=start-exam]')]);
  await sp.waitForSelector('[data-testid=timer]');
  const before = await timerSeconds(sp);
  check('student timer starts under 3 minutes', before > 0 && before <= 180, `got ${before}`);
  const { data: session } = await db
    .from('examination_sessions')
    .select('id, profiles!inner(student_id)')
    .eq('examination_id', examId)
    .eq('profiles.student_id', STUDENT)
    .single();

  // Teacher adds 10 minutes.
  const tp = await (await browser.newContext({ viewport: { width: 1280, height: 1100 } })).newPage();
  await login(tp, 'T001');
  await tp.goto(`${BASE}/teacher/exams/${examId}/monitor/${session.id}`);
  await tp.waitForSelector('[data-testid=extend-time-form]');
  await tp.fill('#extend-minutes', '10');
  await tp.fill('#extend-reason', 'อินเทอร์เน็ตหลุด');
  await tp.click('[data-testid=extend-submit]');
  await tp.waitForSelector('[data-testid=extend-result]');
  await tp.waitForSelector('[data-testid=extend-history] li');
  check('teacher sees the grant in the history', (await tp.locator('[data-testid=extend-history] li').count()) === 1);
  if (SHOTS) await tp.screenshot({ path: `${SHOTS}/teacher-extend.png`, fullPage: true });

  // The student's open page picks it up within ~30 s.
  await sp.waitForSelector('[data-testid=time-extended]', { timeout: 45_000 });
  const after = await timerSeconds(sp);
  check('student timer grew by about 10 minutes', after > before + 540, `before ${before}, after ${after}`);
  if (SHOTS) await sp.screenshot({ path: `${SHOTS}/student-extended.png` });

  // Monitor list shows the badge.
  await tp.goto(`${BASE}/teacher/exams/${examId}/monitor`);
  check('monitor shows +10', (await tp.locator('[data-testid=extra-time-badge]').innerText()).includes('10'));

  // Time runs out (simulated), the student reloads: read only.
  must(await db.from('examination_sessions').update({ deadline_at: iso(-1) }).eq('id', session.id));
  must(await db.from('examinations').update({ end_at: iso(-1), start_at: iso(-20) }).eq('id', examId));
  await sp.reload();
  await sp.waitForSelector('[data-testid=readonly-note]');
  check('student page is read only after time is up', true);

  // Teacher reopens for 5 minutes; the student's page becomes an examination again.
  await tp.goto(`${BASE}/teacher/exams/${examId}/monitor/${session.id}`);
  await tp.fill('#extend-minutes', '5');
  await tp.click('[data-testid=extend-submit]');
  await tp.waitForSelector('[data-testid=extend-result]');
  check('reopen message shown', (await tp.locator('[data-testid=extend-result]').innerText()).length > 0);
  await sp.waitForSelector('[data-testid=timer]', { timeout: 45_000 });
  const reopened = await timerSeconds(sp);
  check('reopened student page counts about 5 minutes', reopened > 240 && reopened <= 300, `got ${reopened}`);

  // Away: time runs out again, the student leaves, the teacher reopens for 3
  // minutes, the student comes back 40 s later and still gets 3 full minutes.
  must(await db.from('examination_sessions').update({ deadline_at: iso(-1) }).eq('id', session.id));
  await sp.goto(`${BASE}/student`);
  await tp.goto(`${BASE}/teacher/exams/${examId}/monitor/${session.id}`);
  await tp.fill('#extend-minutes', '3');
  await tp.click('[data-testid=extend-submit]');
  await tp.waitForSelector('[data-testid=extend-result]');
  await tp.reload();
  check('teacher sees the session waiting for the student', (await tp.locator('[data-testid=extend-waiting]').count()) === 1);
  await sp.waitForTimeout(40_000);
  await sp.goto(`${BASE}/student/exams/${examId}`);
  check('student sees the waiting minutes', (await sp.locator('[data-testid=reopened-waiting]').innerText()).includes('3'));
  await Promise.all([sp.waitForURL(`**/student/take/${examId}`), sp.click('[data-testid=start-exam]')]);
  await sp.waitForSelector('[data-testid=timer]');
  const back = await timerSeconds(sp);
  check('minutes start when the student comes back', back > 170 && back <= 180, `got ${back}`);
} finally {
  await browser.close();
  console.log(results.join('\n'));
  if (results.some((r) => r.startsWith('FAIL'))) process.exitCode = 1;
}
