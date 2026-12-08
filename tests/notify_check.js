// notify_check.js -- the notifications (the box "Ειδοποιήσεις εκτός σελίδας" of #/monitor) in a real browser
// (Chromium, Playwright), from tests/test_notify.py: BASE, ADMIN, PW, HOOK (the server of the test), SHOTS
const { chromium } = require('playwright');

const { BASE, ADMIN, PW, HOOK, SHOTS } = process.env;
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
  await page.goto(BASE + '/web/#/monitor');
  await page.waitForSelector('#notify h2');
  // a channel: the web hook of the test, only DOWN
  await page.fill('input[name=ncode]', 'TSTN_WEB');
  await page.fill('input[name=nname]', 'Από τη σελίδα (test)');
  await page.selectOption('select[name=nkind]', 'WEBHOOK');
  await page.fill('input[name=nurl]', HOOK + '/web');
  await page.uncheck('input[name=ev_UP]');
  await page.uncheck('input[name=ev_BACKUP]');
  await page.click('#notify button:has-text("Αποθήκευση")');
  const row = '#notify tr[data-channel="TSTN_WEB"]';
  await page.waitForSelector(row);
  ok((await page.textContent(row)).includes('web hook') && (await page.textContent(row)).includes('Έπεσε'), 'saved: a web hook, DOWN only: ' + await page.textContent(row));
  await page.click(`${row} button:has-text("Δοκιμή")`);
  await page.waitForSelector('#notify details summary');
  await page.click('#notify details summary');
  ok((await page.textContent('#notify details')).includes('Δοκιμή ειδοποίησης'), 'the test in the last ones');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/notify.png', fullPage: true });
  await page.click(`${row} button:has-text("Αφαίρεση")`);
  await page.waitForSelector(row, { state: 'detached' });
  ok(true, 'removed');
  await page.setViewportSize({ width: 390, height: 844 });
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'a phone: no page wider than it');
  ok(errors.length === 0, 'no errors on the page: ' + errors.join(' | '));
  await browser.close();
  console.log(failed ? `== ${failed} failed` : '== notify OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e.stack); process.exit(1); });
