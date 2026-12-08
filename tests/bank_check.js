// bank_check.js -- the bank accounts (#/bank) in a real browser (Chromium, Playwright), from tests/test_bank.py:
// BASE, MGR, PW (a manager), ACC (an account of the test, with moves of last year and this one), YEAR, SHOTS;
// ACCB (an account with lines of a statement), CSVFILE (a statement of the bank in the Greek of Windows)
const { chromium } = require('playwright');

const { BASE, MGR, PW, ACC, YEAR, SHOTS, ACCB, CSVFILE } = process.env;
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
  await page.fill('input[name=username]', MGR);
  await page.fill('input[name=password]', PW);
  await page.click('button[type=submit]');
  await page.waitForSelector('#nav a', { state: 'attached' });
  // the accounts: the one of the test, its IBAN in groups of 4
  await page.goto(BASE + '/web/#/bank');
  await page.waitForSelector(`tr[data-code="${ACC}"]`);
  ok((await page.textContent(`tr[data-code="${ACC}"]`)).includes('GR53 0990'), 'the accounts: its IBAN');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/bank.png', fullPage: true });
  // its ledger of this year: from the carry-over of last year, the moves, to the carry-over
  await page.click(`tr[data-code="${ACC}"] a`);
  await page.waitForSelector('tr.carry');
  const carry = await page.$$eval('tr.carry', (rs) => rs.map((r) => r.textContent));
  ok(carry[0].includes('Από μεταφορά') && carry[0].includes('488,00'), 'the ledger: from the carry-over of last year, 488,00: ' + carry[0]);
  ok(carry[2].includes('Σε μεταφορά'), 'the ledger: to the carry-over');
  // a move by the form: the charges of the bank, then cancelled
  await page.selectOption('select[name=kind]', 'FEE');
  await page.fill('input[name=amount]', '2.5');
  await page.fill('input[name=note]', 'Έξοδα (test)');
  await page.click('section.panel button:has-text("Καταχώριση")');
  await page.waitForFunction(() => document.querySelector('main').textContent.includes('Έξοδα (test)'));
  const row = page.locator('tr', { hasText: 'Έξοδα (test)' });
  ok((await row.textContent()).includes('2,50'), 'a move by the form: in the ledger');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/bank_account.png', fullPage: true });
  await row.locator('button:has-text("Ακύρωση")').click();
  await page.waitForSelector('tr.cancelled:has-text("Έξοδα (test)")');
  ok(true, 'cancelled: struck out');
  // the change of the year: last year, each row equal
  await page.goto(BASE + `/web/#/reports/year-end?year=${Number(YEAR) - 1}`);
  await page.waitForSelector('td.ok');
  ok((await page.$$('td.neg')).length === 0 && (await page.$$('td.ok')).length >= 3, 'the change of the year: all equal');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/year_end.png', fullPage: true });
  // the reconciliation: a statement (cp1253), matched by itself; a charge of it: a move, matched
  await page.goto(BASE + `/web/#/bank/${ACCB}/reconcile`);
  await page.waitForSelector('#stmt-open');
  await page.setInputFiles('input[name=csv]', CSVFILE);
  await page.click('button:has-text("Εισαγωγή")');
  await page.waitForFunction(() => document.querySelector('main').textContent.includes('Νέες γραμμές'));
  await page.waitForSelector('#stmt-open tr:has-text("(web)")');
  const res = await page.textContent('main');
  ok(res.includes('Νέες γραμμές: 2') && res.includes('ταίριαξαν αυτόματα: 1'), 'the statement: 2 lines, 1 matched by itself');
  ok(res.includes('ΠΡΟΜΗΘΕΙΑ ΕΜΒΑΣΜΑΤΟΣ (web)'), 'the Greek of Windows: read right');
  const fee = page.locator('#stmt-open tr', { hasText: 'ΠΡΟΜΗΘΕΙΑ ΕΜΒΑΣΜΑΤΟΣ (web)' });
  if (SHOTS) await page.screenshot({ path: SHOTS + '/bank_reconcile.png', fullPage: true });
  await fee.locator('button:has-text("Έξοδα τράπεζας")').click();
  await page.waitForSelector('#stmt-done tr:has-text("ΠΡΟΜΗΘΕΙΑ ΕΜΒΑΣΜΑΤΟΣ (web)")');
  ok((await page.textContent('#stmt-done tr:has-text("ΠΡΟΜΗΘΕΙΑ ΕΜΒΑΣΜΑΤΟΣ (web)")')).includes('Ξεταίριασμα'), 'a charge: a move of it, matched');
  await page.goto(BASE + `/web/#/bank/${ACCB}`);
  await page.waitForSelector('tr.carry');
  ok((await page.$$('td span.ok')).length >= 2, 'the ledger: ✓ on the moves in the statement');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE + `/web/#/bank/${ACCB}/reconcile`);
  await page.waitForSelector('#stmt-open');
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'the reconciliation on a phone: no page wider than it');
  await page.goto(BASE + `/web/#/bank/${ACC}`);
  await page.waitForSelector('tr.carry');
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'a phone: no page wider than it');
  ok(errors.length === 0, 'no errors on the page: ' + errors.join(' | '));
  await browser.close();
  console.log(failed ? `== ${failed} failed` : '== bank OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e.stack); process.exit(1); });
