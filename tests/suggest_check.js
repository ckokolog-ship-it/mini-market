// suggest_check.js -- the order proposal (#/order-suggest) in a real browser (Chromium, Playwright), from
// tests/test_suggest.py: BASE, MGR, PW (a manager), SUP (the supplier of the test), CODE (its item), SHOTS
const { chromium } = require('playwright');

const { BASE, MGR, PW, SUP, CODE, SHOTS } = process.env;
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
  await page.goto(BASE + '/web/');
  await page.fill('input[name=username]', MGR);
  await page.fill('input[name=password]', PW);
  await page.click('button[type=submit]');
  await page.waitForSelector('#nav a', { state: 'attached' });
  await page.goto(BASE + '/web/#/order-suggest?days=28&cover=7');
  const box = `section[data-supplier="${SUP}"]`;
  await page.waitForSelector(box);
  const row = page.locator(`${box} tr`, { hasText: CODE });
  const input = row.locator('input');
  ok(await input.inputValue() === '13', 'its item: 13 to order (1 a day × (5 + 7) + 3 − 2)');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/order_suggest.png', fullPage: true });
  // changed by hand, then the order: its draft DPA
  await input.fill('20');
  ok((await page.textContent(`${box} strong`)).includes('104,00'), 'the value at the cost: 20 × 5 + 4 × 1');
  await page.click(`${box} button.primary`);
  await page.waitForFunction(() => location.hash.startsWith('#/doc/'));
  await page.waitForFunction((c) => !document.querySelector('[data-supplier]') && document.querySelector('main').textContent.includes(c), CODE);
  const doc = await page.textContent('main');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/order_suggest_doc.png', fullPage: true });
  const n = await page.locator('tr', { hasText: CODE }).locator('input[type=number]').first().inputValue();
  ok(Number(n) === 20 && doc.includes('πρόχειρ'), 'the order: a draft with 20 of it: ' + n);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE + '/web/#/order-suggest?days=28&cover=7&all=Y');
  await page.waitForSelector(box);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'a phone: no page wider than it');
  ok(errors.length === 0, 'no errors on the page: ' + errors.join(' | '));
  await browser.close();
  console.log(failed ? `== ${failed} failed` : '== suggest OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e.stack); process.exit(1); });
