/**
 * Browser test of Phase 3 (student examination workspace and Monaco Editor).
 * Needs the app running on BASE_URL, the dev seed loaded (npm run seed:dev)
 * and .env.local pointing at the same LOCAL Supabase (the test prepares its
 * examination with the service role). Run: npm run test:e2e:phase3
 *
 * Every run creates a new examination in CS101, so it can be re-run.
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
if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error('Phase 3 E2E only runs against a local Supabase');
const db = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });

// ----------------------------------------------------------------- fixtures
const { data: course } = await db.from('courses').select('id').eq('code', 'CS101').single();
const { data: teacher } = await db.from('profiles').select('id').eq('staff_id', 'T001').single();
const { data: student } = await db.from('profiles').select('id').eq('student_id', '65000001').single();
const examId = crypto.randomUUID();
const q1 = crypto.randomUUID();
const q2 = crypto.randomUUID();
const iso = (m) => new Date(Date.now() + m * 60_000).toISOString();
const must = ({ error }) => {
  if (error) throw new Error(error.message);
};
must(await db.from('examinations').insert({
  id: examId, course_id: course.id, title: `Phase 3 E2E ${String(Date.now()).slice(-5)}`,
  instructions: '**อ่านโจทย์ให้ครบ** ก่อนเริ่มเขียนโค้ด', start_at: iso(60), end_at: iso(120),
  duration_minutes: 30, created_by: teacher.id,
}));
must(await db.from('examination_languages').insert({ examination_id: examId, language_key: 'python3' }));
must(await db.from('examination_questions').insert([
  {
    id: q1, examination_id: examId, position: 1, title: 'ผลบวกสองจำนวน', max_score: 10,
    description: '## Input\nจำนวนเต็ม `a` และ `b`\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<script>window.__xss = 1</script><b id="rawhtml">raw</b>',
    starter_code: { python3: '# เขียนโค้ดที่นี่\n' }, time_limit_ms: 1000, memory_limit_kb: 65536,
  },
  { id: q2, examination_id: examId, position: 2, title: 'Max', max_score: 5, description: 'หาค่ามากที่สุด', starter_code: {}, time_limit_ms: 2000, memory_limit_kb: 131072 },
]));
must(await db.from('test_cases').insert([
  { question_id: q1, position: 1, input: '1 2', expected_output: '3', is_hidden: false },
  { question_id: q1, position: 2, input: '4000 2', expected_output: 'HIDDEN-4002', is_hidden: true },
  { question_id: q2, position: 1, input: '3 9', expected_output: '9', is_hidden: false },
]));
// Open the examination: start one minute ago.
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
async function logout(page) {
  await page.goto(BASE + '/student');
  await page.click('form button:has-text("ออกจากระบบ"), form button:has-text("Sign out")');
  await page.waitForURL('**/login');
}
const editorText = (page) => page.evaluate(() => (document.querySelector('.monaco-editor .view-lines')?.innerText ?? '').replace(/\u00a0/g, ' '));
const answer = async (qid) =>
  (await db.from('student_answers').select('source_code, revision').eq('question_id', qid).maybeSingle()).data;
async function typeInEditor(page, text) {
  await page.click('.monaco-editor .view-lines');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Delete');
  // insertText avoids auto-closing brackets and auto-indent changing the text.
  await page.keyboard.insertText(text);
}
async function waitSaved(page) {
  await page.waitForFunction(
    () => document.querySelector('[data-testid=save-status]')?.textContent?.includes('บันทึกแล้ว'),
    null,
    { timeout: 10000 },
  );
}

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
const page = await ctx.newPage();
const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
const takeUrl = `${BASE}/student/take/${examId}`;
const examUrl = `${BASE}/student/exams/${examId}`;

try {
  // ------------------------------------------------------------ start
  await login(page, '65000001');
  await page.goto(takeUrl);
  check('workspace without a session goes back to the exam page', page.url().startsWith(examUrl));
  check('exam page renders instructions as Markdown', (await page.locator('main strong:has-text("อ่านโจทย์ให้ครบ")').count()) === 1);
  check('exam page offers "start"', (await page.locator('[data-testid=start-exam]').textContent()).includes('เริ่มทำข้อสอบ'));
  await Promise.all([page.waitForURL('**/student/take/**'), page.click('[data-testid=start-exam]')]);
  await page.waitForSelector('.monaco-editor .view-lines', { timeout: 20000 });
  check('start opens the workspace', page.url() === takeUrl);

  // ------------------------------------------------------------ layout
  check('shows the exam title', (await page.textContent('[data-testid=exam-title]')).startsWith('Phase 3 E2E'));
  check('shows the student ID', (await page.textContent('[data-testid=student-info]')).includes('65000001'));
  const timer = (await page.textContent('[data-testid=timer]')).trim();
  const [mm] = timer.split(':').map(Number);
  check('countdown starts near the 30-minute duration', /^\d\d:\d\d$/.test(timer) && mm >= 28 && mm <= 30, timer);
  check('shows points of the question', (await page.textContent('[data-testid=question-points]')).includes('10'));
  check('question description is rendered Markdown (table, code)', (await page.locator('section table').count()) === 1 && (await page.locator('section code:has-text("a")').count()) >= 1);
  const html = await page.content();
  check('raw HTML in the description is not rendered', (await page.locator('#rawhtml').count()) === 0 && (await page.evaluate(() => window.__xss)) === undefined);
  check('public example is shown', (await page.textContent('[data-testid=examples]')).includes('1 2'));
  check('hidden test case never reaches the page', !html.includes('HIDDEN-4002') && !html.includes('4000 2'));
  check('Monaco is served by the app, not a CDN', await page.evaluate(() =>
    [...document.scripts].some((s) => s.src.includes('/monaco/vs/')) && ![...document.scripts].some((s) => s.src.includes('jsdelivr'))));
  check('starter code is loaded', (await editorText(page)).includes('เขียนโค้ดที่นี่'));
  check('line numbers are shown', (await page.locator('.monaco-editor .line-numbers').count()) > 0);
  check('nothing saved yet', (await page.textContent('[data-testid=save-status]')).includes('ยังไม่มีการบันทึก'));
  await page.screenshot({ path: join(shots, 'p3-workspace.png') });

  // ------------------------------------------------------------ editing + save
  await typeInEditor(page, 'a, b = map(int, input().split())\nprint(a + b)\n');
  check('unsaved changes are shown', (await page.textContent('[data-testid=save-status]')).includes('ยังไม่ได้บันทึก'));
  await page.keyboard.press('ControlOrMeta+S');
  await waitSaved(page);
  const saved1 = await answer(q1);
  check('Ctrl+S saves the code to the database', saved1?.source_code === 'a, b = map(int, input().split())\nprint(a + b)\n', JSON.stringify(saved1));

  // syntax underline
  await page.keyboard.insertText('if a > b\n');
  await page.waitForSelector('.monaco-editor .squiggly-error', { timeout: 5000 }).catch(() => {});
  check('syntax errors are underlined (missing colon)', (await page.locator('.monaco-editor .squiggly-error').count()) > 0);
  await page.keyboard.press('ControlOrMeta+Z');
  await page.keyboard.press('ControlOrMeta+Z');

  // auto-completion
  await page.keyboard.insertText('pri');
  await page.keyboard.press('Control+Space');
  await page.waitForSelector('.suggest-widget.visible', { timeout: 5000 }).catch(() => {});
  check('auto-completion suggests print', (await page.locator('.suggest-widget.visible').textContent().catch(() => '')).includes('print'));
  await page.keyboard.press('Escape');
  await typeInEditor(page, 'a, b = map(int, input().split())\nprint(a + b)\n');

  // switching question saves the current one
  await page.click('[data-testid=nav-q2]');
  await page.waitForFunction(() => document.querySelector('[data-testid=question-title]')?.textContent === 'Max');
  await typeInEditor(page, 'print(max(map(int, input().split())))\n');
  await page.click('[data-testid=nav-q1]');
  await page.waitForTimeout(1500);
  const saved2 = await answer(q2);
  check('switching question saves the code', saved2?.source_code === 'print(max(map(int, input().split())))\n', JSON.stringify(saved2));
  check('question 1 keeps its code after switching', (await editorText(page)).includes('print(a + b)'));

  // theme + font size
  await page.click('[data-testid=theme-toggle]');
  check('dark theme', (await page.locator('.monaco-editor.vs-dark').count()) === 1);

  // ------------------------------------------------------------ resume
  await page.reload();
  await page.waitForSelector('.monaco-editor .view-lines', { timeout: 20000 });
  check('reload restores the saved code', (await editorText(page)).includes('print(a + b)'));
  check('theme preference is remembered', (await page.locator('.monaco-editor.vs-dark').count()) === 1);
  check('saved status shown after reload', (await page.textContent('[data-testid=save-status]')).includes('บันทึกแล้ว'));
  await page.goto(examUrl);
  check('exam page offers "continue"', (await page.locator('[data-testid=start-exam]').textContent()).includes('ทำข้อสอบต่อ'));
  await Promise.all([page.waitForURL('**/student/take/**'), page.click('[data-testid=start-exam]')]);
  const { data: logs } = await db.from('exam_activity_logs').select('event_type').eq('examination_id', examId).order('id');
  check('activity log has session_start and session_resume', JSON.stringify(logs?.map((l) => l.event_type)) === JSON.stringify(['session_start', 'session_resume']), JSON.stringify(logs));
  const { data: sess } = await db.from('examination_sessions').select('id, user_agent').eq('examination_id', examId).single();
  check('session records the browser', (sess?.user_agent ?? '').length > 0);

  // ------------------------------------------------------------ wrong computer clock
  const ctxClock = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  await ctxClock.addCookies(await ctx.cookies());
  const p2 = await ctxClock.newPage();
  await p2.clock.install({ time: new Date(Date.now() + 3 * 3600_000) });
  await p2.goto(takeUrl);
  await p2.waitForSelector('[data-testid=timer]');
  await p2.waitForTimeout(1500);
  const t2 = (await p2.textContent('[data-testid=timer]')).trim();
  check('countdown ignores a wrong computer clock (+3 h)', /^\d\d:\d\d$/.test(t2) && Number(t2.split(':')[0]) >= 27, t2);
  await ctxClock.close();

  // ------------------------------------------------------------ time is up
  must(await db.from('examination_sessions').update({ deadline_at: new Date(Date.now() + 6000).toISOString() }).eq('id', sess.id));
  await page.reload();
  await page.waitForSelector('.monaco-editor .view-lines', { timeout: 20000 });
  await page.waitForSelector('[data-testid=time-up]', { timeout: 15000 }).catch(() => {});
  check('time-up banner appears at the deadline', (await page.locator('[data-testid=time-up]').count()) === 1);
  check('timer shows time is up', (await page.textContent('[data-testid=timer]')).includes('หมดเวลา'));
  const before = await editorText(page);
  await page.click('.monaco-editor .view-lines');
  await page.keyboard.insertText('LATE');
  check('editor is read-only after the deadline', !(await editorText(page)).includes('LATE') && (await editorText(page)) === before);
  check('save button is disabled after the deadline', await page.locator('[data-testid=save-button]').isDisabled());
  const latest = await answer(q1);
  check('nothing changed in the database after the deadline', latest?.source_code === 'a, b = map(int, input().split())\nprint(a + b)\n');
  await page.goto(examUrl);
  check('exam page shows "view saved answers" after the deadline', (await page.locator('a:has-text("ดูคำตอบที่บันทึกไว้")').count()) === 1);
  await page.click('a:has-text("ดูคำตอบที่บันทึกไว้")');
  await page.waitForSelector('[data-testid=readonly-note]', { timeout: 15000 });
  check('saved answers open read-only', (await page.locator('[data-testid=save-button]').count()) === 0);
  await logout(page);

  // ------------------------------------------------------------ other students
  await login(page, '65000005');
  const resp = await page.goto(takeUrl);
  check('a student not in the course cannot open the workspace', resp.status() === 404 || !(await page.content()).includes('ผลบวกสองจำนวน'));
  await logout(page);

  // ------------------------------------------------------------ teacher preview
  await login(page, 'T001');
  await page.goto(`${BASE}/teacher/exams/${examId}`);
  await Promise.all([page.waitForURL('**/teacher/preview/**'), page.click('[data-testid=preview-exam]')]);
  await page.waitForSelector('.monaco-editor .view-lines', { timeout: 20000 });
  const previewHtml = await page.content();
  check('teacher preview shows the question', previewHtml.includes('ผลบวกสองจำนวน'));
  check('teacher preview hides hidden test cases', !previewHtml.includes('HIDDEN-4002'));
  check('teacher preview has no save button and no timer', (await page.locator('[data-testid=save-button]').count()) === 0 && (await page.locator('[data-testid=timer]').count()) === 0);
  check('teacher preview editor is editable', await (async () => {
    await typeInEditor(page, 'print("preview")');
    return (await editorText(page)).includes('preview');
  })());
  await page.screenshot({ path: join(shots, 'p3-preview.png') });

  const relevantErrors = consoleErrors.filter((e) => !/favicon|Failed to load resource.*404/.test(e));
  check('no browser console errors', relevantErrors.length === 0, relevantErrors.join(' | '));
} catch (e) {
  check('unexpected error', false, e.stack);
  await page.screenshot({ path: join(shots, 'p3-error.png') }).catch(() => {});
} finally {
  await browser.close();
  await db.from('examinations').delete().eq('id', examId);
}

console.log(results.join('\n'));
const failed = results.filter((r) => r.startsWith('FAIL')).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
