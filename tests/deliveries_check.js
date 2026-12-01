// deliveries_check.js -- the deliveries in a real browser (Chromium, Playwright), from tests/test_deliveries.py: a
// manager gives an order its address (the search, the pin on the map, the hours), makes a run of the day for the
// vehicle, puts the order in it, sends it on the road; the driver on a phone sees the stop and marks it delivered;
// nothing written as HTML, no error in the console. BASE, MGR, DRIVER, PW, ORDER (its id), NAME (its name), VEHICLE,
// SHOTS (a folder for screenshots, or empty).
const { chromium, devices } = require('playwright');

const { BASE, MGR, DRIVER, PW, ORDER, NAME, VEHICLE, SHOTS } = process.env;
let failed = 0;
let last = null;      // the page in work: its text when a step times out
const seen = [];      // what the console said (on a failure)
function ok(cond, what) {
  console.log((cond ? 'ok   ' : 'FAIL ') + what);
  if (!cond) failed += 1;
}

async function login(page, user) {
  await page.goto(BASE + '/web/');
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(BASE + '/web/#/');
  await page.reload();
  await page.fill('input[name=username]', user);
  await page.fill('input[name=password]', PW);
  await page.click('button[type=submit]');
  await page.waitForSelector('#nav a', { state: 'attached' });
}

function watch(page, errors) {
  page.on('console', (m) => seen.push(m.type() + ': ' + m.text()));
  page.on('pageerror', (e) => seen.push('pageerror: ' + e));
  page.on('response', (r) => { if (r.url().includes('/api/')) seen.push(r.status() + ' ' + r.url().replace(BASE, '')); });
  page.on('pageerror', (e) => errors.push(String(e)));
  // (the tiles of OpenStreetMap: no internet in the tests; not an error of the page)
  page.on('console', (m) => { if (m.type() === 'error' && !/tile\.openstreetmap|ERR_|net::/.test(m.text())) errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
}

(async () => {
  const browser = await chromium.launch();
  // no tiles from the internet: an empty image each (the map works the same)
  const blank = (route) => route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64') });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route('https://tile.openstreetmap.org/**', blank);
  const page = await ctx.newPage();
  last = page;
  const errors = [];
  watch(page, errors);

  // the manager: the menu has the deliveries
  await login(page, MGR);
  const nav = await page.$$eval('#nav a', (as) => as.map((a) => a.textContent));
  ok(nav.includes('Διανομές') && nav.includes('Διανομή (οδηγός)'), 'the menu: Διανομές, Διανομή (οδηγός)');

  // the order: picked up at the shop, then to deliver -- the search finds the street, the pin on the map
  await page.goto(`${BASE}/web/#/order/${ORDER}`);
  await page.waitForSelector('text=Παραλαβή από το μαγαζί.');
  await page.click('text=Για παράδοση στο σπίτι');
  await page.waitForSelector('.map .leaflet-control-zoom');
  await page.fill('input[name=address]', 'Σταδίου 1');
  await page.click('button:has-text("Βρες")');
  await page.waitForSelector('.leaflet-marker-icon.pin');
  ok((await page.textContent('main')).includes('Σημείο: 37.975490, 23.734910'), 'the search: one place, the pin there');
  await page.fill('input[name=from]', '18:00');
  await page.fill('input[name=to]', '20:00');
  await page.click('button:has-text("Αποθήκευση")');
  await page.waitForSelector('text=Αλλαγή διεύθυνσης');
  // its link for the customer
  const trackUrl = await page.getAttribute('a:has-text("Πού είναι η παράδοση")', 'href');
  ok(/\/track\/#[0-9a-z]{40,48}$/.test(trackUrl), 'the order: the link for its customer');
  const box = await page.textContent('main');
  ok(box.includes('Σταδίου 1') && box.includes('18:00–20:00'), 'the order: its address, its hours');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/delivery_order.png' });

  // the orders: its badge
  // (a page: its own title first -- the one before may still be drawing)
  await page.goto(BASE + '/web/#/orders');
  await page.waitForSelector('h1:has-text("Παραγγελίες")');
  ok(!!await page.waitForSelector(`tr:has-text("${NAME}") .badge:has-text("παράδοση")`), 'the orders: the badge παράδοση');

  // the deliveries of today: it waits; a run of the vehicle; it goes in; on the road
  await page.goto(BASE + '/web/#/deliveries');
  await page.waitForSelector('h2:has-text("Προς διανομή")');
  await page.waitForSelector(`tr:has-text("${NAME}")`);
  ok(await page.isVisible('.map.big .leaflet-interactive'), 'the map: the order waiting, a mark');
  await page.selectOption('select[name=vehicle]', { label: VEHICLE });
  await page.click('button:has-text("Νέο δρομολόγιο")');
  await page.waitForSelector(`.run h2:has-text("${VEHICLE}")`);
  await page.selectOption('select[name=run]', { index: 0 });
  await page.click(`tr:has-text("${NAME}") button:has-text("δρομολόγιο")`);
  await page.waitForSelector(`.run tr:has-text("${NAME}")`);
  ok((await page.textContent('.run')).includes('18:00–20:00'), 'the run: its stop, with its hours');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/deliveries.png', fullPage: true });
  // the settings of the routes: the shop from the map; then the best routes (all the orders of the day in the run)
  await page.click('button:has-text("Από τον χάρτη")');
  await page.click('.map.big', { position: { x: 300, y: 200 } });
  await page.waitForSelector('text=(Αποθήκευση)');
  await page.click('section:has(h2:has-text("Ρυθμίσεις διαδρομών")) button:has-text("Αποθήκευση")');
  await page.waitForSelector('.map.big .depot');
  ok(true, 'the shop: its point from the map, its mark');
  await page.click('button:has-text("Βέλτιστη διαδρομή")');
  await page.waitForFunction(() => document.querySelectorAll('.run tbody tr').length === 3);
  const etas = await page.$$eval('.run tbody tr', (rs) => rs.map((r) => r.cells[4].textContent));
  ok(etas.every((x) => /^\d\d:\d\d$/.test(x)), 'the best routes: three stops, each its ETA: ' + etas.join(' '));
  ok(/\d+(\.\d)? km/.test(await page.textContent('.run')), 'the run: its km');
  // the route on the roads: a line of the map with its points decoded (the polyline of the little VROOM: 3)
  const road = await page.$$eval('.map.big path.leaflet-interactive', (ps) => ps.map((p) => (p.getAttribute('d') || '').split(/[ML]/).length - 1));
  ok(road.some((n) => n === 3), 'the map: the route on the roads, decoded: ' + road.join(','));
  if (SHOTS) await page.screenshot({ path: SHOTS + '/deliveries_plan.png', fullPage: true });
  await page.click('.run button:has-text("Στον δρόμο")');
  await page.waitForSelector('.run .badge:has-text("στον δρόμο")');
  ok(true, 'the run: on the road');

  // the customer, on its phone: the first stop is its own -- coming now
  const cust = await browser.newContext({ ...devices['Pixel 7'] });
  await cust.route('https://tile.openstreetmap.org/**', blank);
  const p3 = await cust.newPage();
  const errors3 = [];
  watch(p3, errors3);
  await p3.goto(trackUrl);
  await p3.waitForSelector('h1:has-text("Έρχεται τώρα σε εσάς!")');
  ok((await p3.textContent('main')).includes('επόμενη στάση'), 'the customer: coming to you now');
  if (SHOTS) await p3.screenshot({ path: SHOTS + '/track_next.png' });

  // the driver, on a phone: its run, the stop, the navigation, delivered
  const phone = await browser.newContext({ ...devices['Pixel 7'] });
  await phone.route('https://tile.openstreetmap.org/**', blank);
  const p2 = await phone.newPage();
  last = p2;
  const errors2 = [];
  watch(p2, errors2);
  await login(p2, DRIVER);
  await p2.waitForSelector('h1:has-text("Διανομή")');
  ok(p2.url().endsWith('#/driver'), 'the driver: its only page, at once');
  await p2.waitForSelector(`.stop:has-text("${NAME}")`);
  const nav2 = await p2.getAttribute(`.stop:has-text("${NAME}") a:has-text("Πλοήγηση")`, 'href');
  ok(nav2.includes('destination=37.97549,23.73491'), 'the navigation: to its point');
  if (SHOTS) await p2.screenshot({ path: SHOTS + '/driver.png', fullPage: true });
  await p2.click(`.stop:has-text("${NAME}") button:has-text("Παραδόθηκε")`);
  await p2.waitForSelector(`.stop.done:has-text("${NAME}")`);
  ok((await p2.textContent('h2')).includes('1/3'), 'delivered: one of three');
  await p3.reload();
  await p3.waitForSelector('h1:has-text("Παραδόθηκε")');
  ok(true, 'the customer: delivered');

  // the simulation: the vehicle along its route, the two stops left delivered, the run done
  await page.bringToFront();
  await page.click('.run button:has-text("Προσομοίωση της διαδρομής")');
  await page.waitForSelector('.map.big .car', { timeout: 20000 });
  ok(true, 'the simulation: the vehicle on the map');
  await page.waitForSelector('.run .badge:has-text("τελείωσε")', { timeout: 60000 });
  ok(true, 'the simulation: every stop delivered, the run done');

  ok(!errors.length && !errors2.length && !errors3.length, 'no error in the console: ' + errors.concat(errors2, errors3).join(' | '));
  await browser.close();
  if (failed) { console.log(`== ${failed} FAILED`); process.exit(1); }
  console.log('== deliveries OK');
})().catch(async (e) => {
  console.log('FAIL ' + e);
  if (last) console.log('   the page: ' + last.url() + ' :: ' + (await last.textContent('body').catch(() => '')).replace(/\s+/g, ' ').slice(-600));
  console.log('   the console: ' + seen.slice(-8).join(' | '));
  if (SHOTS && last) await last.screenshot({ path: SHOTS + '/failed.png', fullPage: true }).catch(() => {});
  process.exit(1);
});
