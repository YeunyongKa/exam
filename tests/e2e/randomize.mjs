/**
 * Browser test of questions drawn per student. Needs the app running on
 * BASE_URL, the dev seed loaded (npm run seed:dev) and .env.local pointing
 * at the same LOCAL Supabase. Run: npm run test:e2e:randomize
 *
 * The teacher sets difficulty in the bank (several at once), adds a random
 * group from the bank (mode B, 4 of 8 easy), picks two hard questions that
 * everyone gets, chooses "easy first" ordering, and publishes. Two students
 * start: each sees 6 questions, easy ones first, from their own draw, and
 * the results page marks the questions a student did not get.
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

const run = String(Date.now()).slice(-5);
const { data: course } = await db.from('courses').select('id').eq('code', 'CS101').single();
const { data: teacher } = await db.from('profiles').select('id').eq('staff_id', 'T001').single();
const examId = crypto.randomUUID();
const catId = crypto.randomUUID();
const iso = (m) => new Date(Date.now() + m * 60_000).toISOString();
must(await db.from('examinations').insert({
  id: examId, course_id: course.id, title: `ทดสอบย่อย บทที่ 1 (${run})`,
  start_at: iso(-5), end_at: iso(120), created_by: teacher.id, require_fullscreen: false,
}));
must(await db.from('question_bank_categories').insert({ id: catId, owner_id: teacher.id, name: `บทที่ 1 (${run})` }));
const tf = (title, level, score) => ({
  category_id: catId, created_by: teacher.id, question_type: 'true_false', title, description: `${title}: ข้อความนี้ถูกต้อง`,
  content: {}, answer_key: { correct: true }, max_score: score, difficulty: level,
});
must(await db.from('question_bank_items').insert([
  // The first four easy questions have no level yet: the teacher sets it in the bank.
  ...Array.from({ length: 8 }, (_, i) => tf(`ง่าย ${String(i + 1).padStart(2, '0')}`, i < 4 ? null : 'easy', 1)),
  ...Array.from({ length: 2 }, (_, i) => tf(`ยาก ${i + 1}`, 'hard', 3)),
]));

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

  // Bank: tick the four easy questions without a level and set "ง่าย".
  await page.goto(`${BASE}/teacher/bank?c=${catId}&level=none`);
  await page.locator('[data-testid=bank-item]').first().waitFor();
  check('filter shows the 4 questions without a level', (await page.locator('[data-testid=bank-item]').count()) === 4);
  await page.locator('#bank-level-level').selectOption('easy');
  await page.check('form#bank-level input[type=checkbox][aria-label]');
  await page.click('[data-testid=bank-set-level]');
  // Filtered by "no level": the list empties once they have one.
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=bank-item]').length === 0);
  await page.goto(`${BASE}/teacher/bank?c=${catId}`);
  const easyBadges = await page.locator('[data-testid=bank-item] [data-testid=difficulty]:has-text("ง่าย")').count();
  check('bulk difficulty set in the bank', easyBadges === 8, String(easyBadges));
  await page.screenshot({ path: join(shots, 'randomize-bank.png'), fullPage: true });

  // Exam ← bank: a random group of 4 out of the 8 easy questions.
  await page.goto(`${BASE}/teacher/exams/${examId}/bank?c=${catId}`);
  const group = page.locator('#group');
  await group.locator(`input[name=categoryId][value="${catId}"]`).check();
  await group.locator('#group-count').fill('9');
  await group.locator('[data-testid=bank-add-group]').click();
  await group.locator('[role=alert]').waitFor();
  check('a group larger than the pool is refused', (await group.locator('[role=alert]').textContent()).includes('8'));
  await group.locator('#group-count').fill('4');
  await group.locator('#group-label').fill('บทที่ 1 ง่าย');
  await group.locator('[data-testid=bank-add-group]').click();
  await page.waitForSelector('#group [role=status], #group .bg-emerald-50, #group :text("เพิ่มกลุ่มแล้ว")');
  // Mode A part: the two hard questions, picked by hand, go to everyone.
  await page.goto(`${BASE}/teacher/exams/${examId}/bank?c=${catId}`);
  await page.check('input[name=itemId][aria-label="ยาก 1"]');
  await page.check('input[name=itemId][aria-label="ยาก 2"]');
  await page.click('[data-testid=bank-add-selected]');
  await page.waitForSelector(':text("เพิ่มแล้ว"), :text("Added")', { timeout: 10_000 }).catch(() => {});

  // Exam page: easy first, shuffled within each level.
  await page.goto(`${BASE}/teacher/exams/${examId}`);
  await page.check('input[name=questionOrder][value=by_level]');
  await page.click('[data-testid=save-question-order]');
  await page.waitForSelector('[data-testid=randomize-card] :text("บันทึกแล้ว")');
  await page.reload();
  const card = await page.textContent('[data-testid=randomize-card]');
  check('exam page shows mode B and the per-student total', card.includes('แบบ B') && card.includes('แต่ละคนได้ 6 ข้อ คะแนนเต็ม 10'), card);
  check('group shows 4 of 8', card.includes('สุ่มให้แต่ละคน 4 จาก 8 ข้อ'), card);
  await page.screenshot({ path: join(shots, 'randomize-exam.png'), fullPage: true });

  const pub = await db.from('examinations').update({ status: 'published', show_scores_to_students: true }).eq('id', examId);
  check('exam publishes', !pub.error, pub.error?.message);
  await logout(page);

  // ------------------------------------------------------------ students
  const seen = [];
  for (const sid of ['65000001', '65000002']) {
    await login(page, sid);
    await page.goto(`${BASE}/student/exams/${examId}`);
    await Promise.all([page.waitForURL(`**/student/take/${examId}`), page.click('[data-testid=start-exam]')]);
    await page.waitForLoadState('networkidle');
    const { data: session } = await db.from('examination_sessions').select('id, student:profiles!inner(student_id)')
      .eq('examination_id', examId).eq('student.student_id', sid).single();
    const { data: own } = await db.from('examination_session_questions')
      .select('position, question:examination_questions (title, difficulty)').eq('session_id', session.id).order('position');
    const titles = own.map((r) => r.question.title);
    seen.push(titles);
    check(`${sid} gets 6 questions, easy first`, titles.length === 6 && titles.slice(4).every((t) => t.startsWith('ยาก')), titles.join());
    const body = await page.textContent('body');
    check(`${sid} workspace shows their first question`, body.includes(titles[0]), titles[0]);
    const others = (await db.from('examination_questions').select('title').eq('examination_id', examId)).data
      .map((q) => q.title).filter((t) => !titles.includes(t));
    check(`${sid} never sees questions they did not get`, others.every((t) => !body.includes(`${t}:`)), others.join());
    await page.screenshot({ path: join(shots, `randomize-student-${sid}.png`), fullPage: false });
    // Reopening shows the same set.
    await page.goto(`${BASE}/student/exams/${examId}`);
    const list = await page.textContent('body');
    check(`${sid} exam page lists their own questions`, titles.every((t) => list.includes(t)));
    await logout(page);
  }
  check('students see the hard questions both', seen.every((s) => s.filter((t) => t.startsWith('ยาก')).length === 2));

  // ------------------------------------------------------------ results
  await login(page, 'T001');
  await page.goto(`${BASE}/teacher/exams/${examId}/submissions`);
  const notAssigned = await page.locator('[data-testid=not-assigned]').count();
  check('results mark the questions a student did not get', notAssigned === 8, String(notAssigned));
  const head = await page.textContent('[data-testid=submissions-table] thead');
  check('total is out of the per-student full score', head.includes('/10'), head);
  await page.screenshot({ path: join(shots, 'randomize-results.png'), fullPage: true });
} catch (e) {
  check('no exception', false, e.stack);
  await page.screenshot({ path: join(shots, 'randomize-error.png'), fullPage: true }).catch(() => {});
} finally {
  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  await db.from('examinations').delete().eq('id', examId);
  await db.from('question_bank_categories').delete().eq('id', catId);
}

console.log(results.join('\n'));
if (results.some((r) => r.startsWith('FAIL'))) process.exit(1);
