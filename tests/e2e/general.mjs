/**
 * Browser test of the question types for any subject: true/false with a
 * picture, short answer, essay. Needs the app running on BASE_URL, the dev
 * seed loaded (npm run seed:dev) and .env.local pointing at the same LOCAL
 * Supabase. Run: npm run test:e2e:general
 *
 * The teacher builds the questions (uploading a picture) through the real
 * forms, a student answers, and the teacher grades the essay.
 */
import { chromium } from 'playwright';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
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
  id: examId, course_id: course.id, title: `ชีววิทยา ${String(Date.now()).slice(-5)}`,
  start_at: iso(60), end_at: iso(180), created_by: teacher.id, require_fullscreen: false,
}));

// A small PNG to upload (a red square).
const png = join(tmpdir(), 'cell.png');
writeFileSync(png, Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR42mP8z8BQz0AEYBxVSF8FAJ4nDwFeK8SMAAAAAElFTkSuQmCC',
  'base64',
));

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

async function logout(page) {
  await page.goto(BASE + '/');
  await page.click('form button:has-text("ออกจากระบบ"), form button:has-text("Sign out")');
  await page.waitForURL('**/login');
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

  // A new question starts as multiple choice; code types are folded away.
  await page.goto(`${BASE}/teacher/exams/${examId}/questions/new`);
  await page.waitForSelector('[data-testid=choice-editor]');
  check('new question defaults to multiple choice', true);
  check('programming types folded for an exam without languages',
    !(await page.locator('details:has([data-testid=programming-types])').getAttribute('open')));
  await page.screenshot({ path: join(shots, 'general-type-picker.png') });

  // True / false with an uploaded picture.
  const qTf = await createQuestion('true_false', async () => {
    await page.fill('#description', 'ดูภาพเซลล์ด้านล่าง');
    await page.fill('#maxScore', '1');
    await page.setInputFiles('input[type=file]', png);
    await page.waitForFunction(() => document.querySelector('#description')?.value.includes('/api/exam-image/'), null, { timeout: 15000 });
    await page.locator('#description').press('End');
    await page.locator('#description').pressSequentially('\nเซลล์พืชไม่มีผนังเซลล์');
    await page.check('[data-testid=tf-key-false]');
  });
  const tfRow = must(await db.from('examination_questions').select('description').eq('id', qTf).single());
  check('picture link saved in the question', /\/api\/exam-image\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.png/.test(tfRow.description), tfRow.description);

  // Short answer.
  const qShort = await createQuestion('short_answer', async () => {
    await page.fill('#description', 'ออร์แกเนลล์ใดสร้างพลังงาน (ATP) ให้เซลล์');
    await page.fill('#maxScore', '1');
    await page.fill('[data-testid=short-answers]', 'ไมโทคอนเดรีย\nMitochondria');
  });

  // Essay.
  const qEssay = await createQuestion('essay', async () => {
    await page.fill('#description', 'อธิบายการหายใจระดับเซลล์');
    await page.fill('#maxScore', '10');
    await page.fill('#essayGuide', 'กล่าวถึง ATP, ออกซิเจน');
  });
  await page.screenshot({ path: join(shots, 'general-teacher-essay.png'), fullPage: true });
  const keys = must(await db.from('question_answer_keys').select('question_id, answer_key').in('question_id', [qTf, qShort, qEssay]));
  check('answer keys stored', keys.length === 3);
  check('true/false key', JSON.stringify(keys.find((k) => k.question_id === qTf)?.answer_key) === '{"correct":false}');

  // Publish (no programming language needed).
  must(await db.from('examinations').update({ start_at: iso(-1) }).eq('id', examId));
  const pub = await db.from('examinations').update({ status: 'published', show_scores_to_students: true }).eq('id', examId);
  check('exam publishes without languages', !pub.error, pub.error?.message);

  // ------------------------------------------------------------ student
  await logout(page);
  await login(page, '65000001');
  await page.goto(`${BASE}/student/exams/${examId}`);
  await Promise.all([page.waitForURL(`**/student/take/${examId}`), page.click('[data-testid=start-exam]')]);
  await page.waitForSelector('[data-testid=logic-pane]');
  await page.waitForLoadState('networkidle');
  const waitSaved = () =>
    page.waitForFunction(() => document.querySelector('[data-testid=save-status]')?.textContent?.includes('บันทึกแล้ว'), null, { timeout: 10000 });
  const sub = async (qid) =>
    (await db.from('submissions').select('id, auto_score, manual_score, final_score, review_status').eq('question_id', qid).eq('is_final', true).maybeSingle()).data;

  // Q1 true/false: the picture shows.
  await page.waitForFunction(() => {
    const img = document.querySelector('.markdown img');
    return img && img.complete && img.naturalWidth > 0;
  }, null, { timeout: 10000 });
  check('student sees the question picture', true);

  // The question and the answers each have their own text size; both are kept.
  const sizeOf = (sel) => page.locator(sel).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const answerBefore = await sizeOf('[data-testid=tf-false] span');
  check('question text starts at 14', (await sizeOf('.markdown')) === 14);
  for (let i = 0; i < 3; i++) await page.click('[data-testid=question-font] button:last-of-type');
  check('question text grows', (await sizeOf('.markdown p')) === 18, String(await sizeOf('.markdown p')));
  check('answer text keeps its own size', (await sizeOf('[data-testid=tf-false] span')) === answerBefore);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('[data-testid=question-font] span.tabular-nums')?.textContent === '18', null, { timeout: 10000 });
  check('question text size is kept after a reload', (await sizeOf('.markdown p')) === 18);
  await page.click('[data-testid=tf-false]');
  await waitSaved();
  await page.screenshot({ path: join(shots, 'general-student-tf.png') });
  check('true/false graded', Number((await sub(qTf))?.auto_score) === 1);

  // Q2 short answer.
  await page.click('[data-testid=nav-q2]');
  await page.fill('[data-testid=short-answer]', '  mitochondria ');
  await waitSaved();
  check('short answer graded', Number((await sub(qShort))?.auto_score) === 1);

  // Q3 essay.
  await page.click('[data-testid=nav-q3]');
  await page.fill('[data-testid=essay-answer]', 'เซลล์ใช้ออกซิเจนสลายกลูโคสได้ ATP');
  await waitSaved();
  check('essay counter', (await page.textContent('[data-testid=essay-count]')).includes('/ 5,000'));
  await page.screenshot({ path: join(shots, 'general-student-essay.png') });
  const essay = await sub(qEssay);
  check('essay waits for the teacher', essay?.auto_score === null && essay?.review_status === 'required');

  // ------------------------------------------------------------ teacher grades
  await logout(page);
  await login(page, 'T001');
  await page.goto(`${BASE}/teacher/exams/${examId}/submissions`);
  check('results page shows essay waiting', (await page.textContent('[data-testid=submissions-table]')).includes('รอตรวจ'));
  check('no Judge0 status for an exam without programming', (await page.locator('[data-testid=judge-status]').count()) === 0);
  await page.screenshot({ path: join(shots, 'general-results.png'), fullPage: true });
  await page.click('[data-testid=essay-links] a');
  await page.waitForSelector('[data-testid=grade-item]');
  check('grading page shows the answer', (await page.textContent('[data-testid=essay-review]')).includes('ATP'));
  await page.fill('[data-testid=manual-score]', '8.5');
  await page.click('[data-testid=manual-grade-save]');
  await page.waitForSelector('[data-testid=manual-grade-saved]');
  await page.screenshot({ path: join(shots, 'general-grade-essay.png'), fullPage: true });
  const graded = await sub(qEssay);
  check('teacher score is the final score', Number(graded?.final_score) === 8.5 && graded?.review_status === 'reviewed');
  await page.fill('[data-testid=manual-score]', '11');
  await page.click('[data-testid=manual-grade-save]');
  await page.waitForSelector('[data-testid=manual-grade-form] [role=alert]');
  check('score above full marks refused', Number((await sub(qEssay))?.final_score) === 8.5);

  await page.goto(`${BASE}/teacher/exams/${examId}/submissions`);
  const row = await page.textContent('[data-testid=submission-row]:has-text("65000001")');
  check('total includes the essay score', row.includes('10.5'), row);
} catch (e) {
  check('no exception', false, e.stack);
  await page.screenshot({ path: join(shots, 'general-error.png'), fullPage: true }).catch(() => {});
} finally {
  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  await db.from('examinations').delete().eq('id', examId);
}

console.log(results.join('\n'));
if (results.some((r) => r.startsWith('FAIL'))) process.exit(1);
