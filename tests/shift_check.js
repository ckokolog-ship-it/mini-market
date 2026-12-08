// shift_check.js -- the shifts (#/shifts, #/reports/shifts) in a real browser (Chromium, Playwright), from
// tests/test_shift.py: BASE, CASHIER, MGR, PW (a cashier and a manager), SHOTS; the register TST with an open Z
const { chromium } = require('playwright');

const { BASE, CASHIER, MGR, PW, SHOTS } = process.env;
let failed = 0;
function ok(cond, what) {
  console.log((cond ? 'ok   ' : 'FAIL ') + what);
  if (!cond) failed += 1;
}

async function login(browser, user) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  await page.goto(BASE + '/web/');
  await page.fill('input[name=username]', user);
  await page.fill('input[name=password]', PW);
  await page.click('button[type=submit]');
  await page.waitForSelector('#nav a', { state: 'attached' });
  return page;
}

(async () => {
  const browser = await chromium.launch();
  // the cashier: starts a shift with 30 in the drawer, ends it with 30
  const page = await login(browser, CASHIER);
  await page.goto(BASE + '/web/#/shifts');
  const tst = 'tr[data-register="TST"]';
  await page.waitForSelector(tst);
  await page.fill(`${tst} input`, '30');
  await page.click(`${tst} button:has-text("Έναρξη βάρδιας")`);
  await page.waitForSelector(`${tst} button:has-text("Τέλος βάρδιας")`);
  ok((await page.textContent(tst)).includes(CASHIER) && (await page.textContent(tst)).includes('30,00'), 'started: mine, 30,00 in the drawer');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/shifts.png', fullPage: true });
  await page.fill(`${tst} input`, '29.5');
  await page.click(`${tst} button:has-text("Τέλος βάρδιας")`);
  await page.waitForSelector(`${tst} button:has-text("Έναρξη βάρδιας")`);
  ok((await page.textContent('main')).includes('-0,50'), 'ended: the difference −0,50 in my shifts');
  ok(page.errors.length === 0, 'no errors on the page: ' + page.errors.join(' | '));
  // the manager: the report, by cashier
  const mgr = await login(browser, MGR);
  await mgr.goto(BASE + `/web/#/reports/shifts?user=${CASHIER}`);
  await mgr.waitForSelector('#by-cashier tr td');
  const row = await mgr.textContent('#by-cashier tbody tr');
  // (with the shift of test_api_shifts: +1,00; this one −0,50)
  ok(row.includes(CASHIER) && row.includes('0,50'), 'the report: the cashier, the differences: ' + row);
  ok((await mgr.textContent('#shifts')).includes('-0,50'), 'the report: this shift, −0,50');
  if (SHOTS) await mgr.screenshot({ path: SHOTS + '/shifts_report.png', fullPage: true });
  await mgr.setViewportSize({ width: 390, height: 844 });
  await mgr.reload();
  await mgr.waitForSelector('#by-cashier tr td');
  ok(await mgr.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'a phone: no page wider than it');
  ok(mgr.errors.length === 0, 'no errors on the page: ' + mgr.errors.join(' | '));
  await browser.close();
  console.log(failed ? `== ${failed} failed` : '== shifts OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e.stack); process.exit(1); });
