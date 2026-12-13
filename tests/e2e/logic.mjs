/**
 * Browser test of code-logic questions (Parsons, fill-in, predict output,
 * find the bug). Needs the app running on BASE_URL, the dev seed loaded
 * (npm run seed:dev) and .env.local pointing at the same LOCAL Supabase.
 * Run: npm run test:e2e:logic
 *
 * The teacher builds every question through the real forms, tries answers in
 * preview, then a student answers in the workspace and the database grades.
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
const must = ({ error, data }) => {
  if (error) throw new Error(error.message);
  return data;
};

const { data: course } = await db.from('courses').select('id').eq('code', 'CS101').single();
const { data: teacher } = await db.from('profiles').select('id').eq('staff_id', 'T001').single();
const examId = crypto.randomUUID();
const iso = (m) => new Date(Date.now() + m * 60_000).toISOString();
must(await db.from('examinations').insert({
  id: examId, course_id: course.id, title: `Logic E2E ${String(Date.now()).slice(-5)}`,
  start_at: iso(60), end_at: iso(180), created_by: teacher.id, require_fullscreen: false,
}));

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
const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

try {
  // ------------------------------------------------------------ teacher
  await login(page, 'T001');

  async function createQuestion(type, fill) {
    await page.goto(`${BASE}/teacher/exams/${examId}/questions/new?type=${type}`);
    await page.waitForSelector('#title');
    await page.waitForLoadState('networkidle');
    await page.fill('#title', `Q ${type}`);
    await fill();
    await Promise.all([
      page.waitForURL(new RegExp(`/questions/[0-9a-f-]{36}$`), { timeout: 15000 }),
      page.click('form:has(#title) button[type=submit]'),
    ]);
    return page.url().split('/').pop();
  }

  // Fill-in: an error first (no blanks), then a valid question.
  await page.goto(`${BASE}/teacher/exams/${examId}/questions/new?type=fill_blank`);
  await page.waitForSelector('[data-testid=logic-source]');
  await page.waitForLoadState('networkidle');
  await page.fill('#title', 'bad');
  await page.fill('[data-testid=logic-source]', 'for i in range(n):');
  await page.click('form:has(#title) button[type=submit]');
  await page.waitForSelector('#source-error');
  check('fill-in without blanks shows an error', (await page.textContent('#source-error')).includes('{{'));

  const qFill = await createQuestion('fill_blank', async () => {
    await page.fill('[data-testid=logic-source]', 'for (int i = 0; {{i < n ||| i <= n - 1}}; i++) {\n  if ({{a[i] > max}}) max = a[i];\n}');
  });
  const qParsons = await createQuestion('parsons', async () => {
    await page.fill('[data-testid=logic-source]', 'total = 0\nfor x in nums:\n    total += x\nprint(total)');
  });
  const qPredict = await createQuestion('predict_output', async () => {
    await page.fill('[data-testid=logic-source]', 'for i in range(1, 4):\n    print(i * i)');
    await page.fill('#expectedOutput', '1\n4\n9');
  });
  const qBug = await createQuestion('find_bug', async () => {
    await page.fill('[data-testid=logic-source]', 'n = int(input())\ns = 0\nfor i in range(n)\n    s += i\nprint(S)');
    await page.click('[data-testid=code-line-3]');
    await page.click('[data-testid=code-line-5]');
    check('clicking preview lines fills the bug list', (await page.inputValue('[data-testid=bug-lines]')) === '3, 5');
  });
  await page.screenshot({ path: join(shots, 'logic-teacher-findbug.png'), fullPage: true });

  // Multiple choice: two right answers while single-answer is an error, then several answers allowed.
  await page.goto(`${BASE}/teacher/exams/${examId}/questions/new?type=multiple_choice`);
  await page.waitForSelector('[data-testid=choice-editor]');
  await page.waitForLoadState('networkidle');
  await page.fill('#title', 'bad mc');
  await page.fill('[data-testid=option-text-0]', 'x');
  await page.click('form:has(#title) button[type=submit]');
  await page.waitForSelector('#options-error');
  check('multiple choice needs a correct option', (await page.textContent('#options-error')).length > 0);
  const qChoice = await createQuestion('multiple_choice', async () => {
    await page.fill('#description', 'ข้อใดเป็นชนิดข้อมูลตัวเลขใน Python');
    await page.check('input[name=multipleAnswers]');
    await page.fill('[data-testid=option-text-0]', 'int');
    await page.fill('[data-testid=option-text-1]', 'str');
    await page.fill('[data-testid=option-text-2]', 'float');
    await page.fill('[data-testid=option-text-3]', 'list');
    await page.click('[data-testid=add-option]');
    await page.fill('[data-testid=option-text-4]', 'complex');
    await page.check('[data-testid=option-correct-0]');
    await page.check('[data-testid=option-correct-2]');
    await page.check('[data-testid=option-correct-4]');
  });
  await page.screenshot({ path: join(shots, 'logic-teacher-choice.png'), fullPage: true });
  check('five questions created', [qFill, qParsons, qPredict, qBug, qChoice].every((x) => /^[0-9a-f-]{36}$/.test(x)));

  const keys = must(await db.from('question_answer_keys').select('question_id, answer_key').in('question_id', [qFill, qParsons, qPredict, qBug, qChoice]));
  check('answer keys stored', keys.length === 5);
  check('choice key', JSON.stringify(keys.find((k) => k.question_id === qChoice)?.answer_key) === '{"correct":["a","c","e"]}');
  const qs = must(await db.from('examination_questions').select('id, question_type, content').eq('examination_id', examId));
  const fillContent = qs.find((x) => x.id === qFill).content;
  check('student content of fill-in has no answers', !JSON.stringify(fillContent).includes('a[i] > max'));

  // Edit form shows the saved code again.
  await page.goto(`${BASE}/teacher/exams/${examId}/questions/${qBug}`);
  await page.waitForLoadState('networkidle');
  check('edit form keeps bug lines', (await page.inputValue('[data-testid=bug-lines]')) === '3, 5');

  // Exam page lists the types.
  await page.goto(`${BASE}/teacher/exams/${examId}`);
  check('exam page shows question types', (await page.textContent('main')).includes('หาบรรทัดผิด'));

  // Preview: try a fill-in answer with the real key.
  await page.goto(`${BASE}/teacher/preview/${examId}`);
  await page.waitForSelector('[data-testid=logic-pane]');
  await page.waitForLoadState('networkidle');
  await page.fill('[data-testid=blank-0]', 'i<n');
  await page.fill('[data-testid=blank-1]', 'a[i]>max');
  await page.click('[data-testid=logic-check]');
  await page.waitForSelector('[data-testid=logic-check-result]');
  check('preview check grades with the key', (await page.textContent('[data-testid=logic-check-result]')).includes('10 / 10'));
  await page.screenshot({ path: join(shots, 'logic-preview-fill.png') });

  // Publish.
  must(await db.from('examinations').update({ start_at: iso(-1) }).eq('id', examId));
  const pub = await db.from('examinations').update({ status: 'published' }).eq('id', examId);
  check('logic-only exam publishes without languages or test cases', !pub.error, pub.error?.message);

  // ------------------------------------------------------------ student
  await page.goto(BASE + '/student');
  await page.click('form button:has-text("ออกจากระบบ"), form button:has-text("Sign out")');
  await page.waitForURL('**/login');
  await login(page, '65000001');
  await page.goto(`${BASE}/student/exams/${examId}`);
  await Promise.all([page.waitForURL(`**/student/take/${examId}`), page.click('[data-testid=start-exam]')]);
  await page.waitForSelector('[data-testid=logic-pane]');
  await page.waitForLoadState('networkidle');

  const waitSaved = () =>
    page.waitForFunction(() => document.querySelector('[data-testid=save-status]')?.textContent?.includes('บันทึกแล้ว'), null, { timeout: 10000 });
  const sub = async (qid) =>
    (await db.from('submissions').select('auto_score, passed_count, total_count').eq('question_id', qid).eq('is_final', true).maybeSingle()).data;

  // Q1 fill-in: one right, one wrong.
  await page.fill('[data-testid=blank-0]', 'i <= n - 1');
  await page.fill('[data-testid=blank-1]', 'a[i] < max');
  await waitSaved();
  check('fill-in graded on save (partial)', Number((await sub(qFill))?.auto_score) === 5, JSON.stringify(await sub(qFill)));
  await page.screenshot({ path: join(shots, 'logic-student-fill.png') });

  // Q2 parsons: put lines in order with the arrow buttons.
  await page.click('[data-testid=nav-q2]');
  await page.waitForSelector('[data-testid=parsons-list]');
  const target = ['total = 0', 'for x in nums:', '    total += x', 'print(total)'];
  for (let pos = 0; pos < target.length; pos++) {
    for (;;) {
      const texts = await page.$$eval('[data-testid=parsons-list] pre', (els) => els.map((e) => e.textContent));
      const at = texts.indexOf(target[pos]);
      if (at === pos) break;
      await page.click(`[data-testid=parsons-up-${at}]`);
    }
  }
  await waitSaved();
  check('parsons graded full marks', Number((await sub(qParsons))?.auto_score) === 10, JSON.stringify(await sub(qParsons)));
  await page.screenshot({ path: join(shots, 'logic-student-parsons.png') });

  // Q3 predict output.
  await page.click('[data-testid=nav-q3]');
  await page.fill('[data-testid=output-answer]', '1\n4\n9\n');
  await waitSaved();
  check('predict output graded', Number((await sub(qPredict))?.auto_score) === 10, JSON.stringify(await sub(qPredict)));

  // Q4 find the bug: one right line and one wrong one = 0.
  await page.click('[data-testid=nav-q4]');
  await page.click('[data-testid=code-line-3]');
  await page.click('[data-testid=code-line-1]');
  await waitSaved();
  check('find bug: wrong line cancels', Number((await sub(qBug))?.auto_score) === 0, JSON.stringify(await sub(qBug)));
  await page.click('[data-testid=code-line-1]');
  await page.click('[data-testid=code-line-5]');
  await waitSaved();
  check('find bug: both lines found', Number((await sub(qBug))?.auto_score) === 10, JSON.stringify(await sub(qBug)));
  await page.screenshot({ path: join(shots, 'logic-student-findbug.png') });

  // Q5 multiple choice (several answers): two right, one wrong = 1/3 of 10.
  await page.click('[data-testid=nav-q5]');
  await page.waitForSelector('[data-testid=choice-list]');
  await page.click('[data-testid=choice-a]');
  await page.click('[data-testid=choice-c]');
  await page.click('[data-testid=choice-b]');
  await waitSaved();
  check('multiple choice partial', Number((await sub(qChoice))?.auto_score) === 3.33, JSON.stringify(await sub(qChoice)));
  await page.click('[data-testid=choice-b]');
  await page.click('[data-testid=choice-e]');
  await waitSaved();
  check('multiple choice full', Number((await sub(qChoice))?.auto_score) === 10, JSON.stringify(await sub(qChoice)));
  await page.screenshot({ path: join(shots, 'logic-student-choice.png') });

  // Reload: answers come back.
  await page.reload();
  await page.waitForSelector('[data-testid=logic-pane]');
  check('fill-in answer restored after reload', (await page.inputValue('[data-testid=blank-0]')) === 'i <= n - 1');

  // ------------------------------------------------------------ teacher review
  await page.goto(BASE + '/student');
  await page.click('form button:has-text("ออกจากระบบ"), form button:has-text("Sign out")');
  await page.waitForURL('**/login');
  await login(page, 'T001');
  const { data: fillSub } = await db.from('submissions').select('id').eq('question_id', qFill).eq('is_final', true).single();
  await page.goto(`${BASE}/teacher/exams/${examId}/submissions/${fillSub.id}`);
  await page.waitForSelector('[data-testid=logic-review]');
  check('teacher sees the answer next to the key', (await page.textContent('[data-testid=logic-review]')).includes('a[i] > max'));
  await page.screenshot({ path: join(shots, 'logic-teacher-review.png'), fullPage: true });
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('unexpected error', false, e instanceof Error ? e.stack : String(e));
  await page.screenshot({ path: join(shots, 'logic-error.png'), fullPage: true });
} finally {
  await browser.close();
  console.log(results.join('\n'));
  const failed = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${results.length - failed}/${results.length} passed · screenshots in ${shots}`);
  process.exit(failed ? 1 : 0);
}
