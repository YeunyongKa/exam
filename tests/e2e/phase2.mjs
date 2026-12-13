/**
 * Browser test of Phase 2 (courses, enrolment, Excel import, examinations,
 * questions, test cases, publishing). Needs the app running on BASE_URL and
 * the dev seed loaded (npm run seed:dev). Run: npm run test:e2e:phase2
 *
 * Every run uses a new course code and new student IDs, so it can be re-run
 * against the same database.
 */
import { chromium } from 'playwright';
import { tmpdir } from 'node:os';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tsImport } from 'tsx/esm/api';
import { readSheet } from 'read-excel-file/node';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const shots = process.env.SHOTS_DIR || tmpdir();
const run = String(Date.now()).slice(-5);
const COURSE = `E2E${run}`;
const S1 = `66${run}01`;
const S2 = `66${run}02`;
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${ok ? '' : extra}`);

const { buildXlsx } = await tsImport('../../src/lib/xlsx/write.ts', import.meta.url);

async function login(page, id, pw = 'DevPass1234') {
  await page.goto(BASE + '/login');
  await page.fill('#identifier', id);
  await page.fill('#password', pw);
  await Promise.all([page.waitForLoadState('networkidle'), page.click('form:has(#identifier) button[type=submit]')]);
  await page.waitForTimeout(500);
  // The checks below read Thai labels: switch the UI to Thai if needed.
  const toThai = page.locator('header button:has-text("ภาษาไทย")');
  if (await toThai.count()) {
    await toThai.click();
    await page.waitForSelector('header button:has-text("English")');
  }
}
async function logout(page) {
  await page.click('form button:has-text("ออกจากระบบ"), form button:has-text("Sign out")');
  await page.waitForURL('**/login');
}
const text = (page) => page.textContent('main');

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
let courseUrl = '';
let examUrl = '';
let newPassword = '';

try {
  // ------------------------------------------------------------ course
  await login(page, 'T001');
  check('teacher dashboard lists CS101', (await text(page)).includes('CS101'));
  await Promise.all([page.waitForURL('**/teacher/courses/new'), page.click('a:has-text("สร้างรายวิชา")')]);
  await page.fill('#code', COURSE.toLowerCase());
  await page.fill('#name', 'การเขียนโปรแกรม E2E');
  await page.fill('#academicYear', '2569');
  await page.selectOption('#semester', '2');
  await Promise.all([page.waitForURL(/\/teacher\/courses\/[0-9a-f-]{36}/), page.click('main form button[type=submit]')]);
  courseUrl = page.url().split('?')[0];
  check('teacher creates a course and becomes its owner', (await text(page)).includes(COURSE));

  // duplicate course code -> field error, input kept
  await page.goto(BASE + '/teacher/courses/new');
  await page.fill('#code', COURSE);
  await page.fill('#name', 'ซ้ำ');
  await page.fill('#academicYear', '2569');
  await page.selectOption('#semester', '2');
  await page.click('main form button[type=submit]');
  await page.waitForSelector('text=มีรายวิชารหัสนี้', { timeout: 10000 }).catch(() => {});
  check('duplicate course code is reported', (await text(page)).includes('มีรายวิชารหัสนี้'));
  check('form keeps typed values after an error', (await page.inputValue('#name')) === 'ซ้ำ');

  // ------------------------------------------------------------ enrol by ID
  await page.goto(courseUrl + '?tab=students');
  await page.fill('#studentIds', '65000005, 99999999');
  await page.click('form:has(#studentIds) button[type=submit]');
  await page.waitForSelector('text=ไม่พบรหัสต่อไปนี้', { timeout: 10000 }).catch(() => {});
  const enrolText = await text(page);
  check('enrol by ID adds existing student and lists unknown IDs', enrolText.includes('เพิ่มนักศึกษาเข้ารายวิชา 1 คน') && enrolText.includes('99999999'));
  check('enrolled student appears in the list', enrolText.includes('65000005'));

  // ------------------------------------------------------------ Excel import
  const file = join(tmpdir(), `students-${run}.xlsx`);
  writeFileSync(file, buildXlsx([{ name: 'รายชื่อ', rows: [
    [`รายชื่อนักศึกษา ${COURSE}`],
    [],
    ['ลำดับ', 'รหัสนักศึกษา', 'คำนำหน้า', 'ชื่อ', 'นามสกุล', 'อีเมล'],
    [1, Number(S1), 'นาย', 'ทดสอบ', 'นำเข้าหนึ่ง', ''],
    [2, S2, 'นางสาว', 'ทดสอบ', 'นำเข้าสอง', ''],
    [3, '65000001', 'นาย', 'ชื่อในไฟล์', 'ต่างจากระบบ', ''],
    [4, '65000005', '', 'อยู่แล้ว', '', ''],
    [5, 'bad id', '', 'ผิด', '', ''],
  ] }]));
  await page.click('a:has-text("นำเข้าจาก Excel")');
  await page.waitForURL('**/import');
  await page.setInputFiles('#import-file', file);
  await page.click('button:has-text("ตรวจสอบไฟล์")');
  await page.waitForSelector('text=ผลการตรวจสอบไฟล์', { timeout: 15000 });
  const preview = await text(page);
  check('preview: 2 new accounts', preview.includes('สร้างบัญชีใหม่: 2'), preview.slice(0, 400));
  check('preview: existing account to enrol', preview.includes('มีบัญชีแล้ว เพิ่มเข้ารายวิชา: 1'));
  check('preview: already enrolled', preview.includes('อยู่ในรายวิชาแล้ว: 1'));
  check('preview: invalid row reported', preview.includes('รหัสนักศึกษาไม่ถูกต้อง'));
  check('preview: shows name already in the system', preview.includes('ชื่อในระบบ: นักศึกษา ทดสอบ 1'));
  await page.screenshot({ path: `${shots}/p2-import-preview.png`, fullPage: true });

  await page.click('button:has-text("ยืนยันนำเข้า 3 รายการ")');
  await page.waitForSelector('text=ผลการนำเข้า', { timeout: 60000 });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('button:has-text("ดาวน์โหลดรหัสผ่าน")'),
  ]);
  const credPath = join(tmpdir(), `cred-${run}.xlsx`);
  await download.saveAs(credPath);
  const cred = await readSheet(readFileSync(credPath));
  const row = cred.find((r) => String(r[0]) === S1);
  newPassword = row ? String(row[2]) : '';
  check('credentials file lists generated passwords', cred.length === 3 && /^[a-z2-9]{4}-[a-z2-9]{4}$/.test(newPassword), JSON.stringify(cred));
  await page.screenshot({ path: `${shots}/p2-import-result.png`, fullPage: true });

  await page.goto(courseUrl + '?tab=students');
  const studentsText = await text(page);
  check('imported students are enrolled', studentsText.includes(S1) && studentsText.includes(S2) && studentsText.includes('65000001'));
  check('enrolment count', studentsText.includes('ทั้งหมด 4 คน'));
  await page.screenshot({ path: `${shots}/p2-students.png`, fullPage: true });

  // ------------------------------------------------------------ examination
  await page.goto(courseUrl);
  await Promise.all([page.waitForURL('**/teacher/exams/new**'), page.click('a:has-text("สร้างการสอบ")')]);
  await page.fill('#title', 'สอบย่อย 1');
  await page.fill('#instructions', 'ทำทุกข้อ ส่งก่อนหมดเวลา');
  await page.fill('#startAt', '2030-01-10T09:00');
  await page.fill('#endAt', '2030-01-10T08:00');
  await page.click('main form button[type=submit]');
  await page.waitForSelector('text=เวลาสิ้นสุดต้องหลังเวลาเริ่ม', { timeout: 10000 }).catch(() => {});
  check('exam form validates end after start', (await text(page)).includes('เวลาสิ้นสุดต้องหลังเวลาเริ่ม'));
  await page.fill('#endAt', '2030-01-10T12:00');
  // Programming questions need a language (none is ticked by default).
  await page.check('input[name=languages][value=python3]');
  await Promise.all([page.waitForURL(/\/teacher\/exams\/[0-9a-f-]{36}$/), page.click('main form button[type=submit]')]);
  examUrl = page.url();
  const examText = await text(page);
  check('exam created as draft', examText.includes('ฉบับร่าง') && examText.includes('สอบย่อย 1'));
  check('times shown in Bangkok time', (await page.inputValue('#startAt')) === '2030-01-10T09:00');
  check('readiness lists missing questions', examText.includes('ยังไม่มีโจทย์'));

  await page.click('button:has-text("เผยแพร่")');
  await page.waitForSelector('[role=alert]:has-text("ยังไม่พร้อม")', { timeout: 10000 }).catch(() => {});
  check('publishing an incomplete exam is refused', (await text(page)).includes('การสอบยังไม่พร้อมเผยแพร่'));

  // question
  await Promise.all([page.waitForURL('**/questions/new'), page.click('a:has-text("เพิ่มโจทย์")')]);
  // A new question starts as multiple choice; programming is one click away.
  await page.goto(page.url() + '?type=code');
  await page.fill('#title', 'ผลบวก');
  await page.fill('#description', 'รับจำนวนเต็มสองจำนวน แล้วพิมพ์ผลบวก');
  await page.fill('#maxScore', '10');
  await Promise.all([page.waitForURL(/questions\/[0-9a-f-]{36}$/), page.click('form:has(#title) button[type=submit]')]);
  check('question created', (await text(page)).includes('ยังไม่มี test case'));

  // test cases: one public, one hidden
  const addForm = page.locator('div.border-dashed form');
  await addForm.locator('textarea[name=input]').fill('1 2');
  await addForm.locator('textarea[name=expectedOutput]').fill('3');
  await addForm.locator('input[name=isHidden]').uncheck();
  await addForm.locator('button[type=submit]').click();
  await page.waitForSelector('text=Test case 1', { timeout: 10000 });
  await page.locator('div.border-dashed form textarea[name=input]').fill('40 2');
  await page.locator('div.border-dashed form textarea[name=expectedOutput]').fill('42');
  await page.locator('div.border-dashed form button[type=submit]').click();
  await page.waitForSelector('text=Test case 2', { timeout: 10000 });
  const qText = await text(page);
  check('public and hidden test cases saved', qText.includes('public') && qText.includes('ซ่อน') && qText.includes('Test case (2)'));
  check('new test case form is cleared after save', (await page.locator('div.border-dashed form textarea[name=input]').inputValue()) === '');
  await page.screenshot({ path: `${shots}/p2-question.png`, fullPage: true });

  // second question, then reorder
  await page.goto(examUrl + '/questions/new?type=code');
  await page.fill('#title', 'ผลคูณ');
  await Promise.all([page.waitForURL(/questions\/[0-9a-f-]{36}$/), page.click('form:has(#title) button[type=submit]')]);
  await page.locator('div.border-dashed form textarea[name=expectedOutput]').fill('6');
  await page.locator('div.border-dashed form button[type=submit]').click();
  await page.waitForSelector('text=Test case 1', { timeout: 10000 });
  await page.goto(examUrl);
  await page.click('button[title="เลื่อนขึ้น"]');
  await page.waitForTimeout(1500);
  const order = (await page.locator('ol li a.font-medium').allTextContents()).filter(Boolean);
  check('questions reorder', order.join('|') === 'ผลคูณ|ผลบวก', order.join('|'));

  await page.click('button:has-text("เผยแพร่")');
  await page.waitForSelector('h1:has-text("เผยแพร่แล้ว")', { timeout: 10000 }).catch(() => {});
  check('complete exam publishes', (await page.textContent('h1')).includes('เผยแพร่แล้ว'));
  await page.screenshot({ path: `${shots}/p2-exam.png`, fullPage: true });

  // duplicate
  await Promise.all([page.waitForURL((u) => u.href !== examUrl, { timeout: 10000 }), page.click('button:has-text("ทำสำเนาการสอบ")')]);
  const dupText = await text(page);
  check('duplicate creates a draft copy with questions', dupText.includes('(สำเนา)') && dupText.includes('ฉบับร่าง') && dupText.includes('ผลคูณ'));
  // delete the copy
  await page.click('button:has-text("ลบการสอบ")');
  await Promise.all([page.waitForURL(/\/teacher\/courses\/[0-9a-f-]{36}/), page.click('button:has-text("ใช่")')]);
  check('draft copy deleted', !(await text(page)).includes('(สำเนา)'));
  await logout(page);

  // ------------------------------------------------------------ access
  await login(page, 'T002');
  const t2 = await page.goto(courseUrl);
  check('other teacher cannot open the course', t2.status() === 404);
  check('other teacher does not list the course', !(await (await page.goto(BASE + '/teacher'), text(page))).includes(COURSE));
  await logout(page);

  // admin assigns teacher2
  await login(page, 'ADM001');
  await page.goto(courseUrl + '?tab=teachers');
  const t2option = await page.locator('#teacherId option', { hasText: 'T002' }).getAttribute('value');
  await page.selectOption('#teacherId', t2option);
  await page.selectOption('#role', 'assistant');
  await page.click('form:has(#teacherId) button[type=submit]');
  await page.waitForSelector('text=มอบหมายอาจารย์เรียบร้อย', { timeout: 10000 }).catch(() => {});
  check('admin assigns a teacher', (await text(page)).includes('ผู้ช่วยสอน'));
  await page.screenshot({ path: `${shots}/p2-teachers.png`, fullPage: true });
  await logout(page);
  await login(page, 'T002');
  check('assigned teacher now sees the course', (await page.goto(courseUrl)).status() === 200);
  await logout(page);

  // ------------------------------------------------------------ student view
  await login(page, S1, newPassword);
  check('imported student signs in with the generated password', page.url().endsWith('/student'), page.url());
  const sText = await text(page);
  check('student sees the published exam', sText.includes('สอบย่อย 1') && sText.includes(COURSE));
  await page.click('a:has-text("สอบย่อย 1")');
  await page.waitForURL('**/student/exams/*');
  const detail = await text(page);
  check('student exam page shows instructions, hides questions before start',
    detail.includes('ทำทุกข้อ') && detail.includes('โจทย์จะแสดงเมื่อถึงเวลาเริ่มสอบ') && !detail.includes('ผลบวก'));
  await page.screenshot({ path: `${shots}/p2-student-exam.png`, fullPage: true });
  check('student cannot open teacher exam page', (await page.goto(examUrl), page.url()).endsWith('/student'));
  await logout(page);
} catch (e) {
  check('unexpected error', false, e instanceof Error ? e.stack : String(e));
  await page.screenshot({ path: `${shots}/p2-error.png`, fullPage: true }).catch(() => {});
} finally {
  await browser.close();
}

console.log(results.join('\n'));
const failed = results.filter((r) => r.startsWith('FAIL')).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
