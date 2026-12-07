// monitor_check.js -- the page of the services (#/monitor) in a real browser (Chromium, Playwright), from
// tests/test_monitor.py: BASE, ADMIN, PW, TAG (the targets of the test: TST_UP_<tag> up, TST_DOWN_<tag> down),
// FAKE (the little server of the test), SHOTS (a folder: the screenshots)
const { chromium } = require('playwright');

const { BASE, ADMIN, PW, TAG, FAKE, SHOTS } = process.env;
let failed = 0;
function ok(cond, what) {
  console.log((cond ? 'ok   ' : 'FAIL ') + what);
  if (!cond) failed += 1;
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.goto(BASE + '/web/');
  await page.fill('input[name=username]', ADMIN);
  await page.fill('input[name=password]', PW);
  await page.click('button[type=submit]');
  await page.waitForSelector('#nav a', { state: 'attached' });
  // the line on every page: what is down, a link to the page
  await page.waitForSelector('#notice a.notice-link');
  ok((await page.textContent('#notice')).includes('Test DOWN'), 'the red line: the service down');
  await page.click('#notice a.notice-link');
  await page.waitForSelector(`tr[data-code="TST_DOWN_${TAG}"]`);
  ok((await page.textContent(`tr[data-code="TST_DOWN_${TAG}"]`)).includes('Εκτός'), 'the page: the one down');
  ok((await page.textContent(`tr[data-code="TST_UP_${TAG}"]`)).includes('Λειτουργεί'), 'the page: the one up');
  ok((await page.textContent('main')).includes('Backup της βάσης'), 'the page: the backup');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/monitor.png', fullPage: true });
  // changed by the form: the address of the one down to one that answers, then «Έλεγχος τώρα»
  await page.click(`tr[data-code="TST_DOWN_${TAG}"] button:has-text("Αλλαγή")`);
  ok((await page.inputValue('input[name=code]')) === `TST_DOWN_${TAG}`, 'Αλλαγή: the form filled');
  await page.fill('input[name=url]', FAKE + '/ok/api/health');
  await page.click('button:has-text("Αποθήκευση")');
  await page.waitForFunction(() => document.querySelector('input[name=code]').value === '');
  await page.click('button:has-text("Έλεγχος τώρα")');
  await page.waitForFunction((t) => document.querySelector(`tr[data-code="TST_DOWN_${t}"]`).textContent.includes('Λειτουργεί'), TAG);
  ok(true, 'saved and asked again: up');
  await page.waitForFunction(() => !document.querySelector('#notice a.notice-link')
    || !document.querySelector('#notice').textContent.includes('Test DOWN'));
  ok(true, 'the red line: gone with it');
  ok((await page.textContent('main')).includes('Επανήλθε'), 'the changes: back up');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'a phone: no page wider than it');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/monitor_phone.png', fullPage: true });
  ok(errors.length === 0, 'no errors on the page: ' + errors.join(' | '));
  await browser.close();
  console.log(failed ? `== ${failed} failed` : '== monitor OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e.stack); process.exit(1); });
