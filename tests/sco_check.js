// sco_check.js -- the kiosk (sco.html) in a real browser (Chromium, Playwright), from tests/test_sco.py:
// BASE, CASHIER, PW (the user of the kiosk), KG (the code of an item by the kilo), PCS (one by the piece, 250 g),
// CARD (the card of a customer with 300 points).
const { chromium } = require('playwright');

const { BASE, CASHIER, PW, KG, PCS, CARD } = process.env;
let failed = 0;
function ok(cond, what) {
  console.log((cond ? 'ok   ' : 'FAIL ') + what);
  if (!cond) failed += 1;
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.goto(BASE + '/web/sco.html?r=TST');
  await page.fill('input[name=username]', CASHIER);
  await page.fill('input[name=password]', PW);
  await page.click('button[type=submit]');
  await page.waitForSelector('input[name=code]');
  ok(true, 'the kiosk logged in');

  // the card of a customer: its name and points
  await page.fill('input[name=code]', CARD);
  await page.press('input[name=code]', 'Enter');
  await page.waitForSelector('.k-hello');
  ok((await page.textContent('.k-hello')).includes('300 πόντοι'), 'the card: hello and its points');

  // an item by the kilo: the scale of the kiosk asks for its kilos
  await page.fill('input[name=code]', KG);
  await page.press('input[name=code]', 'Enter');
  await page.waitForSelector('.k-weigh');
  ok((await page.textContent('.k-weigh h2')).includes('Βάλτε στη ζυγαριά'), 'the weighing panel for the item by the kilo');
  await page.fill('input[name=kg]', '0.5');
  await page.click('.k-weigh button[type=submit]');
  await page.waitForSelector('.k-lines li');
  ok((await page.textContent('.k-lines')).includes('0,5 ×'), 'its line: 0,5 kg');

  // the bagging scale (the lab: the right weight by itself); then a weight typed, too light: the alert
  await page.fill('input[name=code]', PCS);
  await page.press('input[name=code]', 'Enter');
  await page.waitForFunction(() => document.querySelectorAll('.k-lines li').length === 2);
  ok((await page.textContent('.k-member')).includes('Χρήση 300 πόντων'), 'its points may be used');
  await page.click('.k-member button');
  await page.waitForFunction(() => document.querySelector('.k-member').textContent.includes('Χωρίς πόντους'));
  const tot = await page.textContent('.k-total');
  ok(tot.includes('0,26'), 'the points: 3,26 − 3,00 = 0,26 €: ' + tot + ' | ' + (await page.textContent('.k-member')));
  await page.click('.k-member button');
  await page.waitForFunction(() => document.querySelector('.k-member').textContent.includes('Χρήση'));
  await page.click('.k-bag summary');
  ok((await page.textContent('.k-bag summary')).includes('το καλάθι 750 g'), 'the basket should weigh 750 g');
  await page.fill('input[name=grams]', '300');
  await page.click('.k-bag button[type=submit]');
  await page.waitForSelector('.k-overlay');
  ok((await page.textContent('.k-overlay')).includes('Χρειάζεται έλεγχος βάρους'), 'too light: wait for the attendant');
  ok(errors.length === 0, 'no errors on the page: ' + errors.join(' | '));
  await browser.close();
  console.log(failed ? `== ${failed} failed` : '== sco OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e.stack); process.exit(1); });
