/**
 * Browser test of Phase 4 (Judge0: Run Code, Submit Answer, automatic grading,
 * teacher grading results). Needs the app running on BASE_URL with JUDGE0_URL
 * set, the dev seed loaded (npm run seed:dev) and .env.local pointing at the
 * same LOCAL Supabase. Run: npm run test:e2e:phase4
 *
 * Optional: E2E_JUDGE0_CONTAINER=<docker container of the Judge0 API> also
 * tests a Judge0 outage (the container is stopped, then started again).
 *
 * Every run creates a new examination in CS101, so it can be re-run.
 */
import { chromium } from 'playwright';
import { execSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

process.loadEnvFile('.env.local');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${ok ? '' : extra}`);

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error('Phase 4 E2E only runs against a local Supabase');
const db = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });

// ----------------------------------------------------------------- fixtures
const STUDENT = '65000003';
const { data: course } = await db.from('courses').select('id').eq('code', 'CS101').single();
const { data: teacher } = await db.from('profiles').select('id').eq('staff_id', 'T001').single();
const examId = crypto.randomUUID();
const q1 = crypto.randomUUID();
const q2 = crypto.randomUUID();
// Values that only exist in the hidden test case: they must never reach the student's browser.
const HIDDEN_INPUT = '7770 1000';
const HIDDEN_OUTPUT = '8770';
const iso = (m) => new Date(Date.now() + m * 60_000).toISOString();
const must = ({ error }) => {
  if (error) throw new Error(error.message);
};
must(await db.from('examinations').insert({
  id: examId, course_id: course.id, title: `Phase 4 E2E ${String(Date.now()).slice(-5)}`,
  start_at: iso(60), end_at: iso(120), duration_minutes: 30, created_by: teacher.id,
}));
must(await db.from('examination_languages').insert({ examination_id: examId, language_key: 'python3' }));
must(await db.from('examination_questions').insert([
  {
    id: q1, examination_id: examId, position: 1, title: 'ผลบวกสองจำนวน', max_score: 10, scoring_mode: 'partial',
    description: 'รับ a b แล้วพิมพ์ a+b', starter_code: { python3: '# เขียนโค้ดที่นี่\n' }, time_limit_ms: 1000, memory_limit_kb: 65536,
  },
  {
    id: q2, examination_id: examId, position: 2, title: 'สองเท่า', max_score: 5, scoring_mode: 'all_or_nothing',
    description: 'พิมพ์ 2n', starter_code: {}, time_limit_ms: 1000, memory_limit_kb: 65536,
  },
]));
must(await db.from('test_cases').insert([
  { question_id: q1, position: 1, input: '1 2', expected_output: '3', is_hidden: false, weight: 1 },
  { question_id: q1, position: 2, input: HIDDEN_INPUT, expected_output: HIDDEN_OUTPUT, is_hidden: true, weight: 3 },
  { question_id: q2, position: 1, input: '4', expected_output: '8', is_hidden: false, weight: 1 },
  { question_id: q2, position: 2, input: '21', expected_output: '42', is_hidden: true, weight: 1 },
]));
must(await db.from('examinations').update({ start_at: iso(-1) }).eq('id', examId));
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
async function typeInEditor(page, text) {
  await page.click('.monaco-editor .view-lines');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(text);
}
async function runAndWait(page, how = 'button') {
  if (how === 'shortcut') {
    await page.click('.monaco-editor .view-lines');
    await page.keyboard.press('ControlOrMeta+Enter');
  } else {
    await page.click('[data-testid=run-button]');
  }
  // Wait for this run to start (button disabled), then to finish.
  await page.waitForSelector('[data-testid=run-button][disabled]', { timeout: 5000 }).catch(() => {});
  await page.waitForSelector('[data-testid=run-results], [data-testid=run-error]', { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('[data-testid=run-button]')?.hasAttribute('disabled'), null, { timeout: 60000 });
}
async function submitAndWait(page) {
  await page.click('[data-testid=submit-button]');
  await page.click('[data-testid=submit-yes]');
  await page.waitForSelector('[data-testid=submit-button][disabled]', { timeout: 5000 }).catch(() => {});
  await page.waitForFunction(
    () => {
      const b = document.querySelector('[data-testid=submit-button]');
      return b && !b.hasAttribute('disabled') && !b.textContent.includes('กำลัง');
    },
    null,
    { timeout: 60000 },
  );
}
const finalSub = async (qid) =>
  (await db.from('submissions').select('id, status, auto_score, passed_count, total_count, is_final').eq('question_id', qid).eq('is_final', true).maybeSingle()).data;

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
const page = await ctx.newPage();
const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
// Everything the server sends to the student's browser.
const received = [];
page.on('response', async (r) => {
  try {
    if (r.url().startsWith(BASE)) received.push(await r.text());
  } catch {
    // redirects and aborted requests have no body
  }
});

try {
  // ------------------------------------------------------------ student: run
  await login(page, STUDENT);
  await page.goto(`${BASE}/student/exams/${examId}`);
  await Promise.all([page.waitForURL('**/student/take/**'), page.click('[data-testid=start-exam]')]);
  await page.waitForSelector('.monaco-editor .view-lines', { timeout: 20000 });
  check('workspace shows Run Code and Submit Answer', (await page.locator('[data-testid=run-button]').count()) === 1 && (await page.locator('[data-testid=submit-button]').count()) === 1);
  check('output panel shows a hint before the first run', (await page.textContent('[data-testid=judge-panel]')).includes('Run Code'));

  await runAndWait(page);
  check('starter code: sample case is a wrong answer', (await page.locator('[data-testid=run-case] [data-verdict=wrong_answer]').count()) === 1);
  check('Run Code only runs the sample test cases', (await page.locator('[data-testid=run-case]').count()) === 1);

  await typeInEditor(page, 'a, b = map(int, input().split())\nprint(a + b)\n');
  await runAndWait(page, 'shortcut');
  check('Ctrl+Enter runs the code; the sample passes', (await page.textContent('[data-testid=run-summary]')).includes('ผ่าน 1/1'));
  check('run result shows input, expected and actual output', (await page.textContent('[data-testid=run-results]')).includes('Output ที่คาดหวัง'));

  await page.check('[data-testid=custom-input-toggle]');
  await page.fill('[data-testid=custom-input]', '5 6');
  await runAndWait(page);
  const custom = await page.textContent('[data-testid=run-results]');
  check('run with my own input shows the program output', custom.includes('11') && custom.includes('รันเสร็จ'), custom.slice(0, 200));
  await page.uncheck('[data-testid=custom-input-toggle]');

  await typeInEditor(page, 'x = = 1\n');
  await runAndWait(page);
  check('syntax error is reported', (await page.locator('[data-testid=run-case] [data-verdict=compilation_error]').count()) === 1, (await page.textContent('[data-testid=judge-panel]')).slice(0, 400));
  check('the error message (stderr) is shown', (await page.textContent('[data-testid=run-results]')).includes('SyntaxError'));

  await typeInEditor(page, 'while True:\n    pass\n');
  await runAndWait(page);
  check('infinite loop is a time limit exceeded', (await page.locator('[data-testid=run-case] [data-verdict=time_limit_exceeded]').count()) === 1);

  check('Run Code stored no submission', (await finalSub(q1)) === null);

  // ------------------------------------------------------------ student: submit
  await typeInEditor(page, 'a, b = map(int, input().split())\nprint(3)\n');
  await submitAndWait(page);
  let sub = await finalSub(q1);
  check('submit grades against all test cases (hidden included)', sub?.status === 'graded' && sub.total_count === 2 && sub.passed_count === 1, JSON.stringify(sub));
  check('partial score uses the weights (1 of 4 → 2.5)', Number(sub?.auto_score) === 2.5, JSON.stringify(sub));
  const summary = await page.textContent('[data-testid=submission-summary]');
  check('student sees "graded" and the sample verdicts', summary.includes('ตรวจแล้ว') && (await page.locator('[data-testid=submission-summary] [data-verdict=accepted]').count()) === 1, summary);
  check('score stays hidden until the teacher releases it', (await page.locator('[data-testid=score-hidden]').count()) === 1);
  check('submitting also saves the code', (await page.textContent('[data-testid=save-status]')).includes('บันทึกแล้ว'));
  check('question 1 is marked as submitted', (await page.locator('[data-testid=nav-submitted-q1]').count()) === 1);

  await typeInEditor(page, 'a, b = map(int, input().split())\nprint(a + b)\n');
  await submitAndWait(page);
  sub = await finalSub(q1);
  check('resubmission becomes the final one with full score', sub?.status === 'graded' && Number(sub.auto_score) === 10, JSON.stringify(sub));
  const { count: all } = await db.from('submissions').select('id', { count: 'exact', head: true }).eq('question_id', q1);
  check('both submissions are kept, one final', all === 2);

  // question 2: all or nothing, fails the hidden case
  await page.click('[data-testid=nav-q2]');
  await page.waitForFunction(() => document.querySelector('[data-testid=question-title]')?.textContent === 'สองเท่า');
  await typeInEditor(page, 'n = int(input())\nprint(8 if n == 4 else 0)\n');
  await submitAndWait(page);
  const s2 = await finalSub(q2);
  check('all-or-nothing: hidden case fails → 0', s2?.status === 'graded' && Number(s2.auto_score) === 0, JSON.stringify(s2));

  await page.reload();
  await page.waitForSelector('.monaco-editor .view-lines', { timeout: 20000 });
  await page.click('[data-testid=tab-submission]');
  check('submission status survives a reload', (await page.textContent('[data-testid=submission-summary]')).includes('ตรวจแล้ว'));

  must(await db.from('examinations').update({ show_scores_to_students: true }).eq('id', examId));
  await page.reload();
  await page.waitForSelector('.monaco-editor .view-lines', { timeout: 20000 });
  await page.click('[data-testid=tab-submission]');
  const score = await page.textContent('[data-testid=submission-score]').catch(() => '');
  check('released score is shown to the student', score.includes('10/10') && score.includes('2/2'), score);

  const leaked = received.some((b) => b.includes(HIDDEN_OUTPUT) || b.includes(HIDDEN_INPUT));
  check('hidden test case input/output never reached the student browser', !leaked);

  // ------------------------------------------------------------ Judge0 outage
  const container = process.env.E2E_JUDGE0_CONTAINER;
  if (container) {
    execSync(`docker stop ${container}`, { stdio: 'ignore' });
    try {
      await page.click('[data-testid=nav-q1]');
      await page.click('[data-testid=tab-output]');
      await runAndWait(page);
      check('Judge0 down: Run Code shows a clear error', (await page.textContent('[data-testid=run-error]')).includes('Judge0'));
      await submitAndWait(page);
      const failed = await finalSub(q1);
      check('Judge0 down: submission is kept with status "error"', failed?.status === 'error', JSON.stringify(failed));
      check('Judge0 down: student sees that grading failed', (await page.textContent('[data-testid=submission-summary]')).includes('ตรวจไม่สำเร็จ'));
    } finally {
      execSync(`docker start ${container}`, { stdio: 'ignore' });
    }
    for (let i = 0; i < 30; i++) {
      try {
        const r = await fetch(new URL('about', process.env.JUDGE0_URL.replace(/\/?$/, '/')), { headers: { 'X-Auth-Token': process.env.JUDGE0_API_KEY ?? '' } });
        if (r.ok) break;
      } catch {
        // starting
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  // ------------------------------------------------------------ after the deadline
  const { data: session } = await db.from('examination_sessions').select('id').eq('examination_id', examId).single();
  must(await db.from('examination_sessions').update({ deadline_at: iso(-1) }).eq('id', session.id));
  await page.reload();
  await page.waitForSelector('[data-testid=readonly-note]', { timeout: 20000 });
  check('after the deadline: no Run / Submit buttons', (await page.locator('[data-testid=run-button], [data-testid=submit-button]').count()) === 0);
  check('after the deadline: submission status is shown', (await page.locator('[data-testid=submission-summary]').count()) === 1);

  // ------------------------------------------------------------ teacher
  const tctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const tp = await tctx.newPage();
  await login(tp, 'T001');
  await tp.goto(`${BASE}/teacher/exams/${examId}`);
  await Promise.all([tp.waitForURL('**/submissions'), tp.click('[data-testid=submissions-link]')]);
  check('teacher: Judge0 status is shown as connected', (await tp.textContent('[data-testid=judge-status]')).includes('เชื่อมต่อได้'));
  const row = await tp.textContent('[data-testid=submission-row]');
  check('teacher: results table lists the student', row.includes(STUDENT), row);

  if (container) {
    await tp.click('[data-testid=regrade-failed]');
    await tp.waitForSelector('[data-testid=regrade-result]', { timeout: 60000 });
    const regraded = await finalSub(q1);
    check('teacher: "regrade failed" grades the failed submission', regraded?.status === 'graded' && Number(regraded.auto_score) === 10, JSON.stringify(regraded));
    await tp.reload();
  }
  check('teacher: table shows the score and passed cases', (await tp.textContent('[data-testid=submission-row]')).includes('10(2/2)'), await tp.textContent('[data-testid=submission-row]'));

  await Promise.all([tp.waitForURL('**/submissions/*'), tp.locator('[data-testid=submission-cell]').first().click()]);
  const detail = await tp.textContent('[data-testid=case-results]');
  check('teacher: detail shows hidden test cases and their expected output', detail.includes('Hidden') && (await tp.content()).includes(HIDDEN_OUTPUT));
  check('teacher: detail shows the source code', (await tp.textContent('[data-testid=source-code]')).includes('print('));
  await tp.click('[data-testid=regrade-one]');
  await tp.waitForTimeout(500);
  await tp.waitForFunction(() => !document.querySelector('[data-testid=regrade-one]')?.hasAttribute('disabled'), null, { timeout: 60000 });
  const one = (await db.from('submissions').select('status, graded_at').eq('id', tp.url().split('/').pop()).single()).data;
  check('teacher: regrade one submission', one?.status === 'graded' && Date.now() - new Date(one.graded_at).getTime() < 60_000, JSON.stringify(one));

  // preview: run all test cases (nothing stored)
  const before = (await db.from('submissions').select('id', { count: 'exact', head: true })).count;
  await tp.goto(`${BASE}/teacher/preview/${examId}`);
  await tp.waitForSelector('.monaco-editor .view-lines', { timeout: 20000 });
  check('preview: no Submit button', (await tp.locator('[data-testid=submit-button]').count()) === 0);
  await typeInEditor(tp, 'a, b = map(int, input().split())\nprint(a + b)\n');
  await tp.click('[data-testid=run-all-button]');
  await tp.waitForSelector('[data-testid=run-summary]', { timeout: 60000 });
  const pv = await tp.textContent('[data-testid=run-summary]');
  check('preview: "check all test cases" includes hidden ones and the score', pv.includes('ผ่าน 2/2') && pv.includes('10/10'), pv);
  check('preview: stores nothing', (await db.from('submissions').select('id', { count: 'exact', head: true })).count === before);
  await tctx.close();

  check('no console errors in the student workspace', consoleErrors.length === 0, consoleErrors.join(' | ').slice(0, 300));
} catch (e) {
  check('unexpected error', false, e.stack);
} finally {
  await browser.close();
}

console.log(results.join('\n'));
const failed = results.filter((r) => r.startsWith('FAIL'));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
