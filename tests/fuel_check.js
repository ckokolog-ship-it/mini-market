// fuel_check.js -- the fuels in a real browser (Chromium, Playwright), from tests/test_fuel.py: BASE, MGR, CASHIER, PW,
// PUMP (the id of the pump 98 'Test pump', its tank TST1), SHOTS. The cashier at the till TST: a car at the pump,
// its fill into the receipt, paid; the page #/fuel: the tank, a measurement; the manager: a price.
const { chromium } = require('playwright');

const { BASE, MGR, CASHIER, PW, PUMP, SHOTS } = process.env;
let failed = 0;
function ok(cond, what) {
  console.log((cond ? 'ok   ' : 'FAIL ') + what);
  if (!cond) failed += 1;
}

async function login(browser, user) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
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
  const page = await login(browser, CASHIER);
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? (page.answer || '') : undefined));
  ok(await page.locator('#nav a[href="#/fuel"]').count() === 1, 'the cashier: "Καύσιμα" in the menu');
  await page.goto(BASE + '/web/#/pos');
  await page.waitForSelector('main h1:has-text("Ταμείο")');
  await page.selectOption('main select[aria-label="Ταμείο"]', { label: 'TST Test' }).catch(() => null);
  await page.waitForSelector('main button:has-text("Άνοιγμα Ζ")');
  ok(await page.isHidden('.pumps'), 'the Z closed: no pumps');
  await page.click('main button:has-text("Άνοιγμα Ζ")');
  const card = '.pumps .pump[data-pump="98"]';
  await page.waitForSelector(card);
  ok((await page.textContent(`${card} .pump-state`)) === 'ελεύθερη', 'the pump 98: free');
  // a car with 5 € preset (0,6 L a second: about 5 seconds); the euros run as it flows
  await page.fill(`${card} input[name=preset]`, '5');
  await page.click(`${card} .pump-start button`);
  await page.waitForSelector(`${card}.pump-flowing .pump-amount`);
  ok(true, 'it flows');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/fuel-pos-flowing.png', fullPage: true });
  const pay = `${card} button.pump-pay`;
  await page.waitForSelector(pay, { timeout: 30000 });
  ok((await page.textContent(pay)).includes('5,00 €'), 'to be paid: 5,00 €: ' + await page.textContent(pay));
  ok((await page.textContent(`${card} .pump-state`)) === 'για πληρωμή', 'the pump: to be paid');
  await page.click(pay);
  await page.waitForFunction(() => [...document.querySelectorAll('main table tbody tr')].some((r) => r.textContent.includes('Test fuel')));
  const row = await page.$$eval('main table tbody tr', (rs) => rs.map((r) => [...r.cells].map((c) => c.textContent)).find((c) => c[1].includes('Test fuel')));
  ok(/^\d,\d{3} L$/.test(row[2]) && /^\d,\d{3}$/.test(row[3]) && row[4] === '5,00', 'the line: litres, €/L (three decimals), amount: ' + row.join(' | '));
  ok(await page.locator('main table tbody tr:has-text("Test fuel") button[aria-label="Μία ακόμα"]').count() === 0, 'no + on a line of a pump');
  await page.waitForSelector(`${card} .pump-pay.is-in`);
  ok((await page.textContent(`${card} .pump-pay.is-in`)).includes('στην απόδειξη'), 'the pump: the fill in the receipt');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/fuel-pos-receipt.png', fullPage: true });
  await page.click('main button:has-text("Κάρτα (F8)")');
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('καταχωρήθηκε'));
  await page.waitForFunction((c) => document.querySelector(c + ' .pump-state').textContent === 'ελεύθερη', card);
  ok(true, 'paid: the pump free again');
  // a second car, the nozzle hung up early, the car left: a drive-off with a note
  await page.click(`${card} .pump-start button`);
  await page.waitForSelector(`${card}.pump-flowing`);
  await page.waitForTimeout(1500);
  await page.click(`${card} .pump-stop`);
  await page.waitForSelector(pay);
  page.answer = 'ΙΚΧ 9999 (web test)';
  await page.click(`${card} .pump-off`);
  await page.waitForFunction((c) => document.querySelector(c + ' .pump-state').textContent === 'ελεύθερη', card);
  ok(true, 'a drive-off: the pump free');
  // the page of the fuels: the tank, a measurement (the cashier may), no prices to change
  await page.goto(BASE + '/web/#/fuel');
  await page.waitForSelector('.tank[data-tank="TST1"]');
  ok((await page.textContent('.tank[data-tank="TST1"]')).includes('98/1'), 'the tank: its pump and nozzle');
  ok(await page.$eval('.tank[data-tank="TST1"] .gauge-fill', (e) => e.getBoundingClientRect().height) > 20, 'the cylinder of the tank: drawn');
  ok(await page.locator('button:has-text("Αλλαγή")').count() === 0, 'the cashier: no change of the prices');
  ok(await page.locator('#fuel-setup').count() === 0, 'the cashier: no settings');
  await page.selectOption('select[name=dip_tank]', { label: await page.$eval('select[name=dip_tank]', (s) => [...s.options].find((o) => o.text.startsWith('TST1')).text) });
  await page.fill('input[name=dip_litres]', '7900');
  await page.fill('input[name=dip_note]', 'web test');
  await page.click('#fuel-dip button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('μέτρηση'));
  ok(await page.waitForFunction(() => (document.querySelector('.tank[data-tank="TST1"] .tank-book') || {}).textContent === '7.900', null, { timeout: 5000 }).then(() => true, () => false),
    'the book from the measurement: 7.900');
  await page.click('#fuel-reconcile summary');
  await page.waitForSelector('#fuel-reconcile tr[data-tank="TST1"]');
  ok(true, 'the reconciliation: the tank');
  await page.waitForSelector('#fuel-report table');
  ok((await page.textContent('#fuel-report')).includes('Test fuel'), 'the sales of today: the fuel');
  ok(page.errors.length === 0, 'no errors on the page: ' + page.errors.join(' | '));
  // the page of the pumps and the tanks: live; a fill paid into the receipt of the register chosen there
  await page.goto(BASE + '/web/#/pumps');
  await page.waitForSelector('.pumps-page .pump[data-pump="98"]');
  await page.waitForSelector('#pumps-tanks .tank[data-tank="TST1"] .gauge-fill');
  ok(true, 'the pumps and the tanks on one page');
  await page.selectOption('select[name=pumps_register]', 'TST');
  const pc = '.pumps-page .pump[data-pump="98"]';
  const before = await page.textContent('#pumps-tanks .tank[data-tank="TST1"] .tank-book');
  await page.fill(`${pc} input[name=preset]`, '2');
  await page.click(`${pc} .pump-start button`);
  ok(await page.isChecked('input[name=pumps_pay]'), 'the page: a fill into the receipt by itself');
  // the fill ends: into the receipt of the register TST by itself, no button
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('του ταμείου TST'), null, { timeout: 30000 });
  await page.waitForSelector(`${pc} .pump-pay.is-in`);
  ok(true, 'by itself into the receipt of the register TST: ' + await page.textContent('#toast'));
  const after = await page.textContent('#pumps-tanks .tank[data-tank="TST1"] .tank-book');
  ok(after !== before, `the tank, live: ${before} -> ${after}`);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/fuel-pumps-page.png', fullPage: true });
  ok(page.errors.length === 0, 'no errors on the page of the pumps: ' + page.errors.join(' | '));
  // the manager: a price per litre
  const m = await login(browser, MGR);
  await m.goto(BASE + '/web/#/fuel');
  const pr = await m.waitForSelector('tr[data-fuel^="TST"] input[type=number]');
  await pr.fill('1.689');
  await m.click('tr[data-fuel^="TST"] button:has-text("Αλλαγή")');
  await m.waitForFunction(() => document.querySelector('#toast').textContent.includes('1,689'));
  ok(await m.waitForFunction(() => (document.querySelector('tr[data-fuel^="TST"] td.num') || {}).textContent === '1,689', null, { timeout: 5000 }).then(() => true, () => false),
    'the new price: 1,689');
  ok(await m.locator('#fuel-setup').count() === 1, 'the manager: the settings');
  if (SHOTS) await m.screenshot({ path: SHOTS + '/fuel-page.png', fullPage: true });
  ok(m.errors.length === 0, 'no errors on the page: ' + m.errors.join(' | '));
  await browser.close();
  console.log(failed ? `== fuel FAILED (${failed})` : '== fuel OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e); process.exit(1); });
