// parts_check.js -- the parts of cars (#/parts) in a real browser (Chromium, Playwright), from tests/test_parts.py:
// BASE, MGR, CASHIER, PW, ITEM (the item b of the tests: the TSTAM GDB 1550 of the group 'Test pads'), SHOTS
const { chromium } = require('playwright');

const { BASE, MGR, CASHIER, PW, ITEM, SHOTS } = process.env;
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
  // the cashier: a code as on the box, the group with the item on the shelf; no changes
  const cash = await login(browser, CASHIER);
  ok(await cash.locator('#nav a[href="#/parts"]').count() === 1, 'the cashier: "Ανταλλακτικά" in the menu');
  await cash.goto(BASE + '/web/#/parts');
  await cash.fill('input[name=q]', 'gdb-1550');
  await cash.press('input[name=q]', 'Enter');
  const grp = 'section.parts:has(h2:has-text("Test pads"))';
  const row = `${grp} tr[data-code="TSTAM GDB 1550"]`;
  await cash.waitForSelector(`${row}.matched`);
  ok(await cash.getAttribute(row, 'class') === 'matched', 'the code asked for: marked');
  ok((await cash.textContent('#parts-found')) === 'Βρέθηκε', 'found: one group');
  ok((await cash.textContent(`${grp} tr[data-code="TSTOE 1K0-698-151"]`)).includes('Test a'), 'the OE: the item a');
  ok(await cash.locator(`${grp} button:has-text("Προσθήκη κωδικού")`).count() === 0, 'the cashier: no changes');
  ok(cash.url().includes('#/parts?q=gdb-1550'), 'the address keeps the code');
  ok(cash.errors.length === 0, 'no errors on the page: ' + cash.errors.join(' | '));
  // the manager: a new group from a code not found, a code that fits with the item b... of another group: refused
  const page = await login(browser, MGR);
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? (page.answer || '') : undefined));
  await page.goto(BASE + '/web/#/parts?q=TSTWEB-001');
  await page.waitForSelector('#part-new');
  ok((await page.textContent('#parts-found')).includes('Δεν βρέθηκε'), 'not found');
  ok(await page.inputValue('input[name=gcode]') === 'TSTWEB-001', 'the new group: the code asked for');
  await page.fill('input[name=gname]', 'Test web pads');
  await page.fill('input[name=gbrand]', 'TSTWEB');
  await page.click('#part-new button[type=submit]');
  const wg = 'section.parts:has(h2:has-text("Test web pads"))';
  await page.waitForSelector(`${wg} tr[data-code="TSTWEB TSTWEB-001"]`);
  ok((await page.textContent(`${wg} tr[data-code="TSTWEB TSTWEB-001"]`)).includes('OE'), 'the group: the OE code');
  await page.fill(`${wg} input[name=brand]`, 'TSTWEB2');
  await page.fill(`${wg} input[name=code]`, 'w 2');
  await page.click(`${wg} button:has-text("Προσθήκη κωδικού")`);
  await page.waitForSelector(`${wg} tr[data-code="TSTWEB2 W 2"]`);
  ok(true, 'a code that fits, added');
  page.answer = ITEM;                                   // (the item b: a code of 'Test pads' already)
  await page.click(`${wg} tr[data-code="TSTWEB2 W 2"] button:has-text("Είδος")`);
  await page.waitForSelector('#toast.show.bad');
  ok((await page.textContent('#toast')).includes('ήδη'), 'its item: of another code already: ' + await page.textContent('#toast'));
  await page.selectOption(`${wg} select[aria-label="Αντικαταστάθηκε από TSTWEB-001"]`, { label: 'TSTWEB2 W 2' });
  await page.waitForSelector(`${wg} tr[data-code="TSTWEB TSTWEB-001"]:has-text("αντικαταστάθηκε από TSTWEB2 W 2")`);
  ok(true, 'replaced by the new one');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/parts.png', fullPage: true });
  // a CSV: what it would do, then done (in the Greek of Windows, as many lists come)
  const csv = 'Ομάδα;Μάρκα;Κωδικός;Όνομα\nW1;TSTWEB;TSTWEB-001;\nW1;TSTWEB3;W-3;\nW2;TSTWEB4;W 4;Test web filter\n';
  const bytes = Buffer.from([...csv].map((ch) => { const c = ch.charCodeAt(0); return c < 128 ? c : c - 0x2D0; }));
  await page.setInputFiles('#part-import input[type=file]', { name: 'codes.csv', mimeType: 'text/csv', buffer: bytes });
  await page.waitForSelector('#part-import-result button:has-text("Εισαγωγή")');
  const prev = await page.textContent('#part-import-result');
  ok(prev.includes('Θα γίνει: 1 νέες ομάδες, 2 νέοι κωδικοί') && prev.includes('Test web filter') && prev.includes('Test web pads'), 'the CSV (1253): what it would do: ' + prev.slice(0, 120));
  await page.click('#part-import-result button:has-text("Εισαγωγή")');
  await page.waitForSelector('#part-import-result:has-text("Έγινε")');
  await page.goto(BASE + '/web/#/parts?q=W3');
  await page.waitForSelector(`${wg} tr[data-code="TSTWEB3 W-3"].matched`);
  ok(true, 'imported: W-3 in Test web pads');
  // a car: new, then the part fits it, then found by the car (make, model, year)
  await page.click('#car-new summary');
  await page.fill('input[name=cmake]', 'tstwebcar');
  await page.fill('input[name=cmodel]', 'Model W');
  await page.fill('input[name=cengine]', '1.6');
  await page.selectOption('select[name=cfuel]', 'D');
  await page.fill('input[name=cfrom]', '2011');
  await page.fill('input[name=cto]', '2015');
  await page.click('#car-new button[type=submit]');
  await page.waitForSelector('#parts-found:has-text("TSTWEBCAR Model W 1.6")');
  ok((await page.textContent('#parts-found')).includes('κανένα ανταλλακτικό'), 'the new car: no parts yet');
  ok(page.url().includes('#/parts?car='), 'the address keeps the car');
  await page.goto(BASE + '/web/#/parts?q=W3');
  await page.waitForSelector(`${wg} tr[data-code="TSTWEB3 W-3"].matched`);
  await page.click(`${wg} details.fit-add summary`);
  const fp = `${wg} details.fit-add form.car-pick`;
  await page.waitForSelector(`${fp} select[name=make] option[value="TSTWEBCAR"]`, { state: 'attached' });
  await page.selectOption(`${fp} select[name=make]`, 'TSTWEBCAR');
  await page.waitForSelector(`${fp} select[name=car] option:has-text("Model W")`, { state: 'attached' });
  await page.selectOption(`${fp} select[name=car]`, { index: 1 });
  await page.fill(`${fp} input[name=fnote]`, 'εμπρός');
  await page.click(`${fp} button:has-text("Ταιριάζει")`);
  await page.waitForSelector(`${wg} ul.cars li:has-text("TSTWEBCAR Model W")`);
  ok((await page.textContent(`${wg} ul.cars`)).includes('εμπρός'), 'the part fits the car, with its note');
  const cp = '#part-cars form.car-pick';
  await page.selectOption(`${cp} select[name=make]`, 'TSTWEBCAR');
  await page.waitForSelector(`${cp} select[name=model] option[value="Model W"]`, { state: 'attached' });
  await page.selectOption(`${cp} select[name=model]`, 'Model W');
  await page.fill(`${cp} input[name=year]`, '2013');
  const y2013 = page.waitForResponse((r) => r.url().includes('year=2013'));
  await page.press(`${cp} input[name=year]`, 'Tab');
  await y2013;
  await page.waitForSelector(`${cp} select[name=car] option:has-text("1 οχήματα")`, { state: 'attached' });
  await page.selectOption(`${cp} select[name=car]`, { index: 1 });
  await page.click(`${cp} button:has-text("Ανταλλακτικά")`);
  await page.waitForSelector(`#parts-found:has-text("1 ανταλλακτικό")`);
  ok(await page.locator(wg).count() === 1, 'by the car: the part that fits it');
  await page.fill(`${cp} input[name=year]`, '2020');
  await page.press(`${cp} input[name=year]`, 'Tab');
  await page.waitForSelector(`${cp} select[name=car] option:has-text("κανένα")`, { state: 'attached' });
  ok(true, 'another year: no car');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/parts_car.png', fullPage: true });
  await page.click(`${wg} ul.cars button[aria-label^="Δεν ταιριάζει"]`);
  await page.waitForSelector('#parts-found:has-text("κανένα ανταλλακτικό")');
  ok(await page.locator(wg).count() === 0, 'the car off the part: no longer among its parts');
  await page.setViewportSize({ width: 390, height: 844 });
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'a phone: no page wider than it');
  ok(page.errors.length === 0, 'no errors on the page: ' + page.errors.join(' | '));
  await browser.close();
  console.log(failed ? `== ${failed} failed` : '== parts OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e.stack); process.exit(1); });
