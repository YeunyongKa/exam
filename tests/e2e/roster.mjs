/**
 * Browser test: import a reg.up.ac.th roster CSV into a course, default
 * passwords <student ID>@<First name>, "must change password at first
 * sign-in", re-import (no duplicates, optional rename), and a teacher
 * resetting a student's password. Needs the app on BASE_URL and the dev seed
 * (npm run seed:dev). Run: npm run test:e2e:roster
 *
 * Every run uses a new course code and new student IDs (made-up people), so
 * it can be re-run against the same database.
 */
import { chromium } from 'playwright';
import { tmpdir } from 'node:os';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { readSheet } from 'read-excel-file/node';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const shots = process.env.SHOTS_DIR || tmpdir();
const run = String(Date.now()).slice(-5);
const COURSE = `ROS${run}`;
const S1 = `68${run}1`;
const S2 = `68${run}2`;
const S3 = `68${run}3`;
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${ok ? '' : extra}`);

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
  await page.click('form button:has-text("ออกจากระบบ"), form button:has-text("Sign out")');
  await page.waitForURL('**/login');
}
const text = (page) => page.textContent('main');

const HEADER = 'STUDENT_CODE,NAME_TH,NAME_EN,COURSE_CODE,COURSE_NAME_TH,COURSE_NAME_EN';
const PROGRAM = '210701065,หลักสูตรวิทยาศาสตรบัณฑิต สาขาวิชาเทคโนโลยีสารสนเทศ,Bachelor of Science Program in Information Technology';
function regFile(name, lines) {
  const dir = join(tmpdir(), `roster-${run}-${Math.random().toString(36).slice(2, 6)}`);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, '﻿' + [HEADER, ...lines.map((l) => `${l},${PROGRAM}`)].join('\n') + '\n');
  return path;
}

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();

try {
  // ------------------------------------------------------------ course
  await login(page, 'T001');
  await page.goto(BASE + '/teacher/courses/new');
  await page.fill('#code', COURSE);
  await page.fill('#name', 'ทดสอบนำเข้ารายชื่อ reg');
  await page.fill('#academicYear', '2569');
  await page.selectOption('#semester', '2');
  await Promise.all([page.waitForURL(/\/teacher\/courses\/[0-9a-f-]{36}/), page.click('main form button[type=submit]')]);
  const courseUrl = page.url().split('?')[0];

  // ------------------------------------------------------------ import
  const file = regFile(`2569_2_${COURSE}_SEC_1.csv`, [
    `${S1},นายสมชาย ใจดี,Mr. SOMCHAI  JAIDEE`,
    `${S2},นางสาวสมหญิง รักเรียน,Miss SOMYING  RAK-RIAN`,
    `${S3},นางมาลี ดีงาม,`,
  ]);
  await page.goto(courseUrl + '/import');
  await page.setInputFiles('#import-file', file);
  await page.check('text=ให้นักศึกษาเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งแรก');
  await page.click('button:has-text("ตรวจสอบไฟล์")');
  await page.waitForSelector('text=ผลการตรวจสอบไฟล์', { timeout: 15000 });
  let t = await text(page);
  check('reg CSV is recognised: 3 new accounts', t.includes('สร้างบัญชีใหม่: 3'), t.slice(0, 600));
  check('file name read as course / term / section', t.includes(`ไฟล์จาก reg: วิชา ${COURSE} ภาค 2/2569 หมู่เรียน 1`));
  check('preview shows the English name', t.includes('SOMCHAI JAIDEE'));
  check('preview shows password types', t.includes('รหัส@ชื่ออังกฤษ') && t.includes('รหัสผ่านสุ่ม'));
  await page.screenshot({ path: `${shots}/roster-preview.png`, fullPage: true });

  await page.click('button:has-text("ยืนยันนำเข้า 3 รายการ")');
  await page.waitForSelector('text=ผลการนำเข้า', { timeout: 60000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("ดาวน์โหลดรหัสผ่าน")')]);
  const credPath = join(tmpdir(), `roster-cred-${run}.xlsx`);
  await download.saveAs(credPath);
  const cred = await readSheet(readFileSync(credPath));
  const pw = Object.fromEntries(cred.slice(1).map((r) => [String(r[0]), String(r[2])]));
  check('default password is ID@Firstname', pw[S1] === `${S1}@Somchai` && pw[S2] === `${S2}@Somying`, JSON.stringify(cred));
  check('no English name -> random password', /^[a-z2-9]{4}-[a-z2-9]{4}$/.test(pw[S3] ?? ''), JSON.stringify(cred));
  await page.screenshot({ path: `${shots}/roster-result.png`, fullPage: true });

  // ------------------------------------------------------------ re-import
  await page.click('button:has-text("นำเข้าไฟล์อื่น")');
  await page.setInputFiles('#import-file', file);
  await page.click('button:has-text("ตรวจสอบไฟล์")');
  await page.waitForSelector('text=ผลการตรวจสอบไฟล์', { timeout: 15000 });
  t = await text(page);
  check('re-import: everyone already enrolled, nothing to do', t.includes('อยู่ในรายวิชาแล้ว: 3') && t.includes('ไม่มีรายการที่ต้องนำเข้า'), t.slice(0, 600));

  const renamedFile = regFile(`2569_2_${COURSE}_SEC_1.csv`, [
    `${S1},นายสมชาย ใจดี,Mr. SOMCHAI  JAIDEE`,
    `${S2},นางสาวสมหญิง รักเรียนมาก,Miss SOMYING  RAK-RIAN`,
  ]);
  await page.setInputFiles('#import-file', renamedFile);
  await page.click('button:has-text("ตรวจสอบไฟล์")');
  await page.waitForSelector('button:has-text("ตรวจสอบไฟล์"):not([disabled])', { timeout: 30000 });
  await page.waitForSelector('text=ผลการตรวจสอบไฟล์', { timeout: 15000 });
  t = await text(page);
  check('changed name is shown but not applied by default', t.includes('ชื่อในระบบ: นางสาวสมหญิง รักเรียน') && t.includes('ไม่มีรายการที่ต้องนำเข้า'), t.slice(0, 900));
  await page.check('text=ปรับชื่อของบัญชีที่มีอยู่แล้วให้ตรงกับไฟล์');
  await page.waitForSelector('text=ปรับชื่อ: 1', { timeout: 15000 }).catch(() => {});
  t = await text(page);
  check('update names: preview counts 1 rename', t.includes('ปรับชื่อ: 1') && t.includes('จะเปลี่ยนจากชื่อเดิม'), t.slice(0, 600));
  await page.click('button:has-text("ยืนยันนำเข้า 1 รายการ")');
  await page.waitForSelector('text=ผลการนำเข้า', { timeout: 60000 });

  await page.goto(courseUrl + '?tab=students');
  t = await text(page);
  check('roster has 3 students, no duplicates', t.includes('ทั้งหมด 3 คน'), t.slice(0, 400));
  check('rename applied', t.includes('นางสาวสมหญิง รักเรียนมาก'));
  check('students flagged as still on initial password', t.includes('ยังไม่เปลี่ยนรหัสผ่าน'));

  // file of another course -> warning
  await page.goto(courseUrl + '/import');
  await page.setInputFiles('#import-file', regFile('2569_1_9999999_SEC_3.csv', [`${S1},นายสมชาย ใจดี,Mr. SOMCHAI  JAIDEE`]));
  await page.click('button:has-text("ตรวจสอบไฟล์")');
  await page.waitForSelector('text=ผลการตรวจสอบไฟล์', { timeout: 15000 });
  check('file of another course is flagged', (await text(page)).includes('ไม่ตรงกับรายวิชานี้'));
  await logout(page);

  // ------------------------------------------------------------ student: forced change
  await login(page, S1, `${S1}@Somchai`);
  check('student signs in with ID@Firstname and must change password', page.url().includes('/account') && (await text(page)).includes('กรุณาตั้งรหัสผ่านใหม่'), page.url());
  await page.goto(BASE + '/student');
  check('other pages redirect to My account until changed', page.url().includes('/account?required=password'), page.url());
  await page.screenshot({ path: `${shots}/roster-must-change.png`, fullPage: true });
  await page.fill('#currentPassword', `${S1}@Somchai`);
  await page.fill('#newPassword', 'MyOwnPass123');
  await page.fill('#confirmPassword', 'MyOwnPass123');
  await page.click('form:has(#newPassword) button[type=submit]');
  await page.waitForURL('**/student', { timeout: 15000 }).catch(() => {});
  check('after changing, the student goes on to the dashboard', page.url().endsWith('/student') && (await text(page)).includes(COURSE), page.url());
  await logout(page);

  // ------------------------------------------------------------ teacher reset
  await login(page, 'T001');
  await page.goto(courseUrl + '?tab=students');
  const row = page.locator('tr', { hasText: S1 });
  check('flag cleared after the student changed password', !(await row.textContent()).includes('ยังไม่เปลี่ยนรหัสผ่าน'));
  await row.locator('button:has-text("รีเซ็ตรหัสผ่าน")').click();
  await row.locator('button:has-text("ตั้งรหัสผ่าน")').click();
  await row.locator('text=ตั้งรหัสผ่านใหม่แล้ว').waitFor({ timeout: 15000 });
  check('teacher resets to the default password', (await row.textContent()).includes(`${S1}@Somchai`));
  await page.screenshot({ path: `${shots}/roster-reset.png`, fullPage: true });

  const row3 = page.locator('tr', { hasText: S3 });
  await row3.locator('button:has-text("รีเซ็ตรหัสผ่าน")').click();
  check('no English name: default option disabled', await row3.locator('input[value=default]').isDisabled());
  await row3.locator('input[name=password]').fill('short');
  await row3.locator('button:has-text("ตั้งรหัสผ่าน")').click();
  await row3.locator('text=รหัสผ่านต้อง, text=สั้น').first().waitFor({ timeout: 10000 }).catch(() => {});
  check('custom password is validated', /สั้น|ต้องมี/.test(await row3.textContent()), await row3.textContent());
  await row3.locator('input[name=password]').fill('Custom2026x');
  await row3.locator('button:has-text("ตั้งรหัสผ่าน")').click();
  await row3.locator('text=ตั้งรหัสผ่านใหม่แล้ว').waitFor({ timeout: 15000 });
  await logout(page);

  await login(page, S1, `${S1}@Somchai`);
  check('reset password works and asks to change again', page.url().includes('/account?required=password'), page.url());
  await logout(page);
  await login(page, S3, 'Custom2026x');
  check('custom reset password works', page.url().includes('/account'), page.url());
  await logout(page);

  // another teacher cannot reset (not a teacher of the course)
  await login(page, 'T002');
  await page.goto(courseUrl + '?tab=students');
  check('other teacher cannot open the course', !(await page.content()).includes(S1));
} catch (e) {
  check('no unexpected error', false, e instanceof Error ? e.stack : String(e));
  await page.screenshot({ path: `${shots}/roster-error.png`, fullPage: true }).catch(() => {});
} finally {
  await browser.close();
}

console.log(results.join('\n'));
const failed = results.filter((r) => r.startsWith('FAIL')).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
