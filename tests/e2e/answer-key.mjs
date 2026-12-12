/**
 * Browser test of correcting answer keys after students have started. Needs
 * the app running on BASE_URL, the dev seed loaded (npm run seed:dev) and
 * .env.local pointing at the same LOCAL Supabase.
 * Run: npm run test:e2e:answer-key
 *
 * Two students answer a multiple-choice question and a programming question;
 * the teacher then accepts a second option, gives full credit, corrects a
 * test case, and checks the history and the new scores.
 */
import { chromium } from 'playwright';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

process.loadEnvFile('.env.local');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const shots = process.env.SHOTS_DIR || tmpdir();
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${ok ? '' : extra}`);

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error('This E2E test only runs against a local Supabase');
const db = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const pub = () => createClient(url, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const must = ({ error, data }) => {
  if (error) throw new Error(error.message);
  return data;
};

const { data: course } = await db.from('courses').select('id').eq('code', 'CS101').single();
const { data: teacher } = await db.from('profiles').select('id').eq('staff_id', 'T001').single();
const examId = crypto.randomUUID();
const qChoice = crypto.randomUUID();
const qCode = crypto.randomUUID();
const tcA = crypto.randomUUID();
const tcB = crypto.randomUUID();
const iso = (m) => new Date(Date.now() + m * 60_000).toISOString();

must(await db.from('examinations').insert({
  id: examId, course_id: course.id, title: `Key E2E ${String(Date.now()).slice(-5)}`,
  start_at: iso(-5), end_at: iso(180), created_by: teacher.id,
}));
must(await db.from('examination_languages').insert({ examination_id: examId, language_key: 'python3' }));
must(await db.from('examination_questions').insert([
  {
    id: qChoice, examination_id: examId, position: 1, title: 'Big-O', max_score: 2, scoring_mode: 'partial',
    question_type: 'multiple_choice',
    content: { language: '', options: [{ id: 'a', text: 'O(1)' }, { id: 'b', text: 'O(n)' }, { id: 'c', text: 'O(log n)' }], multiple: false, shuffle: false },
  },
  { id: qCode, examination_id: examId, position: 2, title: 'Double', max_score: 10, scoring_mode: 'partial', question_type: 'code', content: {} },
]));
must(await db.from('question_answer_keys').insert({ question_id: qChoice, answer_key: { correct: ['b'] } }));
must(await db.from('test_cases').insert([
  { id: tcA, question_id: qCode, position: 1, input: '1', expected_output: '2\n', weight: 1, is_hidden: false },
  { id: tcB, question_id: qCode, position: 2, input: '2', expected_output: '5\n', weight: 1, is_hidden: true },
]));
must(await db.from('examinations').update({ status: 'published' }).eq('id', examId));

// Students start and answer (through their own sessions).
const sessions = {};
for (const [sid, pick] of [['65000001', 'c'], ['65000002', 'b']]) {
  const c = pub();
  must(await c.auth.signInWithPassword({ email: `${sid}@students.exam.local`, password: 'DevPass1234' }));
  const s = must(await c.rpc('start_examination_session', { p_examination_id: examId }))[0].session_id;
  sessions[sid] = s;
  must(await c.rpc('save_logic_answer', { p_session_id: s, p_question_id: qChoice, p_answer: { selected: [pick] } }));
  if (sid === '65000001') {
    const sub = must(await c.rpc('submit_answer', { p_session_id: s, p_question_id: qCode, p_language_key: 'python3', p_source_code: 'print(int(input())*2)' }))[0];
    const r = (id, verdict, stdout) => ({ test_case_id: id, verdict, stdout, stderr: '', compile_output: '', time_ms: 5, memory_kb: 100, judge0_token: 't', judge0_status_id: 3 });
    must(await db.rpc('record_submission_grading', { p_submission_id: sub.submission_id, p_results: [r(tcA, 'accepted', '2\n'), r(tcB, 'wrong_answer', '4\n')] }));
  }
}
const score = async (sid, q) => {
  const { data } = await db.from('submissions').select('final_score').eq('session_id', sessions[sid]).eq('question_id', q).eq('is_final', true).maybeSingle();
  return data ? Number(data.final_score) : null;
};

async function login(page, id, pw = 'DevPass1234') {
  await page.goto(BASE + '/login');
  await page.fill('#identifier', id);
  await page.fill('#password', pw);
  await Promise.all([page.waitForLoadState('networkidle'), page.click('form:has(#identifier) button[type=submit]')]);
  await page.waitForTimeout(1000);
  const toThai = page.locator('header button:has-text("ภาษาไทย")');
  if (await toThai.count()) {
    await toThai.click();
    await page.waitForSelector('header button:has-text("English")');
  }
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1300, height: 950 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
if (process.env.DEBUG_E2E) { page.on('console', (m) => console.log('console', m.type(), m.text())); page.on('response', (r) => { if (r.request().method() === 'POST') console.log('POST', r.status(), r.url()); }); }

try {
  await login(page, 'T001');
  check('student picked O(log n): 0 before correction', (await score('65000001', qChoice)) === 0);

  // Multiple choice: accept option c too.
  await page.goto(`${BASE}/teacher/exams/${examId}/questions/${qChoice}`);
  await page.waitForSelector('[data-testid=key-correction-form]');
  await page.waitForLoadState('networkidle');
  await page.check('[data-testid=correct-c]');
  await page.fill('#corr-reason', 'O(log n) ก็ถูก');
  await page.click('[data-testid=key-correction-save]');
  await page.waitForSelector('[data-testid=correction-result]');
  const text = await page.textContent('[data-testid=correction-result]');
  check('correction result shows regraded counts', /2/.test(text) && /1/.test(text), text);
  check('student now has full marks', (await score('65000001', qChoice)) === 2);
  await page.reload();
  await page.waitForSelector('[data-testid=correction-history] li');
  check('history lists the correction with reason', (await page.textContent('[data-testid=correction-history]')).includes('O(log n) ก็ถูก'));
  await page.screenshot({ path: join(shots, 'answer-key-choice.png'), fullPage: true });

  // Full credit on the code question.
  await page.goto(`${BASE}/teacher/exams/${examId}/questions/${qCode}`);
  await page.waitForSelector('[data-testid=full-credit-form]');
  await page.waitForLoadState('networkidle');
  await page.click('[data-testid=full-credit-toggle]');
  await page.waitForSelector('[data-testid=full-credit-form] [data-testid=correction-result]');
  check('full credit: student without an answer gets 10', (await score('65000002', qCode)) === 10);
  await page.reload();
  await page.waitForSelector('[data-testid=full-credit-form]');
  await page.click('[data-testid=full-credit-toggle]');
  await page.waitForSelector('[data-testid=full-credit-form] [data-testid=correction-result]');
  check('full credit removed: back to normal', (await score('65000002', qCode)) === null && (await score('65000001', qCode)) === 5);

  // Correct the hidden test case's expected output.
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.locator('details').nth(1).locator('summary').click();
  const form = page.locator('details').nth(1).locator('[data-testid=test-case-correction-form]');
  await form.locator('textarea[name=expectedOutput]').fill('4\n');
  await form.locator('input[name=reason]').fill('expected output ผิด');
  await form.locator('button[type=submit]').click();
  await form.locator('[data-testid=correction-result]').waitFor();
  check('test case corrected: program output re-judged, 10/10', (await score('65000001', qCode)) === 10);
  await page.screenshot({ path: join(shots, 'answer-key-code.png'), fullPage: true });

  // Exam-level history on the results page.
  await page.goto(`${BASE}/teacher/exams/${examId}/submissions`);
  await page.waitForSelector('[data-testid=correction-history] li');
  const items = await page.locator('[data-testid=correction-history] li').count();
  check('results page shows the exam history (4 entries)', items === 4, String(items));
  await page.screenshot({ path: join(shots, 'answer-key-results.png'), fullPage: true });

  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  results.push(`FAIL exception ${e.message}`);
  await page.screenshot({ path: join(shots, 'answer-key-fail.png'), fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  await db.from('examinations').delete().eq('id', examId);
}

console.log(results.join('\n'));
console.log(`Screenshots: ${shots}`);
if (results.some((r) => r.startsWith('FAIL'))) process.exit(1);
