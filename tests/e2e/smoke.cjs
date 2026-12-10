/**
 * Browser smoke test of Phase 1 (login, role guards, user management,
 * language switch, password change). Needs the app running on BASE_URL and
 * the dev seed loaded (npm run seed:dev). Run: npm run test:e2e
 * Browser: `npx playwright install chromium` once, or set CHROME_PATH.
 * Re-running within 15 minutes trips the password-change rate limit
 * (5 per user) for 65000002: run `npm run seed:dev` and wait, or reset the DB.
 */
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const shots = process.env.SHOTS_DIR || require('os').tmpdir();
const results = [];
const check = (name, ok, extra='') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };

async function login(page, id, pw) {
  await page.goto(BASE + '/login');
  await page.fill('#identifier', id);
  await page.fill('#password', pw);
  await Promise.all([page.waitForLoadState('networkidle'), page.click('form:has(#identifier) button[type=submit]')]);
  await page.waitForTimeout(800);
}
async function logout(page) {
  await page.click('form button:has-text("ออกจากระบบ"), form button:has-text("Sign out")');
  await page.waitForURL('**/login');
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();

  // unauthenticated redirect
  await page.goto(BASE + '/teacher');
  check('unauth redirect to login with next', page.url().includes('/login?next=%2Fteacher'), page.url());
  await page.screenshot({ path: `${shots}/01-login.png` });

  // wrong password
  await login(page, '65000001', 'wrongpass1');
  await page.waitForSelector('form [role=alert]', { timeout: 10000 }).catch(() => {});
  const err = await page.locator('form [role=alert]').textContent().catch(() => '');
  check('wrong password shows generic error', /ไม่ถูกต้อง|Incorrect/.test(err), err);
  // unknown id same message
  await login(page, '99999999', 'wrongpass1');
  await page.waitForSelector('form [role=alert]', { timeout: 10000 }).catch(() => {});
  const err2 = await page.locator('form [role=alert]').textContent().catch(() => '');
  check('unknown id shows same generic error', err.length > 0 && err === err2, err2);

  // student login by student ID
  await login(page, '65000001', 'DevPass1234');
  check('student lands on /student', page.url().endsWith('/student'), page.url());
  const body = await page.textContent('main');
  check('student sees enrolled CS101', body.includes('CS101'));
  await page.screenshot({ path: `${shots}/02-student.png`, fullPage: true });
  await page.goto(BASE + '/admin/users');
  check('student blocked from /admin/users', page.url().endsWith('/student'), page.url());
  await page.goto(BASE + '/teacher');
  check('student blocked from /teacher', page.url().endsWith('/student'), page.url());
  await logout(page);

  // student 5 not enrolled
  await login(page, '65000005', 'DevPass1234');
  check('unenrolled student sees no CS101', !(await page.textContent('main')).includes('CS101'));
  await logout(page);

  // teacher by staff id
  await login(page, 't001', 'DevPass1234');
  check('teacher (staff ID) lands on /teacher', page.url().endsWith('/teacher'), page.url());
  const tbody = await page.textContent('main');
  const cells = await page.locator('tbody tr td').allTextContents();
  check('teacher sees CS101 with 4 enrolled', cells[0].includes('CS101') && cells[2].trim() === '4', JSON.stringify(cells));
  await page.screenshot({ path: `${shots}/03-teacher.png`, fullPage: true });
  await page.goto(BASE + '/admin');
  check('teacher blocked from /admin', page.url().endsWith('/teacher'), page.url());
  await logout(page);

  // admin by email, with next param
  await page.goto(BASE + '/admin/users');
  await page.fill('#identifier', 'admin@dev.exam.local');
  await page.fill('#password', 'DevPass1234');
  await Promise.all([page.waitForURL('**/admin/users'), page.click('form:has(#identifier) button[type=submit]')]);
  check('admin redirected back to next=/admin/users', page.url().endsWith('/admin/users'), page.url());

  // create a student
  const sid = 'E2E' + Date.now().toString().slice(-6);
  await page.selectOption('#new-role', 'student');
  await page.fill('#new-fullName', 'นักศึกษา E2E');
  await page.fill('#new-studentId', sid.toLowerCase());
  await page.fill('#new-password', 'Start1234');
  await page.click('form:has(#new-role) button[type=submit]');
  await page.waitForSelector('[role=status]', { timeout: 10000 }).catch(() => {});
  const created = await page.locator('[role=status]').first().textContent().catch(() => '');
  check('admin creates student', /เรียบร้อย|created/i.test(created), created);
  // duplicate
  await page.selectOption('#new-role', 'student');
  await page.fill('#new-fullName', 'dup');
  await page.fill('#new-studentId', sid);
  await page.fill('#new-password', 'Start1234');
  await page.click('form:has(#new-role) button[type=submit]');
  await page.waitForTimeout(1500);
  const dupText = await page.locator('#new-studentId-error').textContent().catch(() => '');
  check('duplicate student ID rejected', /มีอยู่|exists/.test(dupText), dupText);
  // weak password
  await page.fill('#new-studentId', sid + 'X');
  await page.fill('#new-password', 'short');
  await page.click('form:has(#new-role) button[type=submit]');
  await page.waitForTimeout(1500);
  const pwText = await page.locator('#new-password-error').textContent().catch(() => '');
  check('weak password rejected', pwText.length > 0, pwText);

  // search and suspend the new student
  await page.goto(BASE + '/admin/users?q=' + sid);
  await page.screenshot({ path: `${shots}/04-admin-users.png`, fullPage: true });
  await page.click('summary');
  await page.uncheck('input[name=isActive]');
  await page.click('details[open] button[type=submit]');
  await page.waitForSelector('details[open] [role=status]', { timeout: 10000 }).catch(() => {});
  check('admin suspends user', (await page.locator('details[open] [role=status]').count()) > 0);

  // admin cannot demote self
  await page.goto(BASE + '/admin/users?q=admin@dev');
  await page.click('summary');
  const disabled = await page.locator('details[open] select[name=role]').isDisabled();
  check('own role select disabled for admin', disabled);
  await page.goto(BASE + '/admin');
  await page.screenshot({ path: `${shots}/05-admin.png`, fullPage: true });

  // switch language to English
  await page.click('button:has-text("English")');
  await page.waitForTimeout(800);
  check('language switches to English', (await page.textContent('header')).includes('Sign out'));
  await page.screenshot({ path: `${shots}/06-admin-en.png`, fullPage: true });
  await page.click('button:has-text("ภาษาไทย")');
  await page.waitForTimeout(800);
  await logout(page);

  // suspended student cannot log in
  await login(page, sid, 'Start1234');
  const susp = await page.locator('form [role=alert]').textContent().catch(() => '');
  check('suspended user cannot sign in', page.url().includes('/login'), susp);

  // change password flow as student 2
  await login(page, '65000002', 'DevPass1234');
  await page.goto(BASE + '/account');
  await page.fill('#currentPassword', 'wrong1234');
  await page.fill('#newPassword', 'NewPass5678');
  await page.fill('#confirmPassword', 'NewPass5678');
  await page.click('form:has(#currentPassword) button[type=submit]');
  await page.waitForTimeout(1500);
  check('wrong current password rejected', (await page.locator('#currentPassword-error').count()) > 0);
  await page.fill('#currentPassword', 'DevPass1234');
  await page.fill('#newPassword', 'NewPass5678');
  await page.fill('#confirmPassword', 'NewPass5678');
  await page.click('form:has(#currentPassword) button[type=submit]');
  await page.waitForTimeout(2000);
  check('password changed', (await page.locator('form:has(#currentPassword) [role=status]').count()) > 0);
  await page.screenshot({ path: `${shots}/07-account.png`, fullPage: true });
  await logout(page);
  await login(page, '65000002', 'NewPass5678');
  check('login with new password', page.url().endsWith('/student'), page.url());

  await browser.close();
  console.log(results.join('\n'));
})().catch(e => { console.log(results.join('\n')); console.error(e); process.exit(1); });
