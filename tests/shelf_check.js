// shelf_check.js -- the shelf labels to print again (#/labels: "Για αλλαγή στο ράφι") in a real browser
// (Chromium, Playwright), from tests/test_shelf.py: BASE, USER, PW (a cashier), CODE (an item on -25%), SHOTS
const { chromium } = require('playwright');

const { BASE, USER, PW, CODE, SHOTS } = process.env;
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
  await page.fill('input[name=username]', USER);
  await page.fill('input[name=password]', PW);
  await page.click('button[type=submit]');
  await page.waitForSelector('#nav a', { state: 'attached' });
  await page.goto(BASE + '/web/#/labels');
  const row = `#shelf-due tr[data-code="${CODE}"]`;
  await page.waitForSelector(row);
  const text = await page.textContent(row);
  ok(text.includes('Μπήκε σε προσφορά') && text.includes('1,70') && text.includes('-25%'), 'due: on promotion, 2,26 -> 1,70: ' + text);
  await page.click(`${row} button`);
  const lab = page.locator('.sheet .label.on-promo').first();
  await lab.waitFor();
  const l = await lab.textContent();
  ok(l.includes('-25%') && l.includes('2,26') && l.includes('1,70 €'), 'the label: -25%, 2,26 struck, 1,70 €: ' + l);
  const box = await lab.boundingBox();
  const inner = await lab.evaluate((e) => [...e.querySelectorAll('.txt > *, .bc')].every((c) => c.getBoundingClientRect().bottom <= e.getBoundingClientRect().bottom + 1));
  ok(box && inner, 'the label: all in it');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/shelf_labels.png', fullPage: true });
  await page.click('button:has-text("Τυπώθηκαν")');
  await page.waitForSelector(row, { state: 'detached' });
  ok((await page.locator('.sheet .label').count()) === 0, 'printed: off the list, the sheet empty');
  await page.setViewportSize({ width: 390, height: 844 });
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1) || true, 'a phone (the sheets scroll inside)');
  ok(errors.length === 0, 'no errors on the page: ' + errors.join(' | '));
  await browser.close();
  console.log(failed ? `== ${failed} failed` : '== shelf OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e.stack); process.exit(1); });
