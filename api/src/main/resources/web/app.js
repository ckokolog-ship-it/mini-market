// app.js -- the pages of the mini market (step 8): a login, then the till, the items, the customers
// and the suppliers, the ledgers, the reports and the counts of the stock, through /api/ with the token of the
// login (sessionStorage: gone with the tab). Every value goes in as text (textContent), never as HTML.
// The pages by role: CASHIER the till, the items and the counts; MANAGER all the rest; as the REST service.

import { barsSvg, itemBars, qrSvg } from './codes.js';
import { canScan, codeOf, scanOnce } from './scan.js';

const $ = (sel) => document.querySelector(sel);
const main = () => $('#main');
const RANK = { CASHIER: 1, MANAGER: 2, ADMIN: 3 };
// the pages the web has (the menu itself, its groups, their order, names: from the database, MM_RIGHTS: only
// the screens with a page here and a right to read them)
const MENU = [
  ['Πωλήσεις', [['#/pos', 'Ταμείο', 'CASHIER'], ['#/sco', 'Αυτόματα ταμεία', 'CASHIER'], ['#/shifts', 'Βάρδιες', 'CASHIER'], ['#/pumps', 'Αντλίες και δεξαμενές', 'CASHIER'], ['#/fuel', 'Καύσιμα', 'CASHIER'], ['#/tiles', 'Κουμπιά ταμείου', 'MANAGER'], ['#/orders', 'Παραγγελίες', 'CASHIER'], ['#/deliveries', 'Διανομές', 'MANAGER'],
    ['#/standing', 'Σταθερές παραγγελίες', 'MANAGER'], ['#/driver', 'Διανομή (οδηγός)', 'CASHIER']]],
  ['Αποθήκη', [['#/items', 'Είδη', 'CASHIER'], ['#/parts', 'Ανταλλακτικά', 'CASHIER'], ['#/labels', 'Ετικέτες', 'CASHIER'], ['#/counts', 'Απογραφή', 'CASHIER'], ['#/order-suggest', 'Πρόταση παραγγελίας', 'MANAGER'], ['#/scratch', 'Σκρατς', 'MANAGER'], ['#/expiry', 'Λήξεις', 'MANAGER'],
    ['#/warehouses', 'Αποθήκες', 'MANAGER']]],
  ['Διαχείριση', [['#/users', 'Χρήστες', 'ADMIN'], ['#/roles', 'Ρόλοι και δικαιώματα', 'ADMIN'], ['#/audit', 'Ιστορικό ενεργειών', 'ADMIN'], ['#/monitor', 'Παρακολούθηση υπηρεσιών', 'ADMIN']]],
  ['Γραφείο', [['#/docs', 'Τιμολόγια', 'MANAGER'], ['#/payments', 'Εισπράξεις', 'MANAGER'], ['#/bank', 'Τράπεζες', 'MANAGER'],
    ['#/partners/customers', 'Πελάτες', 'MANAGER'], ['#/partners/suppliers', 'Προμηθευτές', 'MANAGER'],
    ['#/gl', 'Λογιστικοποίηση', 'MANAGER'], ['#/py', 'Ώρες στη μισθοδοσία', 'MANAGER']]],
  ['Αναφορές', [['#/dash', 'Πίνακας: σήμερα, τώρα', 'MANAGER'], ['#/day', 'Σύνοψη ημέρας', 'MANAGER'], ['#/chart', 'Γράφημα πωλήσεων', 'MANAGER'], ['#/reports/sales', 'Πωλήσεις', 'MANAGER'], ['#/reports/vat', 'ΦΠΑ', 'MANAGER'],
    ['#/reports/min-stock', 'Ελάχιστο απόθεμα', 'MANAGER'], ['#/reports/sales-by', 'Πωλήσεις ανά κατάστημα', 'MANAGER'],
    ['#/reports/sco', 'Αυτόματα ταμεία', 'MANAGER'], ['#/reports/shifts', 'Βάρδιες και ταμίες', 'MANAGER'],
    ['#/reports/consumption', 'Αναλώσεις', 'MANAGER'], ['#/reports/trial-items', 'Ισοζύγιο ειδών', 'MANAGER'],
    ['#/reports/trial-customers', 'Ισοζύγιο πελατών', 'MANAGER'], ['#/reports/trial-suppliers', 'Ισοζύγιο προμηθευτών', 'MANAGER'],
    ['#/reports/profit', 'Μικτό κέρδος', 'MANAGER'], ['#/reports/stock-value', 'Αξία αποθήκης', 'MANAGER'], ['#/reports/year-end', 'Αλλαγή χρόνου', 'MANAGER']]],
];

let session = null;
try { session = JSON.parse(sessionStorage.getItem('mm') || 'null'); } catch (e) { session = null; }

// the app of Android (Capacitor): the pages from the phone itself (http://localhost), the REST service at
// the address of the shop, kept on the phone (e.g. http://192.168.1.10:8090). In a browser: this server
const APP = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
let server = '';
if (APP) {
  try { server = localStorage.getItem('mm.server') || ''; } catch (e) { server = ''; }
}

// -- a little DOM ------------------------------------------------------------------------------------
// a part of a page that is not there (null, undefined, false) is left out, as el() does, also where the
// children of an element are replaced or added (the DOM would write the word "null" in the page)
for (const name of ['replaceChildren', 'append', 'prepend']) {
  const dom = Element.prototype[name];
  Element.prototype[name] = function (...kids) {
    return dom.apply(this, kids.filter((k) => k !== null && k !== undefined && k !== false));
  };
}
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) {
    if (k === null || k === undefined || k === false) continue;
    e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return e;
}
const can = (role) => session && RANK[session.role] >= RANK[role];
// the rights of the user (MM_RIGHTS, /api/auth/rights): a screen (e.g. ITEMS), a field or an action of it
// (ITEMS.COST, DOCS.POST): N none, R read, W write; the server checks them too
const LV = { N: 0, R: 1, W: 2 };
const may = (screen, item, level = 'R') => !!(session && session.rights)
  && LV[session.rights[item ? `${screen}.${item}` : screen] || 'N'] >= LV[level];
const act = (screen, item) => may(screen, item, 'W');
async function loadRights() {
  const r = await api('auth/rights');
  session.rights = r.rights;
  session.menu = r.menu;
  sessionStorage.setItem('mm', JSON.stringify(session));
}
const nf2 = new Intl.NumberFormat('el-GR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf3 = new Intl.NumberFormat('el-GR', { maximumFractionDigits: 3 });
const money = (v) => (v === null || v === undefined ? '' : nf2.format(v));
const qty = (v) => (v === null || v === undefined ? '' : nf3.format(v));
const nf4 = new Intl.NumberFormat('el-GR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const money4 = (v) => (v === null || v === undefined ? '' : nf4.format(v));      // a cost by piece
function day(iso) {           // 2026-11-15 or 2026-11-15T09:30 -> 15/11/2026 (09:30)
  if (!iso) return '';
  const [d, t] = String(iso).split('T');
  const [y, m, dd] = d.split('-');
  return `${dd}/${m}/${y}` + (t ? ' ' + t.slice(0, 5) : '');
}
const isoToday = () => new Date().toISOString().slice(0, 10);
const isoYearStart = () => new Date().getFullYear() + '-01-01';
function num(v, fmt = money, cls = 'num') {
  return el('td', { class: cls + (v < 0 ? ' neg' : '') }, fmt(v));
}
function table(head, rows) {
  return el('div', { class: 'table-wrap' },
    el('table', {}, el('thead', {}, el('tr', {}, head.map(([t, c]) => el('th', { class: c || null }, t)))),
      el('tbody', {}, rows)));
}
// pages: "< Previous  Page 2 of 7 (312)  Next >" and the rows of a page (25, 50, 100)
let pageSize = 50;
try { pageSize = Number(localStorage.getItem('mm.pageSize')) || 50; } catch (e) { pageSize = 50; }
function pager(total, offset, limit, go) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const page = Math.floor(offset / limit) + 1;
  const size = el('select', {
    'aria-label': 'Γραμμές ανά σελίδα',
    onchange: () => {
      pageSize = Number(size.value);
      try { localStorage.setItem('mm.pageSize', String(pageSize)); } catch (e) { /* a private window */ }
      go(0);
    },
  }, [25, 50, 100].map((n) => el('option', { value: n, selected: n === limit }, n + ' ανά σελίδα')));
  return el('div', { class: 'row pager' },
    el('button', { type: 'button', disabled: page <= 1, onclick: () => go(0) }, '«'),
    el('button', { type: 'button', disabled: page <= 1, onclick: () => go(offset - limit) }, '‹ Προηγούμενη'),
    el('span', { class: 'muted' }, `Σελίδα ${page} από ${pages} (${total})`),
    el('button', { type: 'button', disabled: page >= pages, onclick: () => go(offset + limit) }, 'Επόμενη ›'),
    el('button', { type: 'button', disabled: page >= pages, onclick: () => go((pages - 1) * limit) }, '»'),
    size);
}
function toast(text, bad) {
  const t = $('#toast');
  t.textContent = text;
  t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.className = ''; }, bad ? 5000 : 2500);
}
// a button of the camera next to a field of scans (where the page may use the camera): the code read
// goes into the field, then done (a form sent, or the Enter of the field)
function camera(input, done) {
  if (!canScan()) return null;
  return el('button', {
    type: 'button', class: 'cam', 'aria-label': 'Σάρωση με την κάμερα', title: 'Κάμερα',
    onclick: async () => {
      try {
        const text = await scanOnce();
        if (!text) return;
        input.value = codeOf(text);
        if (done) done(); else if (input.form) input.form.requestSubmit();
        else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      } catch (e) { toast(e.message, true); }
    },
  }, '📷');
}
function show(...kids) {
  main().replaceChildren(...kids.filter((k) => k !== null && k !== undefined && k !== false));   // (else "null" as text)
}

// -- the REST service ------------------------------------------------------------------------------
async function api(path, body) {
  const opts = { headers: {} };
  if (session) opts.headers.Authorization = 'Bearer ' + session.token;
  if (body !== undefined) {
    opts.method = 'POST';
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let r;
  try {
    r = await fetch(server + '/api/' + path, opts);
  } catch (e) {                                    // no answer at all: the network, the address
    throw new Error(APP ? 'Δεν απαντά το μαγαζί (' + server + '): WiFi, διεύθυνση;' : 'Δεν απαντά ο server');
  }
  let data = null;
  try { data = await r.json(); } catch (e) { data = { error: 'http_' + r.status, message: r.statusText }; }
  if (r.status === 401 && path !== 'auth/login') {
    logoutLocal();
    toast('Η σύνδεση έληξε: συνδέσου ξανά', true);
    throw new Error('auth');
  }
  if (!r.ok) {
    const err = new Error(data && data.message ? data.message : 'σφάλμα ' + r.status);
    err.code = data && data.error;
    throw err;
  }
  return data;
}
function fail(e) {
  if (e && e.message !== 'auth') toast(e.message, true);
}

// -- login -----------------------------------------------------------------------------------------
function logoutLocal(quiet) {
  bellStop();
  session = null;
  sessionStorage.removeItem('mm');
  if (!quiet) render();
}
// -- the bell: the orders of the customers (/shop/) not confirmed yet, asked every 30 seconds; their
// count next to «Παραγγελίες» (and ☰, and the title of the tab); a new one: a sound (Web Audio, no file:
// the browser allows it after a click on the page, e.g. the login) and a message
const bell = { timer: null, seen: null, count: 0, audio: null, title: document.title };
const soundOn = () => { try { return localStorage.getItem('mm.sound') !== 'off'; } catch (e) { return true; } };
function bellSound() {
  if (!soundOn() || !bell.audio) return;
  const t = bell.audio.currentTime;
  [[880, 0], [1320, 0.18], [880, 0.5], [1320, 0.68]].forEach(([f, at]) => {
    const o = bell.audio.createOscillator();
    const g = bell.audio.createGain();
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + at);
    g.gain.exponentialRampToValueAtTime(0.3, t + at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.16);
    o.connect(g).connect(bell.audio.destination);
    o.start(t + at);
    o.stop(t + at + 0.17);
  });
}
// the sound needs a gesture of the user first: the first click or key makes it ready
function bellAudio() {
  const A = window.AudioContext || window.webkitAudioContext;
  if (!A) return;
  if (!bell.audio) bell.audio = new A();
  if (bell.audio.state === 'suspended') bell.audio.resume().catch(() => {});
}
document.addEventListener('pointerdown', bellAudio, { capture: true });
document.addEventListener('keydown', bellAudio, { capture: true });
function bellBadge() {
  const n = bell.count;
  const a = $('#nav a[href="#/orders"]');
  if (a) {
    let b = a.querySelector('.nav-count');
    if (n && !b) a.append(b = el('span', { class: 'nav-count', 'aria-label': n + ' νέες online' }));
    if (b) { if (n) b.textContent = String(n); else b.remove(); }
  }
  if (n) $('#menu').dataset.n = String(n); else delete $('#menu').dataset.n;
  document.title = (n ? `(${n}) ` : '') + bell.title;
}
async function bellCheck() {
  if (!session || !may('ORDERS')) return;
  let r;
  try { r = await api('orders/new'); } catch (e) { return; }      // the network: next time
  bell.count = r.count || 0;
  const last = r.last_id || 0;
  if (bell.seen === null) bell.seen = last;                        // the first time: no sound
  else if (last > bell.seen) {
    bell.seen = last;
    bellSound();
    toast('Νέα online παραγγελία: ' + (r.last_name || '') + ' · Παραγγελίες');
    // the list of the orders open (no new one being written): shown again with it
    const f = $('main form input[name=name]');
    if (location.hash.startsWith('#/orders') && !(f && f.value) && !($('main form input[name=phone]') || {}).value) render();
  }
  bellBadge();
}
// back to the tab (a browser asks seldom in a tab in the background): at once
window.addEventListener('focus', () => { if (bell.timer) bellCheck(); });
function bellStart() {
  if (bell.timer) return;
  bellCheck();
  bell.timer = setInterval(bellCheck, 30000);
}
// -- the backup (db/backup.ps1, db/backup.sh): a manager sees on every page when the last good one is too old or the
// last one failed; asked at the login and every 30 minutes
const backupCheck = { timer: null, monitor: null };
// the red line on top: the backup, the services down (MONITOR: the page #/monitor), each its own line
const notices = { backup: null, monitor: null };
function noticeShow() {
  const box = $('#notice');
  box.replaceChildren(...Object.values(notices).filter(Boolean).map((x) => el('div', {}, x)));
  box.hidden = !box.childElementCount;
}
async function monitorNotice() {
  if (!session || !may('MONITOR')) { notices.monitor = null; noticeShow(); return; }
  let r;
  try { r = await api('monitor/down'); } catch (e) { return; }
  notices.monitor = r.length ? el('a', { href: '#/monitor', class: 'notice-link' },
    'Εκτός λειτουργίας: ' + r.map((x) => `${x.name} (από ${day(x.since)})`).join(', ')) : null;
  noticeShow();
}
async function backupNotice() {
  if (!session || !may('DAY')) { notices.backup = null; noticeShow(); return; }
  let r;
  try { r = await api('backup'); } catch (e) { return; }
  // (the command of the server: Windows backup.ps1, Linux db/backup.sh: docs/ODIGIES_LINUX.md)
  const linux = r.os === 'linux';
  const text = {
    NEVER: 'Δεν έχει γίνει ακόμα backup της βάσης: ' + (linux ? 'sudo db/backup.sh --install στον server.' : 'backup.ps1 -Install στο PC του μαγαζιού.'),
    OLD: `Το τελευταίο backup της βάσης έγινε πριν από ${Math.floor(r.days)} μέρες (${day(r.ok_at)}): `
      + (linux ? 'db/backup.sh --status στον server.' : 'backup.ps1 -Status στο PC του μαγαζιού.'),
    FAILED: `Το τελευταίο backup της βάσης απέτυχε (${day(r.failed_at)}): ${r.error || ''}`,
  }[r.state];
  notices.backup = text || null;
  noticeShow();
}
function backupStart() {
  if (backupCheck.timer) return;
  backupNotice();
  backupCheck.timer = setInterval(backupNotice, 30 * 60000);
  monitorNotice();
  backupCheck.monitor = setInterval(monitorNotice, 60000);
}
function bellStop() {
  clearInterval(backupCheck.timer);
  clearInterval(backupCheck.monitor);
  Object.assign(backupCheck, { timer: null, monitor: null });
  Object.assign(notices, { backup: null, monitor: null });
  noticeShow();
  clearInterval(bell.timer);
  Object.assign(bell, { timer: null, seen: null, count: 0 });
  bellBadge();
}

// the address of the shop, once (the app): asked, its service checked (/api/health), kept on the phone
function serverPage() {
  $('#top').hidden = true;
  const addr = el('input', { name: 'server', inputmode: 'url', autocomplete: 'off', placeholder: 'π.χ. 192.168.1.10:8090', value: server.replace(/^https?:\/\//, '') });
  const msg = el('p', { class: 'neg', role: 'alert' });
  const form = el('form', {
    onsubmit: async (ev) => {
      ev.preventDefault();
      msg.textContent = '';
      let v = addr.value.trim().replace(/\/+$/, '');
      if (!v) return;
      if (!/^https?:\/\//i.test(v)) v = 'http://' + v;
      if (!/:\d+$/.test(v.replace(/^https?:\/\//i, ''))) v += ':8090';
      try {
        const r = await fetch(v + '/api/health');
        if (!r.ok) throw new Error();
        if (v !== server) logoutLocal(true);
        server = v;
        try { localStorage.setItem('mm.server', server); } catch (e) { /* kept for this time only */ }
        render();
      } catch (e) {
        msg.textContent = 'Δεν απαντά: ' + v + '. Είναι το κινητό στο WiFi του μαγαζιού, και τρέχει το mm-api εκεί;';
      }
    },
  }, el('label', {}, 'Η διεύθυνση του μαγαζιού', addr), el('button', { class: 'primary', type: 'submit' }, 'Σύνδεση'), msg);
  show(el('div', { class: 'panel login' }, el('h1', {}, 'Mini market'),
    el('p', { class: 'muted' }, 'Η διεύθυνση του υπολογιστή όπου τρέχει το mm-api (run_api.ps1 -Bind 0.0.0.0).'), form));
  addr.focus();
}

function loginPage() {
  $('#top').hidden = true;
  const user = el('input', { name: 'username', autocomplete: 'username', required: true, autofocus: true });
  const pw = el('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const msg = el('p', { class: 'neg', role: 'alert' });
  const form = el('form', {
    onsubmit: async (ev) => {
      ev.preventDefault();
      msg.textContent = '';
      try {
        const r = await api('auth/login', { username: user.value, password: pw.value });
        session = { token: r.token, username: r.username, role: r.role, warehouse_id: r.warehouse_id, warehouse: r.warehouse,
          warehouse_name: r.warehouse_name, register: r.register };
        sessionStorage.setItem('mm', JSON.stringify(session));
        await loadRights();
        pw.value = '';
        if (!location.hash || location.hash === '#/login') location.hash = '#/items';
        render();
      } catch (e) {
        pw.value = '';
        msg.textContent = e.message;
        pw.focus();
      }
    },
  }, el('label', {}, 'Όνομα χρήστη', user), el('label', {}, 'Κωδικός', pw),
  el('button', { class: 'primary', type: 'submit' }, 'Σύνδεση'), msg);
  show(el('div', { class: 'panel login' }, el('h1', {}, 'Mini market'), form,
    APP ? el('p', { class: 'muted' }, 'Μαγαζί: ' + server + ' · ', el('a', {
      href: '#', onclick: (ev) => { ev.preventDefault(); serverPage(); },
    }, 'αλλαγή')) : null));
  user.focus();
}

// -- the items -------------------------------------------------------------------------------------
async function itemsPage(params) {
  const q = el('input', { name: 'q', type: 'search', placeholder: 'περιγραφή, κωδικός ή barcode', value: params.get('q') || '' });
  const out = el('div');
  const go = async (offset = 0) => {
    try {
      const r = await api(`items?limit=${pageSize}&offset=${Math.max(0, offset)}&q=` + encodeURIComponent(q.value.trim()));
      out.replaceChildren(pager(r.total, r.offset, r.limit, go), table(
        [['Κωδικός'], ['Περιγραφή'], ['Κατηγορία', 'hide-phone'], ['Τιμή', 'num'], ['Απόθεμα', 'num'], ['Ελάχ.', 'num hide-phone']],
        r.rows.map((x) => el('tr', { class: 'click', onclick: () => { location.hash = '#/item/' + encodeURIComponent(x.code); } },
          el('td', {}, x.code), el('td', { class: 'wrap' }, x.name), el('td', { class: 'hide-phone' }, x.category),
          num(x.price), el('td', { class: 'num' + (x.stock < x.min_stock ? ' neg' : '') }, qty(x.stock)),
          el('td', { class: 'num hide-phone' }, qty(x.min_stock))))), r.total > r.limit ? pager(r.total, r.offset, r.limit, go) : null);
      if (!r.rows.length) out.replaceChildren(el('p', { class: 'muted' }, 'Τίποτα.'));
    } catch (e) { fail(e); }
  };
  let timer;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => go(0), 250); });
  q.addEventListener('keydown', async (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    const v = q.value.trim();
    if (/^\d{8,14}$/.test(v)) location.hash = '#/item/' + encodeURIComponent(v);   // a barcode: straight to it
    else go(0);
  });
  show(el('h1', {}, 'Είδη'), el('div', { class: 'panel row' }, el('label', { style: null }, 'Αναζήτηση', q), camera(q)), out);
  q.focus();
  go();
}

async function itemPage(code) {
  try {
    const x = await api('items/' + encodeURIComponent(code));
    // (a field the user may not read: not there)
    const f = (item, row) => (may('ITEMS', item) ? [row] : []);
    const rows = [['Κωδικός', x.code], ['Barcode', x.barcode], ['Κατηγορία', x.category], ['Μονάδα', x.unit],
      ...f('PRICE', ['Τιμή λιανικής', money(x.price)]), ...f('WHOLESALE_PRICE', ['Χονδρική', money(x.wholesale_price)]),
      ['ΦΠΑ', x.vat_code + ' ' + x.vat_rate + '%'],
      ...f('STOCK', ['Απόθεμα', qty(x.stock)]), ...f('STOCK', ['Δεσμευμένα', qty(x.reserved)]), ...f('STOCK', ['Διαθέσιμα', qty(x.available)]),
      ...f('MIN_STOCK', ['Ελάχιστο', qty(x.min_stock)])];
    if (x.serial_tracked === 'Y') rows.push(['Διαθέσιμες κάρτες', x.cards]);
    rows.push(['Βάρος τεμαχίου', x.unit === 'KG' ? 'ζυγίζεται στο ταμείο' : x.weight_g ? qty(x.weight_g) + ' g' : '—'],
      ['Έλεγχος ηλικίας', x.age_check === 'Y' ? 'ναι' : 'όχι']);
    if (may('ITEMS', 'COST')) rows.splice(6, 0, ['Κόστος (τελευταία αγορά)', money(x.cost)]);
    if (may('ITEMS', 'FIFO')) rows.splice(7, 0, ['Κόστος FIFO (επόμενο)', x.fifo_next === null ? '' : money4(x.fifo_next)]);
    show(el('h1', {}, x.name),
      el('div', { class: 'panel' }, el('dl', { class: 'kv' }, rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v ?? '')]))),
      // more than one warehouse (the central store, the branches): its stock in each
      x.warehouses && x.warehouses.length > 1 && may('ITEMS', 'STOCK') ? el('div', { class: 'panel' }, el('h2', {}, 'Απόθεμα ανά αποθήκη'),
        table([['Αποθήκη'], ['Απόθεμα', 'num'], ['Ελάχιστο', 'num']], x.warehouses.map((w) => el('tr', {},
          el('td', {}, `${w.code} ${w.name}` + (w.main === 'Y' ? ' (κεντρική)' : '')),
          el('td', { class: 'num' + (w.stock < w.min_stock ? ' neg' : '') }, qty(w.stock)),
          el('td', { class: 'num' }, may('WAREHOUSES') && w.main !== 'Y' ? el('a', { href: '#/warehouse/' + w.id }, qty(w.min_stock)) : qty(w.min_stock)))))) : null,
      may('ITEMS', 'FIFO') && x.fifo && x.fifo.length ? el('div', { class: 'panel' }, el('h2', {}, `Το απόθεμα ανά παραλαβή (FIFO): ${money(x.fifo_value)} €`),
        el('p', { class: 'muted' }, 'Πρώτα φεύγουν τα παλιότερα, με το κόστος τους.'),
        table([['Παραλαβή'], ['Από'], ['Ποσότητα', 'num'], ['Μένουν', 'num'], ['Κόστος', 'num'], ['Αξία', 'num']],
          fifoRows(x.fifo).map((f) => el('tr', { class: f.left_ < 0 ? 'expired' : null },
            el('td', {}, f.left_ < 0 ? 'Έλλειμμα (πουλήθηκαν πριν έρθουν)' : day(f.in_at) + (f.n > 1 ? ' – ' + day(f.last_at) : '')),
            el('td', {}, f.n > 1 ? `${f.n} κινήσεις` : f.doc_id ? el('a', { href: '#/doc/' + f.doc_id }, `${f.doc_type} ${f.doc_no}`) : 'κίνηση αποθήκης'),
            num(f.qty, qty), num(f.left_, qty), num(f.unit_cost, money4), num(f.left_ * f.unit_cost))))) : null,
      may('ITEMS', null, 'W') ? itemScoBox(x) : null,
      el('div', { class: 'row' },
        el('button', { onclick: () => history.back() }, 'Πίσω'),
        el('button', { onclick: () => { labelAdd(x, 1); location.hash = '#/labels'; } }, 'Ετικέτα'),
        may('PARTS') ? el('button', { onclick: () => { location.hash = '#/parts?q=' + encodeURIComponent(x.code); } }, 'Ισοδύναμα') : null,
        may('LEDGERS') && el('button', { class: 'primary', onclick: () => { location.hash = '#/ledger/item/' + x.id; } }, 'Καρτέλα')));
  } catch (e) {
    fail(e);
    show(el('h1', {}, 'Είδη'), el('p', { class: 'muted' }, 'Δεν βρέθηκε: ' + code), el('a', { href: '#/items' }, 'Στα είδη'));
  }
}

// the self-checkout of an item: the weight of a piece (the bagging scale), the age of the buyer
function itemScoBox(x) {
  const w = el('input', { name: 'weight_g', type: 'number', step: '0.1', min: '0.1', class: 'w6', value: x.weight_g ?? '',
    disabled: x.unit === 'KG', 'aria-label': 'Βάρος τεμαχίου σε γραμμάρια' });
  const age = el('input', { type: 'checkbox', name: 'age_check', checked: x.age_check === 'Y' });
  return el('details', { class: 'panel' }, el('summary', {}, 'Αυτόματο ταμείο: βάρος, ηλικία'),
    el('form', { class: 'row', onsubmit: async (ev) => {
      ev.preventDefault();
      try {
        await api(`items/${encodeURIComponent(x.code)}/sco`, { weight_g: w.value === '' ? null : Number(w.value), age_check: age.checked ? 'Y' : 'N' });
        toast('Αποθηκεύτηκε');
        itemPage(x.code);
      } catch (e) { fail(e); }
    } }, el('label', {}, 'Βάρος τεμαχίου (g)', w), el('label', { class: 'check' }, age, 'Έλεγχος ηλικίας'),
    el('button', { type: 'submit', class: 'primary' }, 'Αποθήκευση')),
    el('p', { class: 'muted' }, 'Η ζυγαριά της σακούλας συγκρίνει το καλάθι με το βάρος των ειδών. Χωρίς βάρος: ελέγχεται μόνο αν λείπει κάτι.'));
}

// the layers of an item one after another at the same cost: one row (the same for FIFO), its first and
// last date, how many
function fifoRows(layers) {
  const out = [];
  for (const f of layers) {
    const p = out[out.length - 1];
    if (p && f.left_ > 0 && p.left_ > 0 && f.unit_cost === p.unit_cost) {
      p.qty += f.qty; p.left_ += f.left_; p.n += 1; p.last_at = f.in_at;
    } else out.push({ ...f, n: 1, last_at: f.in_at });
  }
  return out;
}

// -- customers and suppliers -----------------------------------------------------------------------
async function partnersPage(kind, params) {
  const one = kind === 'customers' ? 'Πελάτες' : 'Προμηθευτές';
  const q = el('input', { type: 'search', placeholder: 'επωνυμία ή ΑΦΜ', value: params.get('q') || '' });
  const out = el('div');
  const go = async (offset = 0) => {
    try {
      const r = await api(`${kind}?limit=${pageSize}&offset=${Math.max(0, offset)}&q=` + encodeURIComponent(q.value.trim()));
      out.replaceChildren(pager(r.total, r.offset, r.limit, go), table([['Επωνυμία'], ['ΑΦΜ'], ['Τηλέφωνο', 'hide-phone'], ['Email', 'hide-phone']],
        r.rows.map((x) => el('tr', { class: 'click', onclick: () => { location.hash = `#/partner/${kind}/${x.id}`; } },
          el('td', { class: 'wrap' }, x.name), el('td', {}, x.afm || ''), el('td', { class: 'hide-phone' }, x.phone || ''),
          el('td', { class: 'hide-phone' }, x.email || '')))));
    } catch (e) { fail(e); }
  };
  let timer;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => go(0), 250); });
  show(el('h1', {}, one), el('div', { class: 'panel row' }, el('label', {}, 'Αναζήτηση', q)), out);
  go();
}

async function partnerPage(kind, id) {
  try {
    const x = await api(`${kind}/${id}`);
    const who = kind === 'customers' ? 'customer' : 'supplier';
    show(el('h1', {}, x.name),
      el('div', { class: 'panel' }, el('dl', { class: 'kv' },
        [['ΑΦΜ', x.afm], ['ΔΟΥ', x.doy], ['Διεύθυνση', x.address], ['Τηλέφωνο', x.phone], ['Email', x.email]]
          .flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v || '')]),
        el('dt', {}, kind === 'customers' ? 'Υπόλοιπο (χρωστάει)' : 'Υπόλοιπο (του χρωστάμε)'),
        el('dd', { class: 'big' + (x.balance < 0 ? ' neg' : '') }, money(x.balance)))),
      kind === 'customers' ? pointsBox(x) : null,
      el('div', { class: 'row' }, el('button', { onclick: () => history.back() }, 'Πίσω'),
        el('button', { class: 'primary', onclick: () => { location.hash = `#/ledger/${who}/${x.id}`; } }, 'Καρτέλα')));
  } catch (e) { fail(e); }
}

// -- the points of a customer: its card (a barcode, printed the size of a bank card), its points, their
// moves; a card for one without
function pointsBox(x) {
  const box = el('div', { class: 'panel' }, el('h2', {}, 'Κάρτα πόντων'));
  if (!x.card) {
    box.append(el('p', { class: 'muted' }, 'Ο πελάτης δεν έχει κάρτα πόντων.'),
      el('button', {
        type: 'button',
        onclick: async () => {
          try { await api(`customers/${x.id}/card`, {}); toast('Νέα κάρτα'); render(); } catch (e) { fail(e); }
        },
      }, 'Νέα κάρτα'));
    return box;
  }
  box.append(el('div', { class: 'row' }, loyaltyCard(x.name, x.card),
    el('div', {}, el('p', { class: 'big' }, `${x.points} πόντοι`),
      el('button', { type: 'button', onclick: () => printCard(x.name, x.card) }, 'Εκτύπωση κάρτας'))),
  x.point_moves.length ? table([['Ημέρα'], ['Απόδειξη'], ['Κίνηση'], ['Πόντοι', 'num']],
    x.point_moves.map((m) => el('tr', {}, el('td', {}, day(m.move_at)), el('td', {}, m.doc_no ? 'ΑΛΠ ' + m.doc_no : ''),
      el('td', {}, m.note || ''), num(m.points, (v) => (v > 0 ? '+' : '') + v))))
    : el('p', { class: 'muted' }, 'Καμία κίνηση πόντων ακόμα.'));
  return box;
}
function loyaltyCard(name, card) {
  const b = itemBars({ barcode: card, code: card });
  return el('div', { class: 'loyalty-card' }, el('div', { class: 'lc-title' }, 'Κάρτα πόντων'),
    el('div', { class: 'lc-name' }, name), el('div', { class: 'bc' }, barsSvg(b.bars), el('div', { class: 'digits' }, b.text)));
}
function printCard(name, card) {
  const old = document.getElementById('cardprint');
  if (old) old.remove();
  document.body.classList.remove('printing-doc', 'printing-receipt');
  document.body.append(el('div', { id: 'cardprint' }, loyaltyCard(name, card)));
  document.body.classList.add('printing-card');
  const done = () => { document.body.classList.remove('printing-card'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

// -- a ledger: the carry-over, the moves with the running balance, the totals ----------------------
async function ledgerPage(what, id, params) {
  const from = el('input', { type: 'date', value: params.get('from') || isoYearStart() });
  const to = el('input', { type: 'date', value: params.get('to') || isoToday() });
  const out = el('div');
  const item = what === 'item';
  const go = async (offset = 0) => {
    try {
      const r = await api(`ledger/${what}/${id}?from=${from.value}&to=${to.value}&limit=${pageSize}&offset=${Math.max(0, offset)}`);
      const f = item ? qty : money;
      const lastPage = r.offset + r.limit >= r.total;
      const carry = (label, c) => el('tr', { class: 'carry' }, el('td'), el('td'), el('td', { class: 'wrap' }, label),
        num(c.debit, f), num(c.credit, f), num(c.balance, f));
      const rows = [carry('Από μεταφορά', r.carry_in)];
      r.rows.forEach((x) => rows.push(el('tr', {}, el('td', {}, day(x.ldate)), el('td', {}, x.doc_text || ''),
        el('td', { class: 'wrap' }, item && x.partner ? x.partner + ' - ' + x.descr : x.descr),
        num(x.debit, f), num(x.credit, f), num(x.balance, f))));
      if (!lastPage) {
        rows.push(carry('Σε μεταφορά', r.carry_out));
      } else {
        rows.push(el('tr', { class: 'total' }, el('td'), el('td'), el('td', {}, 'Σύνολα περιόδου'), num(r.debit, f), num(r.credit, f), el('td')));
        rows.push(el('tr', { class: 'total' }, el('td'), el('td'), el('td', {}, 'Από προηγούμενη περίοδο'), el('td'), el('td'), num(r.open, f)));
        rows.push(el('tr', { class: 'total' }, el('td'), el('td'), el('td', {}, item ? 'Τελικό απόθεμα' : 'Γενικό υπόλοιπο'),
          el('td'), el('td'), num(r.close, f)));
      }
      out.replaceChildren(el('p', { class: 'muted' }, `${day(r.from)} - ${day(r.to)} · ${r.total} κινήσεις`),
        pager(r.total, r.offset, r.limit, go),
        table([['Ημερομηνία'], ['Παραστατικό'], ['Περιγραφή'], [item ? 'Εισαγωγή' : 'Χρέωση', 'num'],
          [item ? 'Εξαγωγή' : 'Πίστωση', 'num'], [item ? 'Απόθεμα' : 'Υπόλοιπο', 'num']], rows),
        r.total > r.limit ? pager(r.total, r.offset, r.limit, go) : null);
      title.textContent = r.title;
    } catch (e) { fail(e); }
  };
  const title = el('h1', {}, 'Καρτέλα');
  show(title, el('form', { class: 'panel row', onsubmit: (ev) => { ev.preventDefault(); go(0); } },
    el('label', {}, 'Από', from), el('label', {}, 'Έως', to), el('button', { class: 'primary', type: 'submit' }, 'Εμφάνιση'),
    el('button', { type: 'button', onclick: () => history.back() }, 'Πίσω')), out);
  go(0);
}

// -- the reports -----------------------------------------------------------------------------------
async function reportPage(name, params) {
  const titles = { sales: 'Πωλήσεις ανά ημέρα', vat: 'ΦΠΑ πωλήσεων και αγορών', 'min-stock': 'Είδη κάτω από το ελάχιστο απόθεμα',
    'trial-items': 'Ισοζύγιο ειδών', 'trial-customers': 'Ισοζύγιο πελατών', 'trial-suppliers': 'Ισοζύγιο προμηθευτών',
    profit: 'Μικτό κέρδος', 'stock-value': 'Αξία αποθήκης', 'sales-by': 'Πωλήσεις ανά κατάστημα, ταμείο και ταμία',
    consumption: 'Αναλώσεις (δελτία ανάλωσης)', sco: 'Αυτόματα ταμεία: πωλήσεις και ειδοποιήσεις' };
  if (!titles[name]) { show(el('h1', {}, 'Δεν υπάρχει αυτή η αναφορά')); return; }
  const trial = name.startsWith('trial-');
  const all = el('input', { type: 'checkbox', name: 'all', checked: params.get('all') === '1' });
  const from = el('input', { type: 'date', value: params.get('from') || isoYearStart() });
  const to = el('input', { type: 'date', value: params.get('to') || isoToday() });
  const out = el('div');
  // the costs (the gross profit, the value of the stock): FIFO or the last purchase; the one of the shop by default
  const costs = name === 'profit' || name === 'stock-value' || name === 'consumption' || (name === 'sales-by' && may('PROFIT'));
  // the sales by: store, register, cashier
  const by = el('select', { name: 'by' }, [['warehouse', 'Κατάστημα'], ['register', 'Ταμείο'], ['user', 'Ταμίας']]
    .map(([k, t]) => el('option', { value: k, selected: (params.get('by') || 'warehouse') === k }, t)));
  let rwhs = [];
  if (name === 'stock-value' || name === 'consumption') {
    try { rwhs = (await api('warehouses')).rows; } catch (e) { rwhs = []; }
  }
  const rwh = el('select', { name: 'warehouse' }, ...options(rwhs, 'code', (w) => `${w.code} ${w.name}`, params.get('warehouse') || '', 'Όλες οι αποθήκες'));
  const method = el('select', { name: 'method' }, el('option', { value: 'FIFO' }, 'FIFO (πρώτα τα παλιότερα)'),
    el('option', { value: 'LAST' }, 'Τελευταία τιμή αγοράς'));
  const makeDefault = el('button', {
    type: 'button',
    onclick: async () => {
      try { await api('reports/cost-method', { method: method.value }); toast('Η μέθοδος κόστους του συστήματος: ' + method.selectedOptions[0].text); go(); } catch (e) { fail(e); }
    },
  }, 'Να είναι η μέθοδος του συστήματος');
  makeDefault.hidden = !act('STOCK_VALUE', 'COST_METHOD');
  let first = true;
  const go = async () => {
    try {
      const m = costs ? (first ? params.get('method') || '' : method.value) : '';
      const r = await api(`reports/${name}?from=${from.value}&to=${to.value}` + (trial && all.checked ? '&all=1' : '') + (m ? '&method=' + m : '')
        + (name === 'sales-by' ? '&by=' + by.value : '')
        + (rwhs.length > 1 && rwh.value ? '&warehouse=' + encodeURIComponent(rwh.value) : ''));
      first = false;
      if (costs) { method.value = r.method; makeDefault.hidden = !r.default_method || r.method === r.default_method || !act('STOCK_VALUE', 'COST_METHOD'); }
      out.replaceChildren(trial ? trialTable(name, r, from.value, to.value) : name === 'sales' ? salesTable(r.rows) : name === 'vat' ? vatTable(r.rows)
        : name === 'profit' ? profitTable(r) : name === 'stock-value' ? stockValueTable(r) : name === 'sales-by' ? salesByTable(r)
          : name === 'consumption' ? consumptionTable(r) : name === 'sco' ? scoReport(r) : minTable(r.rows));
      if (name === 'min-stock' && r.rows.length && act('REP_MIN_STOCK', 'ORDER')) out.append(orderBox(r.rows));
    } catch (e) { fail(e); }
  };
  const form = name === 'min-stock' ? null
    : el('form', { class: 'panel row', onsubmit: (ev) => { ev.preventDefault(); go(); } },
      name === 'stock-value' ? null : el('label', {}, 'Από', from), name === 'stock-value' ? null : el('label', {}, 'Έως', to),
      name === 'sales-by' ? el('label', {}, 'Ανά', by) : null,
      costs ? el('label', {}, 'Μέθοδος κόστους', method) : null,
      rwhs.length > 1 ? el('label', {}, 'Αποθήκη', rwh) : null,
      trial ? el('label', { class: 'check' }, all, 'Και όσα έχουν μηδέν παντού') : null,
      el('button', { class: 'primary', type: 'submit' }, 'Εμφάνιση'), costs ? makeDefault : null);
  show(el('h1', {}, titles[name]), form, out);
  go();
}
// the self-checkouts: each kiosk (sales, cards of customers, alerts by kind, how long they waited), the
// tills beside them, day by day
const secs = (v) => (v === null || v === undefined ? '' : v < 60 ? `${v}″` : `${Math.floor(v / 60)}′ ${String(v % 60).padStart(2, '0')}″`);
function scoReport(r) {
  if (!r.rows.length) return el('p', { class: 'muted' }, 'Καμία κίνηση στα αυτόματα ταμεία σε αυτό το διάστημα.');
  const t = r.totals;
  const row = (x, label, cls) => el('tr', { class: cls || null }, el('td', {}, label),
    el('td', { class: 'num' }, x.receipts), num(x.total), num(x.avg_basket), el('td', { class: 'num hide-phone' }, x.members),
    el('td', { class: 'num' }, x.alerts), el('td', { class: 'num hide-phone' }, x.alerts_per_100 === null ? '' : qty(x.alerts_per_100)),
    el('td', { class: 'num hide-phone' }, x.help), el('td', { class: 'num hide-phone' }, x.age),
    el('td', { class: 'num hide-phone' }, x.weight), el('td', { class: 'num hide-phone' }, x.remove_),
    el('td', { class: 'num' }, secs(x.avg_wait)), el('td', { class: 'num hide-phone' }, secs(x.max_wait)),
    el('td', { class: 'num hide-phone' }, x.cancels));
  const fig = (label, value) => el('div', { class: 'fig' }, el('div', { class: 'fig-label' }, label), el('div', { class: 'fig-value' }, value));
  const share = r.tills.receipts + t.receipts ? Math.round((100 * t.receipts) / (r.tills.receipts + t.receipts)) : 0;
  return el('div', {},
    el('div', { class: 'figs' },
      fig('Αποδείξεις κιοσκιών', String(t.receipts)), fig('Πωλήσεις', money(t.total) + ' €'),
      fig('Μέσο καλάθι', money(t.avg_basket) + ' €' + (r.tills.receipts ? ` (ταμεία ${money(r.tills.avg_basket)} €)` : '')),
      fig('Μερίδιο στις αποδείξεις', share + '%'),
      fig('Χρειάστηκε υπάλληλος', `${t.alerts} φορές (${qty(t.alerts_per_100 ?? 0)} ανά 100 αποδείξεις)`),
      fig('Μέση αναμονή', secs(t.avg_wait) || '–')),
    table([['Κιόσκι'], ['Αποδείξεις', 'num'], ['Σύνολο', 'num'], ['Μέσο', 'num'], ['Με κάρτα πελάτη', 'num hide-phone'],
      ['Ειδοποιήσεις', 'num'], ['ανά 100', 'num hide-phone'], ['Βοήθεια', 'num hide-phone'], ['Ηλικία', 'num hide-phone'],
      ['Βάρος', 'num hide-phone'], ['Αφαίρεση', 'num hide-phone'], ['Μέση αναμονή', 'num'], ['Μέγιστη', 'num hide-phone'],
      ['Εγκαταλείψεις', 'num hide-phone']],
    [...r.rows.map((x) => row(x, `${x.code} ${x.name}`)), row(t, 'Σύνολο', 'total')]),
    el('h2', {}, 'Ανά ημέρα'),
    table([['Ημέρα'], ['Αποδείξεις', 'num'], ['Σύνολο', 'num'], ['Ειδοποιήσεις', 'num'], ['Μέση αναμονή', 'num']],
      r.days.map((d) => el('tr', {}, el('td', {}, day(d.day)), el('td', { class: 'num' }, d.receipts), num(d.total),
        el('td', { class: 'num' }, d.alerts), el('td', { class: 'num' }, secs(d.avg_wait))))),
    el('p', { class: 'muted' }, `Τα ταμεία με υπάλληλο στο ίδιο διάστημα: ${r.tills.receipts} αποδείξεις, ${money(r.tills.total)} €, `
      + `${r.tills.avg_lines ?? 0} γραμμές ανά απόδειξη. Αναμονή: από την ειδοποίηση ως την έγκριση του υπαλλήλου (ή την ακύρωση του καλαθιού).`));
}

// the consumptions: by warehouse and reason, their items, how many, what they cost; a subtotal of each
function consumptionTable(r) {
  if (!r.rows.length) return el('p', { class: 'muted' }, 'Καμία ανάλωση σε αυτό το διάστημα.');
  const out = [];
  let key = null;
  let sub = 0;
  let all = 0;
  const close = () => { if (key !== null) out.push(el('tr', { class: 'total' }, el('td', { colspan: 4 }, 'Σύνολο ' + key), num(sub))); };
  for (const x of r.rows) {
    const k = `${x.warehouse} · ${REASONS[x.reason] || x.reason}`;
    if (k !== key) { close(); key = k; sub = 0; out.push(el('tr', { class: 'group' }, el('th', { colspan: 5 }, k))); }
    sub += x.cost || 0;
    all += x.cost || 0;
    out.push(el('tr', {}, el('td', {}, x.code), el('td', { class: 'wrap' }, x.name), num(x.qty, qty), el('td', { class: 'num hide-phone' }, x.docs), num(x.cost)));
  }
  close();
  out.push(el('tr', { class: 'total' }, el('td', { colspan: 4 }, `Γενικό σύνολο (${r.method === 'LAST' ? 'τελευταία τιμή αγοράς' : 'FIFO'})`), num(all)));
  return table([['Κωδικός'], ['Είδος'], ['Ποσότητα', 'num'], ['Δελτία', 'num hide-phone'], ['Κόστος', 'num']], out);
}
// the sales by store, register or cashier: documents (receipts and invoices, less credit notes), net, total, the
// average; with a right to the gross profit, what they cost and the profit
function salesByTable(r) {
  const cost = r.rows.some((x) => x.cost !== null);
  const head = { warehouse: 'Κατάστημα', register: 'Ταμείο', user: 'Ταμίας' }[r.by];
  const sum = (k) => r.rows.reduce((a, x) => a + (x[k] || 0), 0);
  return table([[head], ['Παραστατικά', 'num'], ['Καθαρά', 'num'], ['Σύνολο', 'num'], ['Μέση απόδειξη', 'num hide-phone'],
    ...(cost ? [['Κόστος', 'num hide-phone'], ['Μικτό κέρδος', 'num']] : [])],
  [...r.rows.map((x) => el('tr', {}, el('td', {}, x.name || (r.by === 'register' ? 'Γραφείο (τιμολόγια)' : '-')),
    el('td', { class: 'num' }, x.docs), num(x.net), num(x.total), num(x.avg_total, money, 'num hide-phone'),
    ...(cost ? [num(x.cost, money, 'num hide-phone'), num(x.profit)] : []))),
  el('tr', { class: 'total' }, el('td', {}, 'Σύνολο'), el('td', { class: 'num' }, sum('docs')), num(sum('net')), num(sum('total')),
    el('td', { class: 'hide-phone' }), ...(cost ? [num(sum('cost'), money, 'num hide-phone'), num(sum('profit'))] : []))]);
}
// rows under their month, with the subtotal of each month and the grand total
function byMonth(rows, keyOf, cells, sums, label) {
  const out = [];
  const grand = Object.fromEntries(sums.map((s) => [s, 0]));
  let month = null;
  let sub = null;
  const close = () => {
    if (month !== null) out.push(el('tr', { class: 'total' }, el('td', {}, 'Σύνολο ' + month), ...label(sub)));
  };
  for (const x of rows) {
    const m = keyOf(x);
    if (m !== month) {
      close();
      month = m;
      sub = Object.fromEntries(sums.map((s) => [s, 0]));
    }
    sums.forEach((s) => { sub[s] += x[s] || 0; grand[s] += x[s] || 0; });
    out.push(el('tr', {}, ...cells(x)));
  }
  close();
  out.push(el('tr', { class: 'total' }, el('td', {}, 'Γενικό σύνολο'), ...label(grand)));
  return out;
}
function salesTable(rows) {
  const sums = ['alp_docs', 'alp_total', 'tpy_total', 'ppy_total', 'total'];
  const months = [...new Set(rows.map((x) => x.day.slice(0, 7)))];          // a page for each month
  const box = el('div');
  const head = [['Ημέρα'], ['Αποδείξεις', 'num'], ['Λιανική', 'num'], ['Τιμολόγια', 'num'], ['Πιστωτικά', 'num'], ['Σύνολο', 'num']];
  const cells = (s) => [num(s.alp_docs, qty), num(s.alp_total), num(s.tpy_total), num(s.ppy_total), num(s.total)];
  const all = Object.fromEntries(sums.map((k) => [k, rows.reduce((a, x) => a + (x[k] || 0), 0)]));
  const showMonth = (k) => {
    const m = months[k];
    const label = (x) => x.slice(5, 7) + '/' + x.slice(0, 4);
    const nav = months.length > 1 && el('div', { class: 'row pager' },
      el('button', { type: 'button', disabled: k <= 0, onclick: () => showMonth(k - 1) }, '‹ Προηγούμενος μήνας'),
      el('select', { 'aria-label': 'Μήνας', onchange: (ev) => showMonth(Number(ev.target.value)) },
        months.map((x, i) => el('option', { value: i, selected: i === k }, label(x)))),
      el('button', { type: 'button', disabled: k >= months.length - 1, onclick: () => showMonth(k + 1) }, 'Επόμενος μήνας ›'));
    const body = byMonth(rows.filter((x) => x.day.startsWith(m)), () => label(m),
      (x) => [el('td', {}, day(x.day)), num(x.alp_docs, qty), num(x.alp_total), num(x.tpy_total), num(x.ppy_total), num(x.total)],
      sums, cells);
    body.pop();                                       // (the month is the page: its total, not a grand one)
    body.push(el('tr', { class: 'total' }, el('td', {}, 'Σύνολο περιόδου'), ...cells(all)));
    box.replaceChildren(nav || '', table(head, body));
  };
  if (!months.length) return el('p', { class: 'muted' }, 'Καμία πώληση στο διάστημα.');
  showMonth(months.length - 1);                       // the last month first
  return box;
}
// the gross profit of the items in a period: the net of the sales less what they cost, by the method
// chosen (FIFO: the oldest first, at their costs; LAST: at the cost of the last purchase then), the cost
// by the other beside it; the differences of the stock (counts, withdrawals) apart
const METHOD = { FIFO: 'FIFO', LAST: 'τελευταίας αγοράς' };
function profitTable(r) {
  if (!r.rows.length) return el('p', { class: 'muted' }, 'Καμία πώληση στο διάστημα.');
  const other = r.method === 'LAST' ? 'FIFO' : 'LAST';
  const otherCost = (x) => (other === 'LAST' ? x.cost_last : x.cost_fifo);
  const t = r.rows.reduce((a, x) => ({ revenue: a.revenue + x.revenue, cost: a.cost + x.cost, profit: a.profit + x.profit, other: a.other + otherCost(x) }),
    { revenue: 0, cost: 0, profit: 0, other: 0 });
  const pct = (p, v) => (v ? nf2.format(p / v * 100) + '%' : '');
  const fig = (label, value, note) => el('div', { class: 'fig' }, el('div', { class: 'fig-label' }, label), el('div', { class: 'fig-value' }, value),
    note ? el('div', { class: 'fig-note' }, note) : null);
  return el('div', {},
    el('div', { class: 'figs' },
      fig('Καθαρές πωλήσεις', money(t.revenue) + ' €'),
      fig(`Κόστος (${METHOD[r.method]})`, money(t.cost) + ' €', `με ${METHOD[other]}: ${money(t.other)} €`),
      fig('Μικτό κέρδος', money(t.profit) + ' €', `${pct(t.profit, t.revenue)} · με ${METHOD[other]}: ${money(t.revenue - t.other)} €`),
      fig('Διαφορές αποθήκης (απογραφές, αποσύρσεις)', (r.stock_diff > 0 ? '−' : r.stock_diff < 0 ? '+' : '') + money(Math.abs(r.stock_diff)) + ' €',
        r.stock_diff > 0 ? 'έλλειμμα: λιγότερα από όσα έπρεπε' : r.stock_diff < 0 ? 'περίσσευμα: περισσότερα από όσα έπρεπε' : null)),
    table([['Κωδικός', 'hide-phone'], ['Είδος'], ['Ποσότητα', 'num'], ['Πωλήσεις', 'num'], [`Κόστος ${METHOD[r.method]}`, 'num'],
      [`Κόστος ${METHOD[other]}`, 'num hide-phone muted-col'], ['Κέρδος', 'num'], ['%', 'num hide-phone']],
    [...r.rows.map((x) => el('tr', {}, el('td', { class: 'hide-phone' }, x.code), el('td', { class: 'wrap' }, x.name),
      num(x.qty, qty), num(x.revenue), num(x.cost), num(otherCost(x), money, 'num hide-phone muted-col'), num(x.profit),
      el('td', { class: 'num hide-phone' }, pct(x.profit, x.revenue)))),
    el('tr', { class: 'total' }, el('td', { class: 'hide-phone' }), el('td', {}, 'Σύνολο'), el('td'), num(t.revenue), num(t.cost),
      num(t.other, money, 'num hide-phone muted-col'), num(t.profit), el('td', { class: 'num hide-phone' }, pct(t.profit, t.revenue)))]));
}
// the value of the stock now: by the method chosen, by the other beside it
function stockValueTable(r) {
  const rows = r.rows;
  if (!rows.length) return el('p', { class: 'muted' }, 'Κανένα απόθεμα.');
  const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
  const [mine, theirs] = r.method === 'LAST' ? ['value_last', 'value_fifo'] : ['value_fifo', 'value_last'];
  const other = r.method === 'LAST' ? 'FIFO' : 'LAST';
  return el('div', {},
    el('div', { class: 'figs' },
      el('div', { class: 'fig' }, el('div', { class: 'fig-label' }, `Αξία αποθήκης (${METHOD[r.method]})`), el('div', { class: 'fig-value' }, money(sum(mine)) + ' €'),
        el('div', { class: 'fig-note' }, `με ${METHOD[other]}: ${money(sum(theirs))} €`))),
    table([['Κατηγορία', 'hide-phone'], ['Κωδικός'], ['Είδος'], ['Απόθεμα', 'num'], ['Κόστος FIFO', 'num hide-phone'], ['Τελευταίας αγοράς', 'num hide-phone'],
      [`Αξία ${METHOD[r.method]}`, 'num'], [`Αξία ${METHOD[other]}`, 'num hide-phone muted-col']],
    [...rows.map((x) => el('tr', { class: 'click', onclick: () => { location.hash = '#/item/' + encodeURIComponent(x.code); } },
      el('td', { class: 'hide-phone' }, x.category), el('td', {}, x.code), el('td', { class: 'wrap' }, x.name), num(x.stock, qty),
      num(x.unit_cost, money4, 'num hide-phone'), num(x.last_cost, money4, 'num hide-phone'), num(x[mine]), num(x[theirs], money, 'num hide-phone muted-col'))),
    el('tr', { class: 'total' }, el('td', { class: 'hide-phone' }), el('td', {}, 'Σύνολο'), el('td'), el('td'), el('td', { class: 'hide-phone' }),
      el('td', { class: 'hide-phone' }), num(sum(mine)), num(sum(theirs), money, 'num hide-phone muted-col'))]));
}
function vatTable(rows) {
  const sums = ['s_net', 's_vat', 'p_net', 'p_vat', 'payable'];
  return table([['ΦΠΑ'], ['Καθαρά πωλ.', 'num'], ['ΦΠΑ πωλ.', 'num'], ['Καθαρά αγορ.', 'num'], ['ΦΠΑ αγορ.', 'num'], ['Προς απόδοση', 'num']],
    byMonth(rows, (x) => x.month.slice(5) + '/' + x.month.slice(0, 4),
      (x) => [el('td', {}, x.vat_code + ' ' + x.vat_rate + '%'), num(x.s_net), num(x.s_vat), num(x.p_net), num(x.p_vat), num(x.payable)],
      sums, (s) => sums.map((k) => num(s[k]))));
}
// a trial balance (ισοζύγιο): a row each, the totals of its ledger (no moves); a row opens its ledger for
// the same period. The items in quantities (no total of them: kilos and pieces), the partners in euros
function trialTable(name, r, f, t) {
  const item = name === 'trial-items';
  const who = { 'trial-items': 'item', 'trial-customers': 'customer', 'trial-suppliers': 'supplier' }[name];
  const fmt = item ? qty : money;
  const head = item ? [['Κωδικός'], ['Περιγραφή'], ['Μ.Μ.', 'hide-phone'], ['Από μεταφορά', 'num'], ['Εισαγωγές', 'num'], ['Εξαγωγές', 'num'], ['Απόθεμα', 'num']]
    : [['ΑΦΜ', 'hide-phone'], ['Επωνυμία'], ['Από μεταφορά', 'num'], ['Χρέωση', 'num'], ['Πίστωση', 'num'], ['Υπόλοιπο', 'num']];
  if (!r.rows.length) return el('p', { class: 'muted' }, 'Καμία κίνηση και κανένα υπόλοιπο σε αυτό το διάστημα.');
  const rows = r.rows.map((x) => el('tr', { class: 'click', onclick: () => { location.hash = `#/ledger/${who}/${x.id}?from=${f}&to=${t}`; } },
    item ? el('td', {}, x.code) : el('td', { class: 'hide-phone' }, x.code || ''), el('td', { class: 'wrap' }, x.name),
    item ? el('td', { class: 'hide-phone' }, x.unit || '') : null,
    num(x.open_bal, fmt), num(x.debit, fmt), num(x.credit, fmt), num(x.close_bal, fmt)));
  if (!item) {
    const s = r.totals;
    rows.push(el('tr', { class: 'total' }, el('td', { class: 'hide-phone' }), el('td', {}, 'Σύνολα'),
      num(s.open_bal), num(s.debit), num(s.credit), num(s.close_bal)));
  }
  return el('div', {}, el('p', { class: 'muted' }, `${day(r.from)} - ${day(r.to)} · ${r.rows.length} ` + (item ? 'είδη' : name === 'trial-customers' ? 'πελάτες' : 'προμηθευτές')),
    table(head, rows));
}
// the orders to the suppliers from the minimum stock: a draft delivery note of purchase each (the last
// supplier of the items; its draft, if there is one), printed as an order, posted when the goods come
function orderBox(rows) {
  const box = el('div', { class: 'panel' });
  const none = rows.filter((x) => !x.supplier).length;
  const draw = (r) => box.replaceChildren(el('h2', {}, 'Παραγγελίες σε προμηθευτές'),
    r ? el('p', {}, `${r.lines} γραμμές μπήκαν σε πρόχειρα δελτία παραλαβής:`) : el('p', { class: 'muted' },
      'Ένα πρόχειρο δελτίο παραλαβής για κάθε προμηθευτή (τον τελευταίο κάθε είδους), με όσα λείπουν, στο κόστος. Τυπώνεται ως παραγγελία· όταν έρθουν τα είδη, διόρθωσε τις ποσότητες και καταχώρισέ το.'
      + (none ? ` ${none} είδη δεν έχουν ακόμα προμηθευτή και μένουν έξω.` : '')),
    r ? el('ul', {}, r.drafts.map((x) => el('li', {}, el('a', { href: '#/doc/' + x.id }, `${x.supplier}: ${x.lines} είδη, ${money(x.total)}`))))
      : el('button', {
        type: 'button', class: 'primary',
        onclick: async () => { try { draw(await api('docs/from-min-stock', {})); } catch (e) { fail(e); } },
      }, 'Φτιάξε τις παραγγελίες'));
  draw(null);
  return box;
}
function minTable(rows) {
  if (!rows.length) return el('p', { class: 'muted' }, 'Κανένα είδος κάτω από το ελάχιστο.');
  return table([['Κατηγορία', 'hide-phone'], ['Κωδικός'], ['Περιγραφή'], ['Απόθεμα', 'num'], ['Ελάχιστο', 'num'], ['Λείπουν', 'num'],
    ['Τελευταίος προμηθευτής', 'hide-phone']],
  rows.map((x) => el('tr', {}, el('td', { class: 'hide-phone' }, x.category), el('td', {}, x.code), el('td', { class: 'wrap' }, x.name),
    num(x.stock, qty), num(x.min_stock, qty), num(x.missing, qty), el('td', { class: 'hide-phone' }, x.supplier || ''))));
}

// the order proposal (πρόταση παραγγελίας): for each supplier its items, from what they sold in the last days:
// the average a day × (the days until the goods come + the days they must last) + the minimum, less the stock
// and what is already ordered; the quantities changed by hand, then into the draft DPA of the supplier
async function suggestPage(params) {
  const days = el('input', { type: 'number', name: 'days', min: 1, max: 366, class: 'w6', value: params.get('days') || '' });
  const cover = el('input', { type: 'number', name: 'cover', min: 0, max: 366, class: 'w6', value: params.get('cover') || '' });
  const all = el('input', { type: 'checkbox', name: 'all', checked: params.get('all') === 'Y' });
  const head = el('p', { class: 'muted' });
  const out = el('div');
  const can = act('ORDER_SUGGEST', 'ORDER');
  const go = async () => {
    try {
      const q = new URLSearchParams();
      if (days.value) q.set('days', days.value);
      if (cover.value) q.set('cover', cover.value);
      if (all.checked) q.set('all', 'Y');
      const r = await api('order-suggest?' + q);
      days.placeholder = r.days;
      cover.placeholder = r.cover;
      head.textContent = `Οι πωλήσεις των τελευταίων ${r.days} ημερών· να φτάνουν για ${r.cover} ημέρες μετά την παράδοση `
        + `(σε ${r.lead} ημέρες, αν ο προμηθευτής δεν έχει δικές του)· μαζί και το ελάχιστο απόθεμα, μείον απόθεμα και ό,τι έχει ήδη παραγγελθεί.`;
      if (!r.suppliers.length) {
        out.replaceChildren(el('p', { class: 'muted panel' }, 'Τίποτα για παραγγελία: όλα τα είδη φτάνουν.'));
        return;
      }
      out.replaceChildren(...r.suppliers.map((s) => supplierBox(s, r)));
    } catch (e) { fail(e); }
  };
  const supplierBox = (s, r) => {
    const inputs = [];
    const total = el('strong');
    const sum = () => {
      total.textContent = money(inputs.reduce((a, [x, i]) => a + (Number(i.value) || 0) * (x.cost || 0), 0));
    };
    const lead = el('input', { type: 'number', min: 0, max: 365, class: 'w6', 'aria-label': 'Ημέρες παράδοσης', value: s.lead_days ?? '', placeholder: r.lead });
    const rows = s.rows.map((x) => {
      const q = el('input', {
        type: 'number', min: 0, step: x.unit === 'PCS' ? 1 : 0.001, class: 'w6', value: x.suggest, 'aria-label': 'Παραγγελία ' + x.code,
        oninput: sum, disabled: !can,
      });
      inputs.push([x, q]);
      return el('tr', { 'data-item': x.item_id, class: x.suggest > 0 ? null : 'muted' },
        el('td', {}, x.code), el('td', { class: 'wrap' }, x.name),
        num(x.sold, qty, 'num hide-phone'), num(x.per_day, qty, 'num hide-phone'), num(x.stock, qty), num(x.min_stock, qty, 'num hide-phone'),
        num(x.on_order, qty), num(x.need, qty, 'num hide-phone'), el('td', { class: 'num' }, q));
    });
    sum();
    return el('section', { class: 'panel', 'data-supplier': s.id },
      el('h2', {}, s.name),
      table([['Κωδικός'], ['Περιγραφή'], ['Πουλήθηκαν', 'num hide-phone'], ['Την ημέρα', 'num hide-phone'], ['Απόθεμα', 'num'],
        ['Ελάχιστο', 'num hide-phone'], ['Παραγγελμένα', 'num'], ['Χρειάζονται', 'num hide-phone'], ['Παραγγελία', 'num']], rows),
      el('div', { class: 'row' },
        el('span', {}, 'Αξία στο κόστος: ', total),
        can ? el('label', {}, 'Ημέρες παράδοσης', lead) : null,
        can ? el('button', {
          type: 'button',
          onclick: async () => {
            try {
              await api('order-suggest/lead', { supplier_id: s.id, lead_days: lead.value === '' ? null : Number(lead.value) });
              toast('Οι ημέρες παράδοσης άλλαξαν'); go();
            } catch (e) { fail(e); }
          },
        }, 'Αλλαγή') : null,
        can ? el('button', {
          type: 'button', class: 'primary',
          onclick: async () => {
            const lines = inputs.map(([x, i]) => ({ item_id: x.item_id, qty: Number(i.value) || 0 })).filter((l) => l.qty > 0);
            if (!lines.length) { toast('Καμία ποσότητα', true); return; }
            try {
              const d = await api('order-suggest', { supplier_id: s.id, lines });
              toast(`${d.lines} είδη στην παραγγελία`);
              location.hash = '#/doc/' + d.doc_id;
            } catch (e) { fail(e); }
          },
        }, s.draft_id ? 'Πρόσθεσε στην πρόχειρη παραγγελία' : 'Φτιάξε παραγγελία') : null,
        s.draft_id ? el('a', { href: '#/doc/' + s.draft_id }, 'η πρόχειρη παραγγελία ›') : null));
  };
  show(el('h1', {}, 'Πρόταση παραγγελίας'), head,
    el('form', { class: 'panel row', onsubmit: (ev) => { ev.preventDefault(); go(); } },
      el('label', {}, 'Ημέρες πωλήσεων', days), el('label', {}, 'Ημέρες κάλυψης', cover),
      el('label', { class: 'check' }, all, ' και όσα δεν χρειάζονται'),
      el('button', { class: 'primary', type: 'submit' }, 'Υπολογισμός')), out);
  await go();
}

// the shifts of the cashiers (βάρδιες): at each register with an open Z, its open shift (who, since when, what
// the drawer should have now) or «Έναρξη» with the cash counted; «Τέλος» with the cash counted again: the
// difference. And my last shifts
async function shiftsPage() {
  const out = el('div');
  const mine = el('div');
  const start = act('SHIFTS', 'START');
  const me = session && session.username;
  const go = async () => {
    try {
      const r = await api('shifts');
      out.replaceChildren(r.registers.length ? table([['Ταμείο'], ['Ζ', 'num'], ['Βάρδια'], ['Από'], ['Συρτάρι τώρα', 'num'], ['']],
        r.registers.map((g) => {
          const cash = el('input', { type: 'number', step: '0.01', min: 0, class: 'w8', 'aria-label': 'Μετρητά στο συρτάρι ' + g.register, placeholder: 'μετρητά' });
          const run = async (what) => {
            try {
              const s = await api(`shifts/${encodeURIComponent(g.register)}/${what}`, what === 'start'
                ? { start_cash: Number(cash.value) || 0 } : { end_cash: cash.value === '' ? null : Number(cash.value) });
              toast(what === 'start' ? 'Η βάρδια ξεκίνησε'
                : s.difference === null || s.difference === undefined ? 'Η βάρδια έκλεισε (χωρίς μέτρημα)'
                  : `Η βάρδια έκλεισε· διαφορά ${money(s.difference)}`, s.difference < 0);
              go();
            } catch (e) { fail(e); }
          };
          const own = g.username && me && g.username.toLowerCase() === me.toLowerCase();
          return el('tr', { 'data-register': g.register },
            el('td', {}, `${g.register} ${g.name}`), num(g.z_no, String),
            el('td', {}, g.username ? el('strong', {}, g.username) : el('span', { class: 'muted' }, 'καμία')),
            el('td', {}, g.started_at ? day(g.started_at) : ''),
            num(g.shift_id ? g.expected_cash : null),
            el('td', {}, el('div', { class: 'row' }, ...(g.shift_id
              ? (own || act('SHIFTS', 'END_ANY') ? [cash, el('button', { type: 'button', class: 'primary', onclick: () => run('end') }, 'Τέλος βάρδιας')] : [])
              : start ? [cash, el('button', { type: 'button', class: 'primary', onclick: () => run('start') }, 'Έναρξη βάρδιας')] : []))));
        }))
        : el('p', { class: 'muted' }, 'Κανένα ταμείο με ανοιχτό Ζ: η βάρδια ξεκινά μετά το άνοιγμα του Ζ.'));
      mine.replaceChildren(el('h2', {}, 'Οι βάρδιές μου'), r.mine.length ? table([['Ταμείο'], ['Από'], ['Έως'], ['Ώρες', 'num'],
        ['Αποδείξεις', 'num'], ['Πωλήσεις', 'num'], ['Συρτάρι', 'num'], ['Μετρήθηκαν', 'num'], ['Διαφορά', 'num']],
      r.mine.map((s) => el('tr', {}, el('td', {}, `${s.register} (Ζ ${s.z_no})`), el('td', {}, day(s.started_at)), el('td', {}, s.ended_at ? day(s.ended_at) : 'ανοιχτή'),
        num(s.hours, qty), num(s.docs, String), num(s.total), num(s.expected_cash), num(s.end_cash), num(s.difference))))
        : el('p', { class: 'muted' }, 'Καμία ακόμα.'));
    } catch (e) { fail(e); }
  };
  show(el('h1', {}, 'Βάρδιες'), el('p', { class: 'muted' },
    'Στην αρχή και στο τέλος της βάρδιας μέτρησε τα μετρητά του συρταριού. «Συρτάρι τώρα»: όσα πρέπει να έχει, δηλαδή την αρχή, συν τα μετρητά των πωλήσεων, μείον τις επιστροφές και τις αναλήψεις.'),
  el('section', { class: 'panel' }, out), el('section', { class: 'panel' }, mine));
  await go();
}

// the shifts of a period: each with its receipts, sales, cash, card and the difference of the drawer; the totals by cashier
async function shiftsReportPage(params) {
  const now = new Date();
  const from = el('input', { type: 'date', name: 'from', value: params.get('from') || isoDay(new Date(now.getFullYear(), now.getMonth(), 1)) });
  const to = el('input', { type: 'date', name: 'to', value: params.get('to') || isoToday() });
  const user = el('input', { name: 'user', value: params.get('user') || '', class: 'w11', placeholder: 'όλοι' });
  const out = el('div');
  const go = async () => {
    try {
      const r = await api(`reports/shifts?from=${from.value}&to=${to.value}&user=${encodeURIComponent(user.value.trim())}`);
      out.replaceChildren(
        el('section', { class: 'panel', id: 'by-cashier' }, el('h2', {}, 'Ανά ταμία'), r.cashiers.length ? table([['Ταμίας'], ['Βάρδιες', 'num'], ['Ώρες', 'num'],
          ['Αποδείξεις', 'num'], ['Πωλήσεις', 'num'], ['Μέση απόδειξη', 'num'], ['Ανά ώρα', 'num hide-phone'], ['Διαφορές', 'num'], ['Χωρίς μέτρημα', 'num hide-phone']],
        r.cashiers.map((x) => el('tr', {}, el('td', {}, x.username), num(x.shifts, String), num(x.hours, qty), num(x.docs, String), num(x.total),
          num(x.basket), num(x.per_hour, money, 'num hide-phone'), num(x.difference), num(x.not_counted, String, 'num hide-phone'))))
          : el('p', { class: 'muted' }, 'Καμία βάρδια στο διάστημα.')),
        el('section', { class: 'panel', id: 'shifts' }, el('h2', {}, 'Οι βάρδιες'), r.rows.length ? table([['Ταμίας'], ['Ταμείο'], ['Από'], ['Έως'], ['Ώρες', 'num hide-phone'],
          ['Αποδείξεις', 'num'], ['Πωλήσεις', 'num'], ['Μετρητά', 'num hide-phone'], ['Κάρτα', 'num hide-phone'], ['Συρτάρι', 'num'], ['Μετρήθηκαν', 'num'], ['Διαφορά', 'num']],
        r.rows.map((s) => el('tr', { class: s.status === 'O' ? 'open' : null }, el('td', {}, s.username), el('td', {}, `${s.register} (Ζ ${s.z_no})`),
          el('td', {}, day(s.started_at)), el('td', {}, s.ended_at ? day(s.ended_at) + (s.ended_by === 'Z' ? ' (Ζ)' : '') : 'ανοιχτή'),
          num(s.hours, qty, 'num hide-phone'), num(s.docs, String), num(s.total), num(s.cash, money, 'num hide-phone'), num(s.card, money, 'num hide-phone'),
          num(s.expected_cash), s.end_cash === null || s.end_cash === undefined ? el('td', { class: 'num muted' }, s.status === 'O' ? '' : 'δεν μετρήθηκε') : num(s.end_cash),
          num(s.difference))))
          : el('p', { class: 'muted' }, 'Καμία.')));
    } catch (e) { fail(e); }
  };
  show(el('h1', {}, 'Βάρδιες και ταμίες'), el('form', { class: 'panel row', onsubmit: (ev) => { ev.preventDefault(); go(); } },
    el('label', {}, 'Από', from), el('label', {}, 'Έως', to), el('label', {}, 'Ταμίας', user),
    el('button', { class: 'primary', type: 'submit' }, 'Εμφάνιση')), out);
  await go();
}

// -- the summary of a day (σύνοψη ημέρας), after the Z: the Z of the registers, the sales and their VAT,
// the items sold most, the scratch tickets, the orders, myDATA, the minimum stock, the backup. A day back
// and forth; printed on A4
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function dayShift(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDay(new Date(y, m - 1, d + n));
}
const MYDATA_STATE = { '-': 'Δεν στάλθηκαν', Q: 'Σε αναμονή', S: 'Διαβιβάστηκαν', E: 'Απέτυχαν', X: 'Ακυρώθηκαν' };
const BACKUP_STATE = { OK: 'Εντάξει', OLD: 'Παλιό', FAILED: 'Απέτυχε', NEVER: 'Δεν έγινε ποτέ' };
async function dayPage(params) {
  const date = params.get('date') || isoDay(new Date());
  const go = (d) => { location.hash = '#/day?date=' + d; };
  const pick = el('input', { type: 'date', name: 'date', value: date, onchange: () => pick.value && go(pick.value) });
  const out = el('div', { class: 'day-sheet' });
  const pair = (k, v, bad) => el('tr', { class: bad ? 'neg' : null }, el('th', {}, k), el('td', { class: 'num' }, v));
  const box = (title, ...kids) => el('section', { class: 'day-box' }, el('h2', {}, title), ...kids);
  show(el('h1', {}, 'Σύνοψη ημέρας ' + day(date)),
    el('div', { class: 'panel row no-print' },
      el('button', { type: 'button', onclick: () => go(dayShift(date, -1)) }, '‹ Προηγούμενη'),
      el('label', {}, 'Ημέρα', pick),
      el('button', { type: 'button', onclick: () => go(dayShift(date, 1)) }, 'Επόμενη ›'),
      el('button', { type: 'button', class: 'primary', onclick: () => window.print() }, 'Εκτύπωση')),
    out);
  let r;
  try { r = await api('day?date=' + date); } catch (e) { fail(e); return; }
  const zs = r.zs.length
    ? table([['Ταμείο'], ['Ζ', 'num'], ['Άνοιξε', 'hide-phone'], ['Έκλεισε'], ['Αποδείξεις', 'num'], ['Σύνολο', 'num'], ['Μετρητά', 'num'],
      ['Κάρτα', 'num'], ['Μπήκαν', 'num hide-phone'], ['Βγήκαν', 'num hide-phone'], ['Συρτάρι', 'num']],
    r.zs.map((z) => el('tr', {}, el('td', {}, z.register_name), el('td', { class: 'num' }, z.z_no),
      el('td', { class: 'hide-phone' }, day(z.opened_at)), el('td', {}, z.status === 'O' ? 'ανοιχτό' : day(z.closed_at)),
      el('td', { class: 'num' }, z.docs), num(z.total), num(z.cash), num(z.card),
      num(z.money_in, money, 'num hide-phone'), num(z.money_out, money, 'num hide-phone'), num(z.drawer))))
    : el('p', { class: 'muted' }, 'Κανένα Ζ αυτή την ημέρα.');
  const s = r.sales;
  const vat = r.vat.length
    ? table([['ΦΠΑ'], ['Καθαρή αξία', 'num'], ['ΦΠΑ', 'num'], ['Σύνολο', 'num']],
      r.vat.map((v) => el('tr', {}, el('td', {}, v.vat_rate + '%'), num(v.net), num(v.vat), num(v.net + v.vat))))
    : el('p', { class: 'muted' }, 'Καμία πώληση.');
  const top = r.top.length
    ? table([['#', 'num'], ['Κωδικός', 'hide-phone'], ['Είδος'], ['Ποσότητα', 'num'], ['Αξία', 'num']],
      r.top.map((x, i) => el('tr', {}, el('td', { class: 'num' }, i + 1), el('td', { class: 'hide-phone' }, x.code),
        el('td', { class: 'wrap' }, x.name), num(x.qty, qty), num(x.total))))
    : el('p', { class: 'muted' }, 'Κανένα είδος δεν πουλήθηκε.');
  const sc = r.scratch;
  const o = r.orders;
  const my = r.mydata;
  const b = r.backup;
  out.replaceChildren(
    box('Ζ ταμείων', zs),
    el('div', { class: 'day-grid' },
      box('Πωλήσεις', el('table', { class: 'pairs' }, el('tbody', {},
        pair('Αποδείξεις λιανικής', `${s.alp_docs} · ${money(s.alp_total)}`),
        pair('Τιμολόγια', money(s.tpy_total)),
        pair('Πιστωτικά', money(s.ppy_total)),
        pair('Σύνολο', money(s.total)),
        pair('Καθαρές πωλήσεις (χωρίς ΦΠΑ)', money(r.profit.revenue)),
        pair(`Κόστος τους (${r.profit.method === 'LAST' ? 'τελευταία τιμή αγοράς' : 'FIFO'})`, money(r.profit.cost)),
        pair('Μικτό κέρδος', money(r.profit.profit) + (r.profit.revenue ? ` (${nf2.format(r.profit.profit / r.profit.revenue * 100)}%)` : ''), r.profit.profit < 0)))),
      box('ΦΠΑ πωλήσεων', vat),
      box('Σκρατς', el('table', { class: 'pairs' }, el('tbody', {},
        pair('Δελτία που πουλήθηκαν', `${sc.tickets} · ${money(sc.value)}`),
        pair('Κέρδη που πληρώθηκαν', `${sc.prizes} · ${money(sc.prizes_total)}`),
        pair('Διαφορά', money(sc.value - sc.prizes_total))))),
      box('Παραγγελίες', el('table', { class: 'pairs' }, el('tbody', {},
        pair('Νέες την ημέρα', `${o.new_} (online ${o.online_new})`),
        pair('Ανοιχτές τώρα', o.open_now),
        pair('Online χωρίς επιβεβαίωση', o.to_confirm, o.to_confirm > 0)))),
      box('myDATA', el('table', { class: 'pairs' }, el('tbody', {},
        ...(my.day.length ? my.day.map((x) => pair('Τιμολόγια ημέρας: ' + (MYDATA_STATE[x.state] || x.state).toLowerCase(), x.n, x.state === 'E'))
          : [pair('Τιμολόγια ημέρας', 0)]),
        pair('Σε αναμονή (όλες οι ημέρες)', my.waiting),
        pair('Απέτυχαν (όλες οι ημέρες)', my.failed, my.failed > 0)))),
      box('Αποθήκη και backup', el('table', { class: 'pairs' }, el('tbody', {},
        pair('Είδη κάτω από το ελάχιστο', r.min_stock, r.min_stock > 0),
        pair('Έληξαν (μένουν στο απόθεμα)', r.expiry.expired, r.expiry.expired > 0),
        pair(`Λήγουν σε ${r.expiry.days} ημέρες`, r.expiry.soon, r.expiry.soon > 0),
        pair('Backup', (BACKUP_STATE[b.state] || b.state) + (b.ok_at ? ' · ' + day(b.ok_at) : ''), b.state !== 'OK'))),
      r.min_stock > 0 ? el('p', { class: 'no-print' }, el('a', { href: '#/reports/min-stock' }, 'Τα είδη κάτω από το ελάχιστο ›')) : null,
      r.expiry.expired + r.expiry.soon > 0 ? el('p', { class: 'no-print' }, el('a', { href: '#/expiry' }, 'Οι λήξεις ›')) : null)),
    box('Τα 10 είδη με τις περισσότερες πωλήσεις', top),
    // the sales of the day by store and by cashier
    (r.by_warehouse || []).length > 1 ? box('Ανά κατάστημα', table([['Κατάστημα'], ['Παραστατικά', 'num'], ['Σύνολο', 'num']],
      r.by_warehouse.map((x) => el('tr', {}, el('td', {}, `${x.code} ${x.name}`), el('td', { class: 'num' }, x.docs), num(x.total))))) : null,
    (r.by_user || []).length ? box('Ανά ταμία', table([['Ταμίας'], ['Παραστατικά', 'num'], ['Σύνολο', 'num']],
      r.by_user.map((x) => el('tr', {}, el('td', {}, x.name || x.username), el('td', { class: 'num' }, x.docs), num(x.total))))) : null);
}

// -- the charts of the sales: by day (bars) with the same day a year before (a line), by hour (bars); the
// totals of the period as figures, against a year before. SVG drawn here, a tooltip on each day or hour,
// the numbers as a table too. One axis each; the colors by role (app.css: --series-1 this year, --series-2
// the year before)
const SVGNS = 'http://www.w3.org/2000/svg';
function sv(tag, attrs, ...kids) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined) e.setAttribute(k, v);
  for (const k of kids.flat()) if (k !== null && k !== undefined) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
function niceStep(v) {                 // a step of the axis: 1, 2, 2.5 or 5 x 10^n, just above v
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v);
}
const nf0 = new Intl.NumberFormat('el-GR', { maximumFractionDigits: 0 });
function barPath(x, w, y, y0, r) {     // a bar from the baseline y0 to y: its data end rounded, square at y0
  const h = Math.abs(y0 - y);
  const rr = Math.min(r, w / 2, h);
  if (h < 0.5) return '';
  if (y <= y0) return `M${x},${y0}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y0}Z`;
  return `M${x},${y0}V${y - rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y - rr}V${y0}Z`;
}
// a chart of bars (and a line) over bands: rows, bar(r) the bar, line(r) the line or null, label(r, i,
// band) the text under a band (or ''; band its width in px), tip(r) the lines of its tooltip
function barChart(wrap, { rows, bar, line, label, tip, aria }) {
  const W = Math.max(320, wrap.clientWidth || 720);
  const H = 240;
  const m = { l: 56, r: 12, t: 12, b: 28 };
  const vals = rows.flatMap((r) => [bar(r), line ? line(r) : 0]);
  const step = niceStep((Math.max(...vals, 0) - Math.min(...vals, 0)) / 4);
  const top = Math.max(step, Math.ceil(Math.max(...vals, 0) / step) * step);
  const bottom = Math.floor(Math.min(...vals, 0) / step) * step;
  const y = (v) => m.t + (H - m.t - m.b) * (top - v) / (top - bottom);
  const band = (W - m.l - m.r) / rows.length;
  const bw = Math.max(2, Math.min(24, band * 0.7));
  const x = (i) => m.l + band * i + band / 2;
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': aria, class: 'chart' });
  for (let v = bottom; v <= top + step / 2; v += step) {   // the grid at round steps, recessive; euros
    svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: Math.abs(v) < step / 2 ? 'ch-base' : 'ch-grid' }),
      sv('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'ch-axis' }, nf0.format(v) + ' €'));
  }
  rows.forEach((r, i) => {
    const t = label(r, i, band);
    if (t) svg.append(sv('text', { x: x(i), y: H - 8, 'text-anchor': 'middle', class: 'ch-axis' }, t));
    const d = barPath(x(i) - bw / 2, bw, y(bar(r)), y(0), 4);
    if (d) svg.append(sv('path', { d, class: 'ch-bar' }));
  });
  if (line) {
    svg.append(sv('polyline', { points: rows.map((r, i) => `${x(i)},${y(line(r))}`).join(' '), class: 'ch-line' }));
  }
  // the hover: the whole band is the target; a tooltip with its numbers, a marker on the line
  const tipBox = el('div', { class: 'ch-tip', hidden: true });
  const mark = line ? sv('circle', { r: 4, class: 'ch-dot', visibility: 'hidden' }) : null;
  const hl = sv('rect', { y: m.t, height: H - m.t - m.b, width: band, class: 'ch-hl', visibility: 'hidden' });
  svg.insertBefore(hl, svg.firstChild);
  if (mark) svg.append(mark);
  rows.forEach((r, i) => {
    const hit = sv('rect', { x: m.l + band * i, y: m.t, width: band, height: H - m.t - m.b, class: 'ch-hit' });
    const on = () => {
      hl.setAttribute('x', m.l + band * i);
      hl.setAttribute('visibility', 'visible');
      if (mark) { mark.setAttribute('cx', x(i)); mark.setAttribute('cy', y(line(r))); mark.setAttribute('visibility', 'visible'); }
      tipBox.replaceChildren(...tip(r).map((t, k) => el('div', { class: k ? null : 'ch-tip-head' }, t)));
      tipBox.hidden = false;
      const left = Math.min(Math.max(x(i) + 12, 0), W - tipBox.offsetWidth - 4);
      tipBox.style.left = (x(i) + 12 + tipBox.offsetWidth > W ? x(i) - 12 - tipBox.offsetWidth : left) + 'px';
      tipBox.style.top = m.t + 'px';
    };
    const off = () => { tipBox.hidden = true; hl.setAttribute('visibility', 'hidden'); if (mark) mark.setAttribute('visibility', 'hidden'); };
    hit.addEventListener('mouseenter', on);
    hit.addEventListener('mouseleave', off);
    hit.addEventListener('click', on);                   // a phone: a tap
    svg.append(hit);
  });
  wrap.replaceChildren(svg, tipBox);
}
async function chartPage(params) {
  const to = el('input', { type: 'date', name: 'to', value: params.get('to') || isoDay(new Date()) });
  const days = el('select', { name: 'days' }, [[7, '7 ημέρες'], [30, '30 ημέρες'], [91, '3 μήνες'], [364, 'Ένας χρόνος']]
    .map(([v, t]) => el('option', { value: v, selected: String(v) === (params.get('days') || '30') }, t)));
  const go = () => { location.hash = `#/chart?days=${days.value}&to=${to.value}`; };
  const figs = el('div', { class: 'figs' });
  const byDay = el('div', { class: 'ch-wrap' });
  const byHour = el('div', { class: 'ch-wrap' });
  const tableBox = el('details', { class: 'no-print' }, el('summary', {}, 'Τα νούμερα σε πίνακα'));
  show(el('h1', {}, 'Γράφημα πωλήσεων'),
    el('form', { class: 'panel row no-print', onsubmit: (ev) => { ev.preventDefault(); go(); } },
      el('label', {}, 'Διάστημα', days), el('label', {}, 'Έως', to), el('button', { class: 'primary', type: 'submit' }, 'Εμφάνιση')),
    figs,
    el('section', { class: 'panel' }, el('h2', {}, 'Πωλήσεις ανά ημέρα'),
      el('div', { class: 'legend' }, el('span', { class: 'sw sw-1' }), 'Φέτος', el('span', { class: 'sw sw-2' }), 'Πέρσι, την ίδια μέρα της εβδομάδας'),
      byDay),
    el('section', { class: 'panel' }, el('h2', {}, 'Αποδείξεις λιανικής ανά ώρα'), byHour),
    tableBox);
  let r;
  try { r = await api(`chart?days=${days.value}&to=${to.value}`); } catch (e) { fail(e); return; }
  const s = r.sums;
  const pct = s.last_year > 0 ? (s.total - s.last_year) / s.last_year * 100 : null;
  const fig = (label, value, note, cls) => el('div', { class: 'fig' }, el('div', { class: 'fig-label' }, label),
    el('div', { class: 'fig-value' }, value), note ? el('div', { class: 'fig-note ' + (cls || '') }, note) : null);
  figs.replaceChildren(
    fig(`Πωλήσεις ${day(r.from)} – ${day(r.to)}`, money(s.total) + ' €',
      pct === null ? 'πέρσι: καμία πώληση' : `${pct >= 0 ? '▲ +' : '▼ '}${nf2.format(pct)}% από πέρσι (${money(s.last_year)} €)`, pct === null ? '' : pct >= 0 ? 'up' : 'down'),
    fig('Αποδείξεις λιανικής', String(s.receipts), money(s.receipts_total) + ' €'),
    fig('Μέσο ποσό απόδειξης', s.avg_receipt === null ? '–' : money(s.avg_receipt) + ' €'));
  const many = r.days.length;
  const every = many <= 10 ? 1 : many <= 31 ? 3 : many <= 92 ? 7 : 30;
  const dm = (iso) => day(iso).slice(0, 5);
  const lastYear = (iso) => dayShift(iso, -364);
  const draw = () => {
    if (!document.body.contains(byDay)) { window.removeEventListener('resize', draw); return; }
    barChart(byDay, {
      rows: r.days,
      bar: (x) => x.total,
      line: (x) => x.last_year,
      label: (x, i, band) => ((many - 1 - i) % Math.max(every, Math.ceil(44 / band)) === 0 ? dm(x.day) : ''),   // (44px a date)
      tip: (x) => [day(x.day), `Φέτος: ${money(x.total)} €`, `Πέρσι (${day(lastYear(x.day))}): ${money(x.last_year)} €`, `Αποδείξεις: ${x.receipts}`],
      aria: 'Πωλήσεις ανά ημέρα, φέτος και πέρσι',
    });
    const used = r.hours.filter((h) => h.receipts > 0).map((h) => h.hour);
    const hours = used.length ? r.hours.filter((h) => h.hour >= Math.min(...used) && h.hour <= Math.max(...used)) : r.hours.slice(8, 22);
    barChart(byHour, {
      rows: hours,
      bar: (h) => h.total,
      line: null,
      label: (h, i, band) => (i % Math.ceil(22 / band) === 0 ? String(h.hour).padStart(2, '0') : ''),
      tip: (h) => [`${String(h.hour).padStart(2, '0')}:00 – ${String(h.hour).padStart(2, '0')}:59`, `Ποσό: ${money(h.total)} €`, `Αποδείξεις: ${h.receipts}`],
      aria: 'Αποδείξεις λιανικής ανά ώρα',
    });
  };
  draw();
  window.addEventListener('resize', draw);
  tableBox.append(table([['Ημέρα'], ['Φέτος', 'num'], ['Πέρσι', 'num'], ['Αποδείξεις', 'num']],
    r.days.slice().reverse().map((x) => el('tr', {}, el('td', {}, day(x.day)), num(x.total), num(x.last_year), el('td', { class: 'num' }, x.receipts)))));
}

// -- the page of the owner: today, now (GET /api/dash again every 30 seconds while it is open) -------
const CHANNEL = { POS: 'Ταμεία', SCO: 'Αυτόματα ταμεία', OFFICE: 'Τιμολόγια και δελτία' };
async function dashPage() {
  const figs = el('div', { class: 'figs' });
  const hours = el('div', { class: 'ch-wrap' });
  const side = el('div', { class: 'dash-side' });
  const when = el('p', { class: 'muted' });
  show(el('h1', {}, 'Σήμερα, τώρα'), when, figs,
    el('div', { class: 'dash-grid' },
      el('section', { class: 'panel' }, el('h2', {}, 'Πωλήσεις ανά ώρα'),
        el('div', { class: 'legend' }, el('span', { class: 'sw sw-1' }), 'Σήμερα', el('span', { class: 'sw sw-2' }), 'Πριν από μία εβδομάδα'),
        hours),
      side));
  const fig = (label, value, note, cls, href) => el(href ? 'a' : 'div', { class: 'fig' + (href ? ' fig-link' : ''), href: href || null },
    el('div', { class: 'fig-label' }, label), el('div', { class: 'fig-value' }, value), note ? el('div', { class: 'fig-note ' + (cls || '') }, note) : null);
  const vs = (now, then) => (then > 0 ? (now - then) / then * 100 : null);
  const delta = (p, then) => (p === null ? ['την ίδια ώρα πριν από μία εβδομάδα: τίποτα', '']
    : [`${p >= 0 ? '▲ +' : '▼ '}${nf2.format(p)}% από πριν από μία εβδομάδα (${then})`, p >= 0 ? 'up' : 'down']);
  let r = null;
  const draw = () => {
    if (!r || !document.body.contains(hours)) return;
    const used = r.hours.filter((h) => h.today || h.week).map((h) => h.hour);
    const hs = used.length ? r.hours.filter((h) => h.hour >= Math.min(...used) && h.hour <= Math.max(...used)) : r.hours.slice(8, 22);
    barChart(hours, {
      rows: hs,
      bar: (h) => h.today,
      line: (h) => h.week,
      label: (h, i, band) => (i % Math.ceil(22 / band) === 0 ? String(h.hour).padStart(2, '0') : ''),
      tip: (h) => [`${String(h.hour).padStart(2, '0')}:00 – ${String(h.hour).padStart(2, '0')}:59`, `Σήμερα: ${money(h.today)} €`, `Πριν από μία εβδομάδα: ${money(h.week)} €`],
      aria: 'Πωλήσεις ανά ώρα, σήμερα και πριν από μία εβδομάδα',
    });
  };
  const load = async () => {
    if (!document.body.contains(figs)) { clearInterval(timer); window.removeEventListener('resize', draw); return; }
    try { r = await api('dash'); } catch (e) { fail(e); return; }
    const t = r.today;
    const k = r.kiosks;
    const a = r.attention;
    when.textContent = 'Ενημέρωση ' + r.now.slice(11, 16) + ' · ξανά κάθε 30″';
    const [n1, c1] = delta(vs(t.total, t.week), money(t.week) + ' €');
    const [n2, c2] = delta(vs(t.receipts, t.week_receipts), String(t.week_receipts));
    figs.replaceChildren(
      fig('Πωλήσεις ως τώρα', money(t.total) + ' €', n1, c1),
      fig('Αποδείξεις', String(t.receipts), n2, c2),
      fig('Μέση απόδειξη', t.avg_receipt === null ? '–' : money(t.avg_receipt) + ' €'),
      fig('Όλη η μέρα πριν από μία εβδομάδα', money(t.week_day) + ' €'),
      k.kiosks ? fig('Αυτόματα ταμεία', `${k.busy} από ${k.kiosks} με πελάτη`,
        k.alerts ? `⚠ ${k.alerts} περιμένει υπάλληλο (${k.longest}″)` : 'καμία ειδοποίηση', k.alerts ? 'down' : '', may('SCO_MONITOR') ? '#/sco' : null) : null,
      fig('Παραγγελίες', `${r.orders.open_now} ανοιχτές`, `${r.orders.online_new} νέες σήμερα από τις σελίδες`
        + (r.orders.to_confirm ? ` · ${r.orders.to_confirm} θέλουν επιβεβαίωση` : ''), r.orders.to_confirm ? 'down' : '', may('ORDERS') ? '#/orders' : null));
    const total = r.channels.reduce((x, c) => x + c.total, 0);
    const warn = [];
    const add = (cond, text, href) => { if (cond) warn.push(el('li', {}, href ? el('a', { href }, text) : text)); };
    add(a.min_stock > 0, `${a.min_stock} είδη κάτω από το ελάχιστο απόθεμα`, '#/reports/min-stock');
    add(a.expired > 0, `${a.expired} παραλαβές έχουν λήξει`, '#/expiry');
    add(a.expiring > 0, `${a.expiring} παραλαβές λήγουν σύντομα`, '#/expiry');
    add(a.mydata_failed > 0, `${a.mydata_failed} παραστατικά απέτυχαν στο myDATA`, '#/docs');
    add(a.mydata_waiting > 0, `${a.mydata_waiting} παραστατικά περιμένουν το myDATA`, '#/docs');
    a.old_z.forEach((z) => add(true, `Το Ζ ${z.z_no} του ${z.code} είναι ανοιχτό από ${day(z.opened_at)}`, '#/pos'));
    add(a.backup.state !== 'OK', 'Backup: ' + (BACKUP_STATE[a.backup.state] || a.backup.state), '#/day');
    (a.down || []).forEach((x) => add(true, `Εκτός λειτουργίας: ${x.name} (από ${day(x.since)})`, may('MONITOR') ? '#/monitor' : null));
    side.replaceChildren(
      el('section', { class: 'panel' }, el('h2', {}, 'Από πού'),
        r.channels.length ? table([['Κανάλι'], ['Παραστατικά', 'num'], ['Σύνολο', 'num'], ['%', 'num']],
          r.channels.map((c) => el('tr', {}, el('td', {}, CHANNEL[c.channel] || c.channel), el('td', { class: 'num' }, c.docs), num(c.total),
            el('td', { class: 'num' }, total ? Math.round((100 * c.total) / total) + '%' : ''))))
          : el('p', { class: 'muted' }, 'Καμία πώληση ακόμα.')),
      el('section', { class: 'panel' }, el('h2', {}, 'Τα 5 είδη της ημέρας'),
        r.top.length ? table([['Είδος'], ['Ποσότητα', 'num'], ['Σύνολο', 'num']],
          r.top.map((x) => el('tr', {}, el('td', { class: 'wrap' }, el('a', { href: '#/item/' + encodeURIComponent(x.code) }, x.name)),
            num(x.qty, qty), num(x.total))))
          : el('p', { class: 'muted' }, 'Τίποτα ακόμα.')),
      el('section', { class: 'panel' }, el('h2', {}, 'Θέλει προσοχή'),
        warn.length ? el('ul', { class: 'dash-warn' }, warn) : el('p', { class: 'muted' }, '✓ Τίποτα.')));
    draw();
  };
  const timer = setInterval(load, 30000);
  window.addEventListener('resize', draw);
  await load();
}

// a line of a sale whose item has expired goods left in its warehouse (FIFO would take them first): to be
// taken out (the page Λήξεις); with EXPIRED_SALE BLOCK the line is refused instead
function expiredNote(x) {
  return x.expired > 0 ? el('div', { class: 'expired-note' }, `⚠ ${qty(x.expired)} ληγμένα στην αποθήκη: απόσυρση στις `,
    el('a', { href: '#/expiry' }, 'Λήξεις')) : null;
}
// -- the expiry of the goods: the receipts with a date, what is left of each (FIFO: the oldest goes
// first), expired and expiring in N days; one taken out of the stock (a move by hand, its reason the date)
// the reasons of a consumption (Δελτίο ανάλωσης, DAN)
const REASONS = { USE: 'Ανάλωση (χρήση του καταστήματος)', DAMAGE: 'Φθορά', SAMPLE: 'Δείγμα', EXPIRED: 'Λήξη' };
async function expiryPage(params) {
  const sel = el('select', { name: 'days' });
  const out = el('div');
  // more than one warehouse: the goods of each (a transfer takes their expiry with it); the store of the user first
  let whs = [];
  try { whs = (await api('warehouses')).rows.filter((w) => w.active === 'Y'); } catch (e) { whs = []; }
  const mine = whs.find((w) => w.id === session.warehouse_id);
  const wh = el('select', { name: 'warehouse' }, ...options(whs, 'code', (w) => `${w.code} ${w.name}`,
    params.get('warehouse') || (mine ? mine.code : ''), 'Όλες οι αποθήκες'));
  const draw = (r) => {
    const opts = [...new Set([r.days, 7, 14, 30, 60])].sort((a, b) => a - b);
    sel.replaceChildren(...opts.map((v) => el('option', { value: v, selected: v === r.days }, `${v} ημέρες`)));
    const when = (x) => (x.days_left < 0 ? `έληξε πριν ${-x.days_left} ${-x.days_left === 1 ? 'ημέρα' : 'ημέρες'}`
      : x.days_left === 0 ? 'λήγει σήμερα' : `σε ${x.days_left} ${x.days_left === 1 ? 'ημέρα' : 'ημέρες'}`);
    const many = whs.length > 1;
    out.replaceChildren(r.rows.length ? table([['Λήξη'], ['Πότε'], ['Κωδικός', 'hide-phone'], ['Είδος'], ['Παρτίδα', 'hide-phone'], ...(many ? [['Αποθήκη']] : []), ['Μένουν', 'num'], ['Παραλαβή', 'hide-phone'], ['Προμηθευτής', 'hide-phone'], ['']],
      r.rows.map((x) => el('tr', { class: x.days_left < 0 ? 'expired' : null },
        el('td', {}, day(x.expires)), el('td', { class: x.days_left < 0 ? 'neg' : null }, (x.days_left < 0 ? '⚠ ' : '') + when(x)),
        el('td', { class: 'hide-phone' }, x.code), el('td', { class: 'wrap' }, x.name),
        el('td', { class: 'hide-phone' }, x.lot ? el('a', { href: '#/expiry?lot=' + encodeURIComponent(x.lot), onclick: (e) => { e.preventDefault(); recall(x.lot); } }, x.lot) : ''),
        many ? el('td', {}, x.warehouse) : null,
        num(x.left_, qty), el('td', { class: 'hide-phone' }, x.doc_id ? el('a', { href: '#/doc/' + x.doc_id }, `${x.doc_type} ${x.doc_no} · ${day(x.doc_date)}`) : ''),
        el('td', { class: 'hide-phone wrap' }, x.supplier || ''),
        el('td', { class: 'num' }, el('button', {
          type: 'button',
          class: x.days_left < 0 ? 'danger' : null,
          onclick: async () => {
            const n = prompt(`Απόσυρση από το απόθεμα${many ? ' της ' + x.warehouse : ''}: ${x.code} ${x.name}, λήξη ${day(x.expires)}. Πόσα;`, String(x.left_));
            if (n === null || !n.trim()) return;
            try {
              const w = await api('expiry/withdraw', { fifo_id: x.fifo_id, qty: Number(n.replace(',', '.')) });
              await load();                          // (the list of the warehouse chosen, then the message)
              toast(`Αποσύρθηκαν ${qty(w.withdrawn)} ${x.code}`);
            } catch (e) { fail(e); }
          },
        }, 'Απόσυρση')))))
      : el('p', { class: 'muted' }, `Τίποτα δεν λήγει τις επόμενες ${r.days} ημέρες, και τίποτα δεν έχει λήξει.`));
  };
  const load = async () => {
    const q = new URLSearchParams();
    if (sel.value || params.get('days')) q.set('days', sel.value || params.get('days'));
    if (whs.length > 1 && wh.value) q.set('warehouse', wh.value);
    try { draw(await api('expiry?' + q)); } catch (e) { fail(e); }
  };
  sel.addEventListener('change', load);
  wh.addEventListener('change', load);
  // a lot (παρτίδα): where it is, where it went; what is left of it taken out (a recall)
  const lotQ = el('input', { name: 'lot', type: 'search', maxlength: 40, autocomplete: 'off', placeholder: 'αριθμός παρτίδας', value: params.get('lot') || '', list: 'lot-list' });
  const lotList = el('datalist', { id: 'lot-list' });
  const lotOut = el('div', { id: 'lot-result' });
  let lotAsked = 0;
  lotQ.addEventListener('input', async () => {
    const v = lotQ.value.trim();
    if (v.length < 2) return;
    try {
      const r = await api('lots?q=' + encodeURIComponent(v));
      lotList.replaceChildren(...r.lots.map((x) => el('option', { value: x.lot }, `${x.code} ${x.name} · μένουν ${qty(x.left_)}`)));
    } catch (e) { /* only a help */ }
  });
  const recall = async (v) => {
    v = (v === undefined ? lotQ.value : v).trim();
    lotQ.value = v;
    if (!v) { lotOut.replaceChildren(); return; }
    const mine = ++lotAsked;
    try { history.replaceState(null, '', '#/expiry?lot=' + encodeURIComponent(v)); } catch (e) { /* a sandboxed frame */ }
    let r;
    try { r = await api('lots?lot=' + encodeURIComponent(v)); } catch (e) { if (mine === lotAsked) fail(e); return; }
    if (mine !== lotAsked) return;
    const left = r.rows.reduce((a, x) => a + x.left_, 0);
    const docLink = (x) => (x.doc_id ? el('a', { href: '#/doc/' + x.doc_id }, `${x.doc_type} ${x.doc_no || '(πρόχειρο)'} · ${day(x.doc_date)}`) : '');
    lotOut.replaceChildren(
      el('p', { id: 'lot-found' }, r.rows.length ? `Παρτίδα ${r.lot}: μένουν ${qty(left)}, ${r.out.length} παραστατικά την πήραν.` : `Δεν βρέθηκε η παρτίδα ${r.lot}.`),
      r.rows.length ? el('h3', {}, 'Πού είναι') : null,
      r.rows.length ? table([['Κωδικός'], ['Είδος'], ['Αποθήκη'], ['Λήξη'], ['Ήρθαν', 'num'], ['Μένουν', 'num'], ['Παραλαβή', 'hide-phone'], ['Προμηθευτής', 'hide-phone'], ['']],
        r.rows.map((x) => el('tr', { class: x.left_ > 0 ? null : 'muted', 'data-fifo': x.fifo_id }, el('td', {}, x.code), el('td', { class: 'wrap' }, x.name),
          el('td', {}, x.warehouse), el('td', {}, x.expires ? day(x.expires) : ''), num(x.qty, qty), num(x.left_, qty),
          el('td', { class: 'hide-phone' }, docLink(x)), el('td', { class: 'hide-phone wrap' }, x.supplier || ''),
          el('td', { class: 'num' }, x.left_ > 0 && act('EXPIRY', 'WITHDRAW') ? el('button', {
            type: 'button', class: 'danger',
            onclick: async () => {
              const n = prompt(`Ανάκληση: ${x.code} ${x.name}, παρτίδα ${r.lot}, αποθήκη ${x.warehouse}. Πόσα βγαίνουν από το απόθεμα;`, String(x.left_));
              if (n === null || !n.trim()) return;
              try {
                const w = await api('expiry/withdraw', { fifo_id: x.fifo_id, qty: Number(n.replace(',', '.')) });
                toast(`Αποσύρθηκαν ${qty(w.withdrawn)} ${x.code}`);
                await recall(r.lot);
                load();
              } catch (e) { fail(e); }
            },
          }, 'Απόσυρση') : null)))) : null,
      r.out.length ? el('h3', {}, 'Πού πήγε') : null,
      r.out.length ? table([['Παραστατικό'], ['Πελάτης'], ['Από αποθήκη'], ['Κωδικός'], ['Ποσότητα', 'num']],
        r.out.map((x) => el('tr', {}, el('td', {}, docLink(x)), el('td', { class: 'wrap' }, x.customer || ''), el('td', {}, x.warehouse),
          el('td', {}, x.code), num(x.qty, qty)))) : null);
  };
  const lotPanel = el('section', { class: 'panel', id: 'lot-recall' }, el('h2', {}, 'Παρτίδα: πού είναι, πού πήγε'),
    el('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); recall(); } },
      el('label', { class: 'grow' }, 'Παρτίδα', lotQ), lotList, el('button', { class: 'primary', type: 'submit' }, 'Αναζήτηση')), lotOut);
  show(el('h1', {}, 'Λήξεις'), el('p', { class: 'muted' },
    'Η ημερομηνία λήξης μπαίνει σε κάθε γραμμή της παραλαβής (δελτίο παραλαβής ή τιμολόγιο - δελτίο παραλαβής) και πηγαίνει με τα είδη όταν μεταφέρονται σε άλλη αποθήκη. Το «Μένουν» είναι ό,τι μένει από την παραλαβή στην αποθήκη: τα παλιότερα φεύγουν πρώτα.'),
  el('div', { class: 'panel row' }, el('label', {}, 'Λήγουν μέσα σε', sel), whs.length > 1 ? el('label', {}, 'Αποθήκη', wh) : null), out, lotPanel);
  await load();
  if (params.get('lot')) await recall(params.get('lot'));
}

// -- the documents into the general ledger of the bank (Λογιστικοποίηση): what is to go (invoices, credit notes,
// the Z of the receipts, receipts and payments), an entry as it would go, sent; the rules of the accounts
async function glPage() {
  const KIND = { D: 'Παραστατικό', Z: 'Ζ λιανικής', P: 'Είσπραξη/πληρωμή' };
  const out = el('div', { id: 'gl-todo' });
  const one = el('div', { id: 'gl-entry' });
  const done = el('div', { id: 'gl-result' });
  const sentOut = el('div', { id: 'gl-sent' });
  const rulesOut = el('div', { id: 'gl-rules' });
  const head = el('div', { class: 'panel' });
  const view = async (x) => {
    let e;
    try { e = await api(`gl/${x.kind}/${x.ref_id}`); } catch (err) { fail(err); return; }
    one.replaceChildren(el('section', { class: 'panel' }, el('h2', {}, `${e.source} · ${day(e.entry_date)} · ${e.journal || '—'}`),
      el('p', {}, e.descr),
      table([['Γραμμή', 'num'], ['Λογαριασμός'], ['Χρέωση', 'num'], ['Πίστωση', 'num'], ['ΦΠΑ'], ['Ποσό ΦΠΑ', 'num']],
        e.lines.map((l) => el('tr', {}, num(l.line_no, String), el('td', { class: l.account ? null : 'neg' }, l.account || 'λείπει κανόνας'),
          num(l.debit), num(l.credit), el('td', {}, l.vat_code || ''), num(l.vat_amount)))),
      el('p', { class: e.balanced ? 'muted' : 'neg' }, `Χρέωση ${money(e.debit)} · Πίστωση ${money(e.credit)} (μαζί με το ΦΠΑ)`
        + (e.balanced ? '' : ' · δεν ισοσκελίζει') + (e.missing.length ? ' · λείπει: ' + e.missing.join(', ') : ''))));
    one.scrollIntoView({ block: 'nearest' });
  };
  const send = async (items) => {
    let r;
    try { r = await api('gl/send', items ? { items } : {}); } catch (err) { fail(err); return; }
    done.replaceChildren(el('section', { class: 'panel' }, el('h2', {}, `Στάλθηκαν ${r.sent}` + (r.failed ? `, απέτυχαν ${r.failed}` : '')),
      r.items.length ? table([['Πηγή'], ['Ενέργεια'], ['Άρθρο', 'num'], ['Αποτέλεσμα']],
        r.items.map((x) => el('tr', { class: x.ok ? null : 'expired' }, el('td', {}, x.source || `${x.kind} ${x.ref_id}`),
          el('td', {}, x.action === 'REVERSE' ? 'Αντιλογισμός' : x.action ? 'Αποστολή' : ''), num(x.entry_id, (v) => (v ? String(v) : '')),
          el('td', { class: x.ok ? null : 'neg wrap' }, x.ok ? (x.existing ? 'υπήρχε ήδη' : 'εντάξει') : x.error))))
        : el('p', { class: 'muted' }, 'Τίποτα να σταλεί.')));
    toast(`Λογιστική: ${r.sent} εντάξει` + (r.failed ? `, ${r.failed} με λάθος` : ''), r.failed > 0);
    await load();
  };
  const draw = (r) => {
    head.replaceChildren(
      el('p', {}, r.configured ? `Λογιστική: ${r.url} · εταιρεία ${r.company}`
        : el('span', { class: 'neg' }, 'Η λογιστική δεν έχει ρυθμιστεί: το αρχείο gl.properties του server (url, user, password, company).')),
      el('p', { class: 'muted' }, r.from ? `Στέλνονται όσα είναι από ${day(r.from)} και μετά (ρύθμιση GL_FROM).` : 'Στέλνονται όλα τα καταχωρημένα (χωρίς ρύθμιση GL_FROM).'),
      act('GL', 'SEND') && r.configured && r.todo.length ? el('button', { class: 'primary', type: 'button', onclick: () => send(null) }, `Αποστολή όλων (${r.todo_count})`) : null);
    out.replaceChildren(r.todo.length ? table([['Ημερομηνία'], ['Είδος', 'hide-phone'], ['Πηγή'], ['Περιγραφή'], ['Ποσό', 'num'], ['Ενέργεια'], ['']],
      r.todo.map((x) => el('tr', { class: x.action === 'REVERSE' ? 'expired' : null },
        el('td', {}, day(x.entry_date)), el('td', { class: 'hide-phone' }, KIND[x.kind]),
        el('td', {}, x.kind === 'D' ? el('a', { href: '#/doc/' + x.ref_id }, x.source) : x.source),
        el('td', { class: 'wrap' }, x.descr), num(x.amount),
        el('td', {}, x.action === 'REVERSE' ? 'Αντιλογισμός (ακυρώθηκε)' : 'Αποστολή'),
        el('td', { class: 'num' }, el('button', { type: 'button', onclick: () => view(x) }, 'Άρθρο'),
          act('GL', 'SEND') && r.configured ? el('button', { type: 'button', onclick: () => send([{ kind: x.kind, ref_id: x.ref_id }]) }, 'Αποστολή') : null))))
      : el('p', { class: 'muted' }, 'Όλα έχουν σταλεί στη λογιστική.'));
    sentOut.replaceChildren(r.sent.length ? table([['Πηγή'], ['Άρθρο', 'num'], ['Στάλθηκε'], ['Από', 'hide-phone'], ['Αντιλογισμός', 'num']],
      r.sent.map((x) => el('tr', {}, el('td', {}, x.source), num(x.entry_id, (v) => (v ? String(v) : '')), el('td', {}, day(x.sent_at.replace(' ', 'T'))),
        el('td', { class: 'hide-phone' }, x.sent_by || ''), num(x.reversed_id, (v) => (v ? String(v) : '')))))
      : el('p', { class: 'muted' }, 'Τίποτα ακόμη.'));
  };
  const RULE = { JOURNAL: 'Ημερολόγιο', NET: 'Καθαρή αξία', VAT: 'Κωδικός ΦΠΑ', PARTNER: 'Πελάτες, προμηθευτές', PAY: 'Χρήματα' };
  const rules = async () => {
    let rows;
    try { rows = await api('gl/map'); } catch (err) { fail(err); return; }
    const edit = act('GL', 'RULES');
    rulesOut.replaceChildren(table([['Κανόνας'], ['Κωδικός'], ['Τιμή'], ['Περιγραφή']],
      rows.map((x) => el('tr', {}, el('td', {}, RULE[x.rule] || x.rule), el('td', {}, x.code),
        el('td', {}, edit ? el('input', {
          value: x.value, maxlength: 30, class: 'w8', 'aria-label': `${x.rule} ${x.code}`,
          onchange: async (e) => {
            try { await api('gl/map', { rule: x.rule, code: x.code, value: e.target.value }); toast(`${x.rule} ${x.code}: ${e.target.value || 'αφαιρέθηκε'}`); await rules(); } catch (err) { fail(err); }
          },
        }) : x.value),
        el('td', { class: 'wrap' }, x.descr || '')))));
  };
  const load = async () => {
    try { draw(await api('gl')); } catch (e) { fail(e); }
  };
  show(el('h1', {}, 'Λογιστικοποίηση'), el('p', { class: 'muted' },
    'Τα τιμολόγια και τα πιστωτικά, τα Ζ των αποδείξεων λιανικής, οι εισπράξεις και οι πληρωμές γίνονται άρθρα στη γενική λογιστική, μία φορά το καθένα. Ό,τι ακυρώνεται αφού σταλεί, αντιλογίζεται εκεί. Οι λογαριασμοί είναι κανόνες (πιο κάτω), όχι κώδικας.'),
  head, out, one, done,
  el('section', { class: 'panel' }, el('h2', {}, 'Στάλθηκαν'), sentOut),
  el('section', { class: 'panel' }, el('h2', {}, 'Κανόνες λογαριασμών'), rulesOut));
  await load();
  await rules();
}

// -- the shifts of the cashiers into the payroll of the bank: who is who (a user, its employee), the shifts ended to go,
// sent
async function pyPage() {
  const head = el('div', { class: 'panel' });
  const out = el('div', { id: 'py-todo' });
  const done = el('div', { id: 'py-result' });
  const usersOut = el('div', { id: 'py-users' });
  const sentOut = el('div', { id: 'py-sent' });
  const hm = (iso) => (iso ? day(iso) : '');
  let emps = null;                         // the employees of the payroll (once, when asked)
  const send = async (shifts) => {
    let r;
    try { r = await api('py/send', shifts ? { shifts } : {}); } catch (e) { fail(e); return; }
    done.replaceChildren(el('section', { class: 'panel' }, el('h2', {}, `Στάλθηκαν ${r.sent}` + (r.failed ? `, απέτυχαν ${r.failed}` : '')),
      r.items.length ? table([['Βάρδια'], ['Ταμίας'], ['Ώρα μισθοδοσίας', 'num'], ['Αποτέλεσμα']],
        r.items.map((x) => el('tr', { class: x.ok ? null : 'expired' }, el('td', {}, x.source || String(x.shift_id)), el('td', {}, x.username || ''),
          num(x.time_id, (v) => (v ? String(v) : '')), el('td', { class: x.ok ? null : 'neg wrap' }, x.ok ? (x.existing ? 'υπήρχε ήδη' : 'εντάξει') : x.error))))
        : el('p', { class: 'muted' }, 'Τίποτα να σταλεί.')));
    toast(`Μισθοδοσία: ${r.sent} εντάξει` + (r.failed ? `, ${r.failed} με λάθος` : ''), r.failed > 0);
    await load();
  };
  const pick = (x, r) => {
    if (!act('PY', 'MAP')) return x.employee_id ? `${x.employee_id} ${x.employee_name || ''}` : '—';
    const sel = el('select', { 'aria-label': 'Εργαζόμενος ' + x.username },
      el('option', { value: '' }, '— κανένας —'),
      ...(emps || (x.employee_id ? [{ id: x.employee_id, name: x.employee_name || '' }] : []))
        .map((e) => el('option', { value: e.id, selected: e.id === x.employee_id }, `${e.id} ${e.name}`)));
    sel.addEventListener('change', async () => {
      const e = (emps || []).find((v) => String(v.id) === sel.value);
      try {
        await api('py/map', { username: x.username, employee_id: sel.value ? Number(sel.value) : null, name: e ? e.name : x.employee_name });
        toast(`${x.username}: ${sel.value ? 'εργαζόμενος ' + sel.value : 'χωρίς εργαζόμενο'}`);
        await load();
      } catch (err) { fail(err); }
    });
    return sel;
  };
  const draw = (r) => {
    const ready = r.todo.filter((x) => x.employee_id);
    head.replaceChildren(
      el('p', {}, r.configured ? `Τράπεζα: ${r.url}` : el('span', { class: 'neg' }, 'Η τράπεζα δεν έχει ρυθμιστεί: το αρχείο gl.properties του server (url, user, password, company).')),
      el('p', { class: 'muted' }, r.from ? `Στέλνονται οι βάρδιες από ${day(r.from)} και μετά (ρύθμιση PY_FROM).` : 'Στέλνονται όλες οι κλειστές βάρδιες (χωρίς ρύθμιση PY_FROM).'),
      act('PY', 'SEND') && r.configured && ready.length ? el('button', { class: 'primary', type: 'button', onclick: () => send(null) }, `Αποστολή όλων (${ready.length})`) : null);
    out.replaceChildren(r.todo.length ? table([['Ταμίας'], ['Ταμείο', 'hide-phone'], ['Είσοδος'], ['Έξοδος'], ['Ώρες', 'num'], ['Εργαζόμενος'], ['']],
      r.todo.map((x) => el('tr', { class: x.employee_id ? null : 'expired' },
        el('td', {}, x.full_name ? `${x.full_name} (${x.username})` : x.username), el('td', { class: 'hide-phone' }, x.register_code),
        el('td', {}, hm(x.time_in)), el('td', {}, hm(x.time_out)), num(x.hours),
        el('td', { class: x.employee_id ? null : 'neg' }, x.employee_id ? `${x.employee_id} ${x.employee_name || ''}` : 'χωρίς εργαζόμενο'),
        el('td', { class: 'num' }, act('PY', 'SEND') && r.configured && x.employee_id
          ? el('button', { type: 'button', onclick: () => send([x.shift_id]) }, 'Αποστολή') : null))))
      : el('p', { class: 'muted' }, 'Όλες οι κλειστές βάρδιες έχουν σταλεί.'));
    usersOut.replaceChildren(table([['Χρήστης'], ['Όνομα'], ['Ρόλος', 'hide-phone'], ['Εργαζόμενος στη μισθοδοσία']],
      r.users.map((x) => el('tr', {}, el('td', {}, x.username), el('td', {}, x.full_name || ''), el('td', { class: 'hide-phone' }, x.role),
        el('td', {}, pick(x, r))))));
    sentOut.replaceChildren(r.sent.length ? table([['Βάρδια'], ['Ταμίας'], ['Είσοδος'], ['Έξοδος'], ['Ώρα μισθοδοσίας', 'num'], ['Στάλθηκε', 'hide-phone']],
      r.sent.map((x) => el('tr', {}, el('td', {}, x.source), el('td', {}, x.username || ''), el('td', {}, hm(x.time_in)), el('td', {}, hm(x.time_out)),
        num(x.time_id, String), el('td', { class: 'hide-phone' }, `${hm(x.sent_at)} ${x.sent_by || ''}`))))
      : el('p', { class: 'muted' }, 'Τίποτα ακόμη.'));
  };
  const load = async () => {
    let r;
    try { r = await api('py'); } catch (e) { fail(e); return; }
    if (!emps && r.configured && act('PY', 'MAP')) {
      try { emps = await api('py/employees'); } catch (e) { emps = null; toast('Οι εργαζόμενοι της μισθοδοσίας: ' + e.message, true); }
    }
    draw(r);
  };
  show(el('h1', {}, 'Ώρες στη μισθοδοσία'), el('p', { class: 'muted' },
    'Κάθε κλειστή βάρδια ταμία γίνεται ώρες εισόδου και εξόδου του εργαζομένου του στη μισθοδοσία της τράπεζας, μία φορά. Η μισθοδοσία του μήνα παίρνει από εκεί τις ώρες, τις νυχτερινές και της Κυριακής.'),
  head, out, done,
  el('section', { class: 'panel' }, el('h2', {}, 'Ταμίας και εργαζόμενος'), usersOut),
  el('section', { class: 'panel' }, el('h2', {}, 'Στάλθηκαν'), sentOut));
  await load();
}

// -- the warehouses: the central store and the branches; what each has (items, value by FIFO,
// registers); a new one; renamed, (not) active (the main one stays)
async function warehousesPage() {
  const out = el('div');
  const code = el('input', { name: 'wh_code', maxlength: 10, class: 'w6', placeholder: 'Y1' });
  const name = el('input', { name: 'wh_name', maxlength: 60, placeholder: 'Υποκατάστημα Ρίου' });
  const draw = (r) => out.replaceChildren(table([['Κωδικός'], ['Όνομα'], ['Είδη με απόθεμα', 'num'], ['Αξία (FIFO)', 'num'], ['Ταμεία', 'num hide-phone'],
    ['Κάτω από το ελάχιστο', 'num'], ['Ενεργή'], ['']],
    r.rows.map((w) => {
      const nm = el('input', { value: w.name, maxlength: 60, 'aria-label': 'Όνομα ' + w.code });
      return el('tr', { class: w.active === 'Y' ? null : 'cancelled' },
        el('td', {}, w.code + (w.main === 'Y' ? ' (κεντρική)' : '')), el('td', {}, nm),
        el('td', { class: 'num' }, w.items), num(w.value), el('td', { class: 'num hide-phone' }, w.registers),
        // the items under their minimum there: the central store, the report (orders to the suppliers);
        // a branch, its page (its minimum, goods sent from the central store)
        el('td', { class: 'num' + (w.under_min > 0 ? ' neg' : '') }, el('a', {
          href: w.main === 'Y' ? '#/reports/min-stock' : '#/warehouse/' + w.id,
          'aria-label': 'Ελάχιστο ' + w.code,
        }, String(w.under_min))),
        el('td', {}, w.main === 'Y' ? 'ναι' : el('input', {
          type: 'checkbox',
          checked: w.active === 'Y',
          'aria-label': 'Ενεργή ' + w.code,
          onchange: async (ev) => { try { draw(await api('warehouses/' + w.id, { active: ev.target.checked })); } catch (e) { fail(e); } },
        })),
        el('td', { class: 'num' }, el('button', {
          type: 'button',
          onclick: async () => { try { draw(await api('warehouses/' + w.id, { name: nm.value.trim() })); toast('Αποθηκεύτηκε'); } catch (e) { fail(e); } },
        }, 'Αποθήκευση'),
        el('a', { class: 'btn-link', href: '#/reports/stock-value?warehouse=' + encodeURIComponent(w.code) }, 'Αξία ›')));
    })));
  show(el('h1', {}, 'Αποθήκες'),
    el('p', { class: 'muted' }, 'Η κεντρική και τα υποκαταστήματα. Κάθε ταμείο πουλά από την αποθήκη του (Ταμείο → Αποθήκη)· από αποθήκη σε αποθήκη: Δελτίο ενδοδιακίνησης (DEN) στα «Τιμολόγια και δελτία».'),
    el('form', {
      class: 'panel row',
      onsubmit: async (ev) => {
        ev.preventDefault();
        try {
          draw(await api('warehouses', { code: code.value.trim(), name: name.value.trim() }));
          toast('Νέα αποθήκη ' + code.value.trim().toUpperCase());
          code.value = ''; name.value = '';
        } catch (e) { fail(e); }
      },
    }, el('label', {}, 'Κωδικός', code), el('label', { class: 'grow' }, 'Όνομα', name), el('button', { class: 'primary', type: 'submit' }, 'Νέα αποθήκη')),
    out);
  try { draw(await api('warehouses')); } catch (e) { fail(e); }
}

// -- a branch and its minimum stock: the minimum of each item there (0: none); the items under it, what
// is missing, what the central store has; what is missing, a draft transfer (DEN) from the central store,
// checked and posted in «Τιμολόγια και δελτία» when the goods leave
async function warehousePage(id) {
  const out = el('div');
  const code = el('input', { name: 'min_code', placeholder: 'Κωδικός ή barcode' });
  const min = el('input', { name: 'min_qty', type: 'number', step: 'any', min: '0', class: 'w6' });
  const draw = (r, lines) => {
    const w = r.warehouse;
    const under = r.rows.filter((x) => x.missing > 0);
    out.replaceChildren(
      el('h1', {}, `Ελάχιστο απόθεμα: ${w.code} ${w.name}`),
      w.main === 'Y' ? el('p', {}, 'Της κεντρικής: στο είδος (Ελάχιστο) και στην ', el('a', { href: '#/reports/min-stock' }, 'αναφορά ›')) : null,
      el('form', {
        class: 'panel row no-print',
        onsubmit: async (ev) => {
          ev.preventDefault();
          try {
            draw(await api(`warehouses/${id}/min`, { code: code.value.trim(), min: Number(min.value || 0) }));
            toast('Αποθηκεύτηκε'); code.value = ''; min.value = ''; code.focus();
          } catch (e) { fail(e); }
        },
      }, el('label', { class: 'grow' }, 'Είδος', code), camera(code), el('label', {}, 'Ελάχιστο', min),
      el('button', { class: 'primary', type: 'submit' }, 'Ορισμός')),
      el('p', { class: 'muted' }, 'Ελάχιστο 0: χωρίς ελάχιστο εκεί.'),
      r.rows.length ? table([['Κωδικός'], ['Περιγραφή'], ['Απόθεμα', 'num'], ['Ελάχιστο', 'num'], ['Λείπουν', 'num'], ['Κεντρικό', 'num hide-phone']],
        r.rows.map((x) => el('tr', { class: x.missing > 0 ? 'expired' : null },
          el('td', {}, el('a', { href: '#/item/' + encodeURIComponent(x.code) }, x.code)), el('td', { class: 'wrap' }, x.name),
          num(x.stock, qty), el('td', { class: 'num' }, el('input', {
            type: 'number', step: 'any', min: '0', value: x.min_stock, class: 'w6', 'aria-label': 'Ελάχιστο ' + x.code,
            onchange: async (ev) => { try { draw(await api(`warehouses/${id}/min`, { code: x.code, min: Number(ev.target.value || 0) })); } catch (e) { fail(e); } },
          })), num(x.missing, qty), num(x.central, qty, 'num hide-phone')))) : el('p', { class: 'muted' }, 'Κανένα είδος με ελάχιστο εδώ.'),
      w.main === 'Y' ? null : el('div', { class: 'panel' }, el('h2', {}, 'Από το κεντρικό'),
        lines !== undefined ? el('p', {}, `${lines} γραμμές μπήκαν στο πρόχειρο δελτίο ενδοδιακίνησης.`)
          : el('p', { class: 'muted' }, `${under.length} είδη κάτω από το ελάχιστο. Ένα πρόχειρο δελτίο ενδοδιακίνησης (DEN) από το κεντρικό, με όσα λείπουν (όχι περισσότερα από όσα έχει το κεντρικό), στο κόστος. Έλεγξέ το και καταχώρισέ το όταν φύγουν τα είδη.`),
        r.drafts.length ? el('ul', {}, r.drafts.map((d) => el('li', {}, el('a', { href: '#/doc/' + d.id }, `Πρόχειρο DEN ${day(d.doc_date)}: ${d.lines} γραμμές, ${money(d.total)} €`)))) : null,
        el('button', {
          type: 'button', class: 'primary', disabled: !under.length,
          onclick: async () => { try { const x = await api(`warehouses/${id}/transfer`, {}); draw(x, x.lines); } catch (e) { fail(e); } },
        }, 'Φτιάξε το δελτίο ενδοδιακίνησης')),
      el('div', { class: 'row' }, el('button', { onclick: () => { location.hash = '#/warehouses'; } }, 'Αποθήκες')));
  };
  show(out);
  try { draw(await api('warehouses/' + id)); } catch (e) { fail(e); }
}

// -- the users (ADMIN): a new one; each: its name, role, active, a new password, unlocked, and where it
// works: its store (the registers of it) and its register (the till opens on it; a cashier: only that); its
// password: of the shop, or that of the bank (shared users: the same name there, the login asks the bank)
async function usersPage() {
  let whs = [];
  let regs = [];
  try { whs = (await api('warehouses')).rows.filter((w) => w.active === 'Y'); } catch (e) { whs = []; }
  try { regs = (await api('pos')).rows; } catch (e) { regs = []; }
  const roles = [['CASHIER', 'Ταμίας'], ['MANAGER', 'Προϊστάμενος'], ['ADMIN', 'Διαχειριστής']];
  const roleSel = (v, label) => el('select', { 'aria-label': label }, roles.map(([k, t]) => el('option', { value: k, selected: k === v }, t)));
  const whSel = (v, label) => el('select', { 'aria-label': label }, el('option', { value: '' }, 'Όλα'),
    whs.map((w) => el('option', { value: w.id, selected: w.id === v }, `${w.code} ${w.name}`)));
  const regSel = (v, label) => el('select', { 'aria-label': label }, el('option', { value: '' }, 'Κανένα'),
    regs.map((r) => el('option', { value: r.id, selected: r.id === v }, `${r.code} ${r.name}`)));
  const num_ = (v) => (v ? Number(v) : null);
  const authSel = (v, label) => el('select', { 'aria-label': label },
    [['MM', 'Του μαγαζιού'], ['BANK', 'Του bank']].map(([k, t]) => el('option', { value: k, selected: k === v }, t)));
  const out = el('div');
  let allRoles = [];
  if (act('ROLES')) { try { allRoles = (await api('roles')).rows.filter((x) => x.active === 'Y'); } catch (e) { allRoles = []; } }
  // the roles of a user (more than one: the most of each); only with a right to change the roles
  const rolesOf = (x) => {
    const mine = new Set((x.roles || '').split(',').filter(Boolean));
    if (!allRoles.length) return el('span', {}, [...mine].join(', '));
    const boxes = allRoles.map((r) => el('label', { class: 'check' }, el('input', {
      type: 'checkbox', checked: mine.has(r.code), value: r.code, 'aria-label': `Ρόλος ${r.code} ${x.username}`,
      onchange: async () => {
        const roles = boxes.map((b) => b.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
        try { draw(await api(`users/${x.id}/roles`, { roles })); toast('Οι ρόλοι του ' + x.username); } catch (e) { fail(e); draw(await api('users')); }
      },
    }), ' ' + r.name));
    return el('div', { class: 'roles' }, boxes);
  };
  const draw = (r) => out.replaceChildren(table([['Χρήστης'], ['Όνομα', 'hide-phone'], ['Επίπεδο'], ['Ρόλοι'], ['Κατάστημα'], ['Ταμείο'], ['Ενεργός'], ['Κωδικός'],
    ['Τελευταία σύνδεση', 'hide-phone'], ['']],
  r.rows.map((x) => {
    const full = el('input', { value: x.full_name || '', maxlength: 100, 'aria-label': 'Όνομα ' + x.username });
    const role = roleSel(x.role, 'Ρόλος ' + x.username);
    const w = whSel(x.warehouse_id, 'Κατάστημα ' + x.username);
    const g = regSel(x.register_id, 'Ταμείο ' + x.username);
    const act = el('input', { type: 'checkbox', checked: x.active === 'Y', 'aria-label': 'Ενεργός ' + x.username });
    const pw = el('input', { type: 'password', autocomplete: 'new-password', placeholder: 'νέος κωδικός', 'aria-label': 'Κωδικός ' + x.username, class: 'w11' });
    const auth = authSel(x.auth || 'MM', 'Κωδικός από ' + x.username);
    const kind = () => { pw.hidden = auth.value === 'BANK'; if (pw.hidden) pw.value = ''; };
    auth.onchange = kind;
    kind();
    const save = async () => {
      const body = { full_name: full.value.trim() || null, warehouse_id: num_(w.value), register_id: num_(g.value) };
      if (role.value !== x.role) body.role = role.value;
      if (act.checked !== (x.active === 'Y')) body.active = act.checked;
      if (auth.value !== (x.auth || 'MM')) body.auth = auth.value;
      if (pw.value) body.password = pw.value;
      if (x.locked === 'Y') body.unlock = true;
      try { draw(await api('users/' + x.id, body)); toast('Αποθηκεύτηκε: ' + x.username); } catch (e) { pw.value = ''; fail(e); }
    };
    return el('tr', { class: x.active === 'Y' ? null : 'cancelled' },
      el('td', {}, x.username + (x.locked === 'Y' ? ' (κλειδωμένος)' : '')), el('td', { class: 'hide-phone' }, full),
      el('td', {}, role), el('td', {}, rolesOf(x)), el('td', {}, w), el('td', {}, g), el('td', {}, act), el('td', {}, auth),
      el('td', { class: 'hide-phone' }, x.last_login ? day(x.last_login) : ''),
      el('td', { class: 'num' }, pw, el('button', { type: 'button', onclick: save }, 'Αποθήκευση')));
  })));
  const uname = el('input', { name: 'new_username', maxlength: 30, placeholder: 'maria', autocomplete: 'off' });
  const ufull = el('input', { name: 'new_full_name', maxlength: 100, placeholder: 'Μαρία Π.' });
  const urole = roleSel('CASHIER', 'Ρόλος νέου χρήστη');
  const uwh = whSel(null, 'Κατάστημα νέου χρήστη');
  const ureg = regSel(null, 'Ταμείο νέου χρήστη');
  const upw = el('input', { name: 'new_password', type: 'password', autocomplete: 'new-password' });
  const uauth = authSel('MM', 'Κωδικός νέου χρήστη');
  const upwBox = el('label', {}, 'Κωδικός', upw);
  uauth.onchange = () => { upwBox.hidden = uauth.value === 'BANK'; upw.value = ''; };
  show(el('h1', {}, 'Χρήστες'),
    el('p', { class: 'muted' }, 'Το κατάστημα και το ταμείο του χρήστη: το ταμείο ανοίγει στο δικό του· ο ταμίας με ταμείο δουλεύει μόνο σε αυτό, με κατάστημα στα ταμεία του καταστήματος· ο προϊστάμενος στα ταμεία του καταστήματός του· ο διαχειριστής παντού. «Όλα»: χωρίς περιορισμό. Ταμείο χωρίς κατάστημα: το κατάστημα του ταμείου.'),
    el('p', { class: 'muted' }, 'Κωδικός «Του bank»: ο χρήστης μπαίνει με το όνομα και τον κωδικό του ίδιου χρήστη του bank (κοινοί χρήστες)· ο κωδικός αλλάζει και κλειδώνει εκεί. Ένας ενεργός διαχειριστής κρατά πάντα κωδικό του μαγαζιού, για όταν το bank δεν απαντά.'),
    el('form', {
      class: 'panel row',
      onsubmit: async (ev) => {
        ev.preventDefault();
        try {
          draw(await api('users', {
            username: uname.value.trim(), full_name: ufull.value.trim() || null, role: urole.value,
            auth: uauth.value, password: uauth.value === 'BANK' ? null : upw.value,
            warehouse_id: num_(uwh.value), register_id: num_(ureg.value),
          }));
          toast('Νέος χρήστης ' + uname.value.trim().toLowerCase());
          uname.value = ''; ufull.value = ''; upw.value = '';
        } catch (e) { upw.value = ''; fail(e); }
      },
    }, el('label', {}, 'Χρήστης', uname), el('label', { class: 'grow' }, 'Όνομα', ufull), el('label', {}, 'Ρόλος', urole),
    el('label', {}, 'Κατάστημα', uwh), el('label', {}, 'Ταμείο', ureg), el('label', {}, 'Κωδικός από', uauth), upwBox,
    el('button', { class: 'primary', type: 'submit' }, 'Νέος χρήστης')),
    out);
  try { draw(await api('users')); } catch (e) { fail(e); }
}

// -- the roles and their rights (MM_RIGHTS): the roles (new, renamed, active, out; the rights of another
// copied); of one role, the menu with what it may do: each screen N R W, its fields (as the screen, or N R
// W, never above it) and actions (as the screen: allowed when it is W; or N W); what it comes to
const LEVELS = { N: 'Τίποτα', R: 'Ανάγνωση', W: 'Αλλαγή' };
async function rolesPage(code) {
  const out = el('div');
  const head = el('div');
  const newCode = el('input', { name: 'role_code', maxlength: 30, placeholder: 'STORE_MGR', class: 'w11' });
  const newName = el('input', { name: 'role_name', maxlength: 100, placeholder: 'Υπεύθυνος καταστήματος' });
  const drawRoles = (r) => head.replaceChildren(table([['Κωδικός'], ['Όνομα'], ['Χρήστες', 'num'], ['Δικαιώματα', 'num hide-phone'], ['Ενεργός'], ['']],
    r.rows.map((x) => {
      const nm = el('input', { value: x.name, maxlength: 100, 'aria-label': 'Όνομα ρόλου ' + x.code });
      return el('tr', { class: (x.active === 'Y' ? '' : 'cancelled ') + (x.code === code ? 'on' : '') || null },
        el('td', {}, el('a', { href: '#/roles/' + x.code }, x.code), x.system === 'Y' ? ' (συστήματος)' : ''), el('td', {}, nm),
        el('td', { class: 'num' }, x.users), el('td', { class: 'num hide-phone' }, x.all_rights === 'Y' ? 'όλα' : x.grants),
        el('td', {}, x.system === 'Y' ? 'ναι' : el('input', {
          type: 'checkbox', checked: x.active === 'Y', 'aria-label': 'Ενεργός ρόλος ' + x.code,
          onchange: async (ev) => { try { drawRoles(await api('roles/' + x.code, { name: nm.value, active: ev.target.checked })); } catch (e) { fail(e); } },
        })),
        el('td', { class: 'num' },
          el('button', { type: 'button', onclick: async () => { try { drawRoles(await api('roles/' + x.code, { name: nm.value, active: x.active === 'Y' })); toast('Αποθηκεύτηκε'); } catch (e) { fail(e); } } }, 'Αποθήκευση'),
          x.system === 'Y' ? null : el('button', {
            type: 'button', class: 'danger',
            onclick: async () => {
              if (!confirm(`Διαγραφή του ρόλου ${x.code}; Οι χρήστες του τον χάνουν.`)) return;
              try { drawRoles(await api(`roles/${x.code}/delete`, {})); if (x.code === code) location.hash = '#/roles'; } catch (e) { fail(e); }
            },
          }, 'Διαγραφή')));
    })));
  // the rights of one role
  const drawGrants = (g, roles) => {
    const role = g.role;
    const all = role.all_rights === 'Y';
    const set = (screen, item) => async (ev) => {
      try { drawGrants(await api(`roles/${role.code}/grants`, { screen, item, level: ev.target.value || null }), roles); } catch (e) { fail(e); }
    };
    const pick = (v, opts, label, on) => el('select', { 'aria-label': label, disabled: all, onchange: on },
      opts.map(([k, t]) => el('option', { value: k, selected: (v || '') === k }, t)));
    const from = el('select', { 'aria-label': 'Αντιγραφή από' }, roles.filter((x) => x.code !== role.code && x.all_rights !== 'Y')
      .map((x) => el('option', { value: x.code }, `${x.code} ${x.name}`)));
    let group = null;
    const rows = [];
    for (const sc of g.screens) {
      if (sc.group_code !== group) {
        group = sc.group_code;
        rows.push(el('tr', { class: 'group' }, el('th', { colspan: 3 }, sc.group_name || '')));
      }
      const where = [sc.route ? 'σελίδα' : null, sc.form ? 'φόρμα ' + sc.form : null].filter(Boolean).join(', ');
      const items = sc.items.length ? el('details', {}, el('summary', {}, `Πεδία και ενέργειες (${sc.items.length})`),
        table([['Πεδίο / ενέργεια'], ['Δικαίωμα'], ['Ισχύει']], sc.items.map((i) => el('tr', {},
          el('td', {}, (i.kind === 'A' ? 'Ενέργεια: ' : 'Πεδίο: ') + i.name),
          el('td', {}, pick(i.grant, i.kind === 'A' ? [['', 'Όπως η οθόνη'], ['N', 'Όχι'], ['W', 'Ναι']]
            : [['', 'Όπως η οθόνη'], ['N', LEVELS.N], ['R', LEVELS.R], ['W', LEVELS.W]], `${sc.code}.${i.code}`, set(sc.code, i.code))),
          el('td', { class: i.lvl === 'N' ? 'muted' : null }, i.kind === 'A' ? (i.lvl === 'W' ? 'ναι' : 'όχι') : LEVELS[i.lvl]))))) : null;
      rows.push(el('tr', { class: sc.active === 'Y' ? null : 'cancelled' },
        el('td', { class: 'wrap' }, el('b', {}, sc.name), el('div', { class: 'muted' }, where), items),
        el('td', {}, pick(sc.grant || 'N', [['N', LEVELS.N], ['R', LEVELS.R], ['W', LEVELS.W]], sc.code, set(sc.code, null))),
        el('td', { class: sc.lvl === 'N' ? 'muted' : null }, LEVELS[sc.lvl])));
    }
    out.replaceChildren(el('h2', {}, `Τα δικαιώματα του ρόλου ${role.code}: ${role.name}`),
      all ? el('p', {}, 'Ο ρόλος αυτός έχει όλα τα δικαιώματα, πάντα.') : el('div', { class: 'panel row' },
        el('label', {}, 'Αντιγραφή από', from), el('button', {
          type: 'button',
          onclick: async () => {
            if (!confirm(`Τα δικαιώματα του ${role.code} γίνονται ίδια με του ${from.value};`)) return;
            try { drawGrants(await api(`roles/${role.code}/copy`, { from: from.value }), roles); toast('Αντιγράφηκαν'); } catch (e) { fail(e); }
          },
        }, 'Αντιγραφή')),
      el('p', { class: 'muted' }, 'Οθόνη: τίποτα, ανάγνωση ή αλλαγή. Πεδίο: όπως η οθόνη, ή λιγότερο. Ενέργεια: όπως η οθόνη (επιτρέπεται με «Αλλαγή»), ή ρητά ναι/όχι. Ένας χρήστης με πολλούς ρόλους παίρνει το περισσότερο του καθενός.'),
      table([['Οθόνη'], ['Δικαίωμα'], ['Ισχύει']], rows));
  };
  show(el('h1', {}, 'Ρόλοι και δικαιώματα'),
    el('p', {}, el('a', { href: '#/menu' }, 'Το μενού (ονόματα, σειρά, ομάδες) ›'), ' · ', el('a', { href: '#/users' }, 'Οι χρήστες και οι ρόλοι τους ›')),
    head,
    el('form', {
      class: 'panel row',
      onsubmit: async (ev) => {
        ev.preventDefault();
        try {
          drawRoles(await api('roles', { code: newCode.value.trim().toUpperCase(), name: newName.value.trim() }));
          location.hash = '#/roles/' + newCode.value.trim().toUpperCase();
        } catch (e) { fail(e); }
      },
    }, el('label', {}, 'Κωδικός', newCode), el('label', { class: 'grow' }, 'Όνομα', newName), el('button', { class: 'primary', type: 'submit' }, 'Νέος ρόλος')),
    out);
  try {
    const r = await api('roles');
    drawRoles(r);
    if (code) drawGrants(await api(`roles/${encodeURIComponent(code)}/grants`), r.rows);
    else out.replaceChildren(el('p', { class: 'muted' }, 'Διάλεξε έναν ρόλο για τα δικαιώματά του.'));
  } catch (e) { fail(e); }
}

// -- the menu (MM_RIGHTS): its groups and screens renamed, their order, the group of a screen, (not) active;
// the same menu for the pages and the forms
async function menuPage() {
  const out = el('div');
  const draw = (r) => {
    const groups = r.rows.filter((x) => x.kind === 'G');
    out.replaceChildren(table([['Κωδικός'], ['Όνομα'], ['Ομάδα'], ['Σειρά', 'num'], ['Ενεργό'], ['']], r.rows.map((x) => {
      const nm = el('input', { value: x.name, maxlength: 100, 'aria-label': 'Όνομα ' + x.code });
      const sort = el('input', { type: 'number', value: x.sort_no, class: 'w6', 'aria-label': 'Σειρά ' + x.code });
      const grp = x.kind === 'G' ? null : el('select', { 'aria-label': 'Ομάδα ' + x.code },
        groups.map((g) => el('option', { value: g.code, selected: g.code === x.group_code }, g.name)));
      const on = el('input', { type: 'checkbox', checked: x.active === 'Y', 'aria-label': 'Ενεργό ' + x.code });
      return el('tr', { class: (x.kind === 'G' ? 'group ' : '') + (x.active === 'Y' ? '' : 'cancelled') || null },
        el('td', {}, x.code), el('td', {}, nm), el('td', {}, grp || 'ομάδα'), el('td', { class: 'num' }, sort), el('td', {}, on),
        el('td', { class: 'num' }, el('button', {
          type: 'button',
          onclick: async () => {
            try {
              draw(await api('menu/' + x.code, { name: nm.value.trim(), sort_no: Number(sort.value || 0), group: grp ? grp.value : null, active: on.checked }));
              await loadRights(); navBar(); toast('Αποθηκεύτηκε');
            } catch (e) { fail(e); }
          },
        }, 'Αποθήκευση')));
    })));
  };
  show(el('h1', {}, 'Μενού'), el('p', { class: 'muted' }, 'Τα ίδια ονόματα, η ίδια σειρά και οι ίδιες ομάδες για τις σελίδες και τις φόρμες. Μια οθόνη που δεν είναι ενεργή δεν φαίνεται σε κανέναν.'),
    el('p', {}, el('a', { href: '#/roles' }, '‹ Ρόλοι και δικαιώματα')), out);
  try { draw(await api('menu')); } catch (e) { fail(e); }
}

// -- the history of what was done (MM_AUDIT: by triggers, whatever did it) and the logins: who, when, from
// where, what, of what; by days, user, kind, text; the newest first, in pages
const AUDIT = {
  DOC_POST: 'Καταχώριση παραστατικού', DOC_CANCEL: 'Ακύρωση παραστατικού', DOC_DELETE: 'Σβήσιμο πρόχειρου',
  Z_OPEN: 'Άνοιγμα Ζ', Z_CLOSE: 'Κλείσιμο Ζ', CASH_IN: 'Μετρητά μέσα', CASH_OUT: 'Μετρητά έξω',
  STOCK_ADJ: 'Διόρθωση αποθέματος', COUNT_POST: 'Καταχώριση απογραφής', COUNT_CANCEL: 'Ακύρωση απογραφής',
  PAYMENT_IN: 'Είσπραξη', PAYMENT_OUT: 'Πληρωμή', PAYMENT_CANCEL: 'Ακύρωση είσπραξης/πληρωμής', BANK_MOVE: 'Κίνηση τράπεζας', BANK_CANCEL: 'Ακύρωση κίνησης τράπεζας', SHIFT_START: 'Έναρξη βάρδιας', SHIFT_END: 'Τέλος βάρδιας',
  ITEM_NEW: 'Νέο είδος', ITEM_CHANGE: 'Αλλαγή είδους', CUSTOMER_NEW: 'Νέος πελάτης', CUSTOMER_CHANGE: 'Αλλαγή πελάτη',
  SUPPLIER_NEW: 'Νέος προμηθευτής', SUPPLIER_CHANGE: 'Αλλαγή προμηθευτή', USER_NEW: 'Νέος χρήστης', USER_CHANGE: 'Αλλαγή χρήστη',
  USER_ROLE_ADD: 'Ρόλος σε χρήστη', USER_ROLE_DROP: 'Ρόλος από χρήστη', ROLE_NEW: 'Νέος ρόλος', ROLE_CHANGE: 'Αλλαγή ρόλου',
  ROLE_DROP: 'Διαγραφή ρόλου', GRANT: 'Δικαίωμα', MENU_CHANGE: 'Αλλαγή μενού', SETTING: 'Ρύθμιση',
  WAREHOUSE_NEW: 'Νέα αποθήκη', WAREHOUSE_CHANGE: 'Αλλαγή αποθήκης', AUTH_LOGIN: 'Σύνδεση', AUTH_LOGOUT: 'Αποσύνδεση',
  AUTH_FAIL: 'Λάθος κωδικός', AUTH_LOCKED: 'Κλείδωμα', AUTH_CREATE: 'Νέος χρήστης (login)', AUTH_PASSWORD: 'Νέος κωδικός',
  AUTH_ROLE: 'Αλλαγή επιπέδου', AUTH_ACTIVE: 'Ενεργός ή όχι', AUTH_UNLOCK: 'Ξεκλείδωμα', AUTH_PLACE: 'Κατάστημα και ταμείο',
};
const AUDIT_KINDS = [['', 'Όλα'], ['DOC_', 'Παραστατικά'], ['Z_', 'Ζ'], ['CASH_', 'Μετρητά ταμείου'], ['STOCK_', 'Διορθώσεις αποθέματος'],
  ['COUNT_', 'Απογραφές'], ['PAYMENT_', 'Εισπράξεις και πληρωμές'], ['ITEM_', 'Είδη'], ['CUSTOMER_', 'Πελάτες'], ['SUPPLIER_', 'Προμηθευτές'],
  ['USER', 'Χρήστες'], ['ROLE_', 'Ρόλοι'], ['GRANT', 'Δικαιώματα'], ['MENU_', 'Μενού'], ['SETTING', 'Ρυθμίσεις'], ['WAREHOUSE_', 'Αποθήκες'],
  ['AUTH_', 'Συνδέσεις']];
async function auditPage(params) {
  const from = el('input', { name: 'from', type: 'date', value: params.get('from') || '' });
  const to = el('input', { name: 'to', type: 'date', value: params.get('to') || isoToday() });
  const user = el('select', { name: 'user' }, el('option', { value: '' }, 'Όλοι'));
  const kind = el('select', { name: 'action' }, AUDIT_KINDS.map(([k, t]) => el('option', { value: k, selected: (params.get('action') || '') === k }, t)));
  const text = el('input', { name: 'q', value: params.get('q') || '', placeholder: 'π.χ. ΑΛΠ 12, GAL01' });
  const out = el('div');
  const ref = (x) => (x.ref_type === 'DOC' && x.ref_id ? el('a', { href: '#/doc/' + x.ref_id }, x.ref_text)
    : x.ref_type === 'ITEM' && x.ref_text ? el('a', { href: '#/item/' + encodeURIComponent(x.ref_text) }, x.ref_text)
      : x.ref_type === 'ROLE' && x.ref_text && !x.ref_text.startsWith('#') ? el('a', { href: '#/roles/' + x.ref_text }, x.ref_text)
        : x.ref_text || '');
  const go = async (offset = 0) => {
    const q = new URLSearchParams({ from: from.value, to: to.value, user: user.value, action: kind.value, q: text.value.trim(), offset, limit: pageSize });
    try {
      const r = await api('audit?' + q);
      if (!from.value) from.value = r.from;
      if (user.options.length === 1) r.users.forEach((u) => user.append(el('option', { value: u.username, selected: params.get('user') === u.username }, u.username)));
      out.replaceChildren(r.rows.length ? table([['Πότε'], ['Ποιος'], ['Από', 'hide-phone'], ['Τι'], ['Σε'], ['Λεπτομέρειες', 'hide-phone']],
        r.rows.map((x) => el('tr', { class: /FAIL|LOCKED|CANCEL|DROP|DELETE/.test(x.action) ? 'expired' : null },
          el('td', {}, day(x.at) + ' ' + String(x.at).slice(11, 19)), el('td', {}, x.username || ''),
          el('td', { class: 'hide-phone muted' }, x.source || ''), el('td', {}, AUDIT[x.action] || x.action), el('td', {}, ref(x)),
          el('td', { class: 'hide-phone wrap' }, x.detail || '')))) : el('p', { class: 'muted' }, 'Τίποτα σε αυτές τις ημέρες.'),
      r.total > r.limit ? pager(r.total, r.offset, r.limit, go) : null);
    } catch (e) { fail(e); }
  };
  show(el('h1', {}, 'Ιστορικό ενεργειών'),
    el('p', { class: 'muted' }, 'Ό,τι έγινε, από τις σελίδες, τις φόρμες ή με SQL: ποιος, πότε, από πού. Και οι συνδέσεις.'),
    el('form', { class: 'panel row', onsubmit: (ev) => { ev.preventDefault(); go(0); } },
      el('label', {}, 'Από', from), el('label', {}, 'Έως', to), el('label', {}, 'Χρήστης', user), el('label', {}, 'Τι', kind),
      el('label', { class: 'grow' }, 'Κείμενο', text), el('button', { class: 'primary', type: 'submit' }, 'Αναζήτηση')),
    out);
  await go(0);
}

// -- the services of the shop (MM_MONITOR, GET /api/monitor): each mm-api, the Forms, the Reports, asked every
// minute by the server (one mm-api at a time); down: red here and a line on every page; the backup beside them
const MON_STATE = { UP: ['● Λειτουργεί', 'mon-up'], DOWN: ['✕ Εκτός', 'mon-down'] };
function ago(secs) {          // 75 -> 1′ 15″, 7300 -> 2 ώρ. 1′, 90000 -> 1 ημ. 1 ώρ.
  if (secs === null || secs === undefined) return '';
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return s + '″';
  if (s < 3600) return Math.floor(s / 60) + '′' + (s % 60 ? ' ' + (s % 60) + '″' : '');
  if (s < 86400) return Math.floor(s / 3600) + ' ώρ. ' + Math.floor((s % 3600) / 60) + '′';
  return Math.floor(s / 86400) + ' ημ. ' + Math.floor((s % 86400) / 3600) + ' ώρ.';
}
// the notifications out of the pages (ειδοποιήσεις): the channels (ntfy: a phone; a web hook) and what was sent
const NOTIFY_EVENT = { DOWN: 'Έπεσε', UP: 'Επανήλθε', BACKUP: 'Backup', TANK: 'Δεξαμενές', TEST: 'Δοκιμή' };
const NOTIFY_STATUS = { P: 'σε αναμονή', S: 'στάλθηκε', F: 'απέτυχε' };
function notifyBox() {
  const edit = act('MONITOR', 'EDIT');
  const box = el('section', { class: 'panel', id: 'notify' });
  const f = {
    code: el('input', { name: 'ncode', maxlength: 30, class: 'w11', placeholder: 'π.χ. PHONE', required: true }),
    name: el('input', { name: 'nname', maxlength: 100, placeholder: 'π.χ. Το κινητό μου', required: true }),
    kind: el('select', { name: 'nkind' }, el('option', { value: 'NTFY' }, 'ntfy (κινητό)'), el('option', { value: 'WEBHOOK' }, 'Web hook (JSON)')),
    url: el('input', { name: 'nurl', maxlength: 400, inputmode: 'url', placeholder: 'https://ntfy.sh/<ένα δικό σου θέμα>', required: true }),
  };
  const ev = ['DOWN', 'UP', 'BACKUP', 'TANK'].map((k) => [k, el('input', { type: 'checkbox', name: 'ev_' + k, checked: true })]);
  const draw = (r) => {
    box.replaceChildren(el('h2', {}, 'Ειδοποιήσεις εκτός σελίδας'),
      el('p', { class: 'muted' }, 'Όταν πέσει ή επανέλθει μια υπηρεσία, όταν αποτύχει ή παλιώσει το backup, ή όταν μια δεξαμενή καυσίμου πέσει κάτω από το ελάχιστο (και όταν ξαναγεμίσει), στέλνεται ειδοποίηση στο κινητό (εφαρμογή ntfy, με ένα δικό σου θέμα που δεν το μαντεύει άλλος) ή σε ένα web hook.'),
      r.channels.length ? table([['Κανάλι'], ['Είδος'], ['Διεύθυνση', 'hide-phone'], ['Τι στέλνει'], edit ? [''] : null].filter(Boolean),
        r.channels.map((c) => el('tr', { 'data-channel': c.code, class: c.active === 'Y' ? null : 'muted' },
          el('td', {}, c.name, el('div', { class: 'muted' }, c.code)), el('td', {}, c.kind === 'NTFY' ? 'ntfy' : 'web hook'),
          el('td', { class: 'hide-phone wrap' }, c.url), el('td', {}, c.events.split(',').map((e) => NOTIFY_EVENT[e]).join(', ')),
          edit ? el('td', { class: 'row' },
            el('button', { type: 'button', onclick: async () => { try { draw(await api(`notify/${encodeURIComponent(c.code)}/test`, {})); toast('Η δοκιμή στάλθηκε'); } catch (e) { fail(e); } } }, 'Δοκιμή'),
            el('button', { type: 'button', onclick: () => { ['code', 'name', 'kind', 'url'].forEach((k) => { f[k].value = c[k]; }); ev.forEach(([k, i]) => { i.checked = c.events.split(',').includes(k); }); } }, 'Αλλαγή'),
            el('button', { type: 'button', onclick: async () => { if (!confirm(`Να αφαιρεθεί «${c.name}»;`)) return; try { draw(await api(`notify/${encodeURIComponent(c.code)}/delete`, {})); } catch (e) { fail(e); } } }, 'Αφαίρεση'))
            : null)))
        : el('p', { class: 'muted' }, 'Κανένα κανάλι ακόμα.'),
      edit ? el('form', {
        class: 'row mon-form',
        onsubmit: async (e) => {
          e.preventDefault();
          const events = ev.filter(([, i]) => i.checked).map(([k]) => k);
          if (!events.length) { toast('Διάλεξε τι θα στέλνει', true); return; }
          try {
            draw(await api('notify', { code: f.code.value.trim(), name: f.name.value.trim(), kind: f.kind.value, url: f.url.value.trim(), events }));
            Object.values(f).forEach((i) => { if (i.tagName === 'INPUT') i.value = ''; });
            ev.forEach(([, i]) => { i.checked = true; });
          } catch (x) { fail(x); }
        },
      }, el('label', {}, 'Κωδικός', f.code), el('label', {}, 'Όνομα', f.name), el('label', {}, 'Είδος', f.kind), el('label', { class: 'grow' }, 'Διεύθυνση', f.url),
      ...ev.map(([k, i]) => el('label', { class: 'check' }, i, NOTIFY_EVENT[k])),
      el('button', { class: 'primary', type: 'submit' }, 'Αποθήκευση')) : null,
      r.outbox.length ? el('details', {}, el('summary', {}, `Οι τελευταίες ειδοποιήσεις (${r.outbox.length})`),
        table([['Πότε'], ['Κανάλι'], ['Τι'], ['Κατάσταση'], ['Σφάλμα', 'hide-phone']], r.outbox.map((o) => el('tr', { class: o.status === 'F' ? 'expired' : null },
          el('td', {}, day(String(o.at).slice(0, 10)) + ' ' + String(o.at).slice(11, 16)), el('td', {}, o.channel),
          el('td', { class: 'wrap' }, o.title), el('td', {}, NOTIFY_STATUS[o.status] + (o.tries > 1 ? ` (${o.tries} φορές)` : '')),
          el('td', { class: 'hide-phone wrap' }, o.error || ''))))) : null);
  };
  api('notify').then(draw).catch(fail);
  return box;
}

async function monitorPage() {
  const edit = act('MONITOR', 'EDIT');
  const when = el('p', { class: 'muted' });
  const figs = el('div', { class: 'figs' });
  const list = el('div');
  const events = el('div');
  const backup = el('div');
  const f = {
    code: el('input', { name: 'code', maxlength: 30, class: 'w11', placeholder: 'π.χ. K3S1_API', required: true }),
    name: el('input', { name: 'name', maxlength: 100, placeholder: 'π.χ. mm-api στο k3s', required: true }),
    url: el('input', { name: 'url', maxlength: 400, inputmode: 'url', placeholder: 'http://192.168.1.10:8090/api/health', required: true }),
    kind: el('select', { name: 'kind' }, el('option', { value: 'HEALTH' }, 'mm-api (/api/health)'), el('option', { value: 'HTTP' }, 'Σελίδα (HTTP)')),
    sort_no: el('input', { name: 'sort_no', type: 'number', min: 0, max: 9999, class: 'w6', value: 100 }),
    active: el('input', { name: 'active', type: 'checkbox', checked: true }),
  };
  const fill = (t) => {
    Object.entries(f).forEach(([k, i]) => { if (k !== 'active') i.value = t ? t[k] : (k === 'sort_no' ? 100 : k === 'kind' ? 'HEALTH' : ''); });
    f.active.checked = !t || t.active === 'Y';
    f.code.focus();
  };
  let r = null;
  const draw = () => {
    const ts = r.targets.filter((t) => t.active === 'Y');
    const down = ts.filter((t) => t.state === 'DOWN');
    const last = ts.map((t) => t.checked_at).filter(Boolean).sort().pop();
    const by = (ts.find((t) => t.checked_at === last) || {}).checked_by;
    when.textContent = (r.every ? `Ελέγχονται κάθε ${r.every}″ από τον server` : 'Ο αυτόματος έλεγχος είναι κλειστός (MONITOR_EVERY 0)')
      + (last ? ` · τελευταίος έλεγχος ${last.slice(11, 19)}${by ? ' από ' + by : ''}` : '');
    const b = r.backup;
    figs.replaceChildren(
      el('div', { class: 'fig' }, el('div', { class: 'fig-label' }, 'Λειτουργούν'),
        el('div', { class: 'fig-value' }, `${ts.filter((t) => t.state === 'UP').length} από ${ts.length}`)),
      el('div', { class: 'fig' + (down.length ? ' fig-bad' : '') }, el('div', { class: 'fig-label' }, 'Εκτός'),
        el('div', { class: 'fig-value' }, String(down.length)),
        down.length ? el('div', { class: 'fig-note down' }, down.map((t) => t.name).join(', ')) : null),
      el('div', { class: 'fig' + (b.state === 'OK' ? '' : ' fig-bad') }, el('div', { class: 'fig-label' }, 'Backup της βάσης'),
        el('div', { class: 'fig-value' }, BACKUP_STATE[b.state] || b.state),
        el('div', { class: 'fig-note' }, b.ok_at ? 'τελευταίο καλό ' + day(b.ok_at) : 'κανένα ακόμα')));
    list.replaceChildren(r.targets.length ? table([['Κατάσταση'], ['Υπηρεσία'], ['Διεύθυνση', 'hide-phone'], ['Από πότε'], ['ms', 'num'], ['Σφάλμα'], edit ? [''] : null].filter(Boolean),
      r.targets.map((t) => {
        const [text, cls] = t.active !== 'Y' ? ['– Ανενεργή', 'muted'] : MON_STATE[t.state] || ['… Δεν ελέγχθηκε ακόμα', 'muted'];
        return el('tr', { class: t.active === 'Y' && t.state === 'DOWN' ? 'expired' : null, 'data-code': t.code },
          el('td', { class: cls }, text), el('td', {}, t.name, el('div', { class: 'muted' }, t.code + ' · ' + (t.kind === 'HEALTH' ? 'mm-api' : 'HTTP'))),
          el('td', { class: 'hide-phone wrap' }, el('a', { href: t.url, target: '_blank', rel: 'noopener' }, t.url)),
          el('td', {}, t.since ? ago(t.secs) : ''), el('td', { class: 'num' }, t.ms === null ? '' : String(t.ms)),
          el('td', { class: 'wrap' }, t.state === 'DOWN' ? t.error || '' : ''),
          edit ? el('td', { class: 'row' },
            el('button', { type: 'button', onclick: () => fill(t) }, 'Αλλαγή'),
            el('button', {
              type: 'button',
              onclick: async () => {
                if (!confirm(`Να αφαιρεθεί «${t.name}»;`)) return;
                try { r = await api('monitor/' + encodeURIComponent(t.code) + '/delete', {}); draw(); } catch (e) { fail(e); }
              },
            }, 'Αφαίρεση')) : null);
      })) : el('p', { class: 'muted' }, 'Καμία υπηρεσία ακόμα.'));
    events.replaceChildren(r.events.length ? table([['Πότε'], ['Υπηρεσία'], ['Τι'], ['Σφάλμα']],
      r.events.map((x) => el('tr', { class: x.state === 'DOWN' ? 'expired' : null },
        el('td', {}, day(String(x.at).slice(0, 10)) + ' ' + String(x.at).slice(11, 19)), el('td', {}, x.name),
        el('td', {}, x.state === 'DOWN' ? 'Έπεσε' : 'Επανήλθε'), el('td', { class: 'wrap' }, x.error || ''))))
      : el('p', { class: 'muted' }, 'Καμία αλλαγή ακόμα.'));
    backup.replaceChildren(el('p', {}, b.state === 'FAILED' ? `Απέτυχε ${day(b.failed_at)}: ${b.error || ''}`
      : b.ok_at ? `Τελευταίο καλό: ${day(b.ok_at)} (${b.ok_file || ''})` : 'Δεν έχει γίνει ακόμα backup.'));
  };
  const load = async (path, body) => {
    if (!document.body.contains(list)) { clearInterval(timer); return false; }
    try { r = await api(path || 'monitor', body); draw(); return true; } catch (e) { fail(e); return false; }
  };
  const now = el('button', {
    type: 'button',
    onclick: async () => { now.disabled = true; await load('monitor/check', {}); now.disabled = false; monitorNotice(); },
  }, 'Έλεγχος τώρα');
  show(el('h1', {}, 'Παρακολούθηση υπηρεσιών'), when, el('div', { class: 'row' }, now), figs,
    el('section', { class: 'panel' }, el('h2', {}, 'Οι υπηρεσίες'), list),
    edit ? el('section', { class: 'panel' }, el('h2', {}, 'Νέα ή αλλαγή (ίδιος κωδικός: αλλαγή)'), el('form', {
      class: 'row mon-form',
      onsubmit: async (ev) => {
        ev.preventDefault();
        if (await load('monitor', { code: f.code.value.trim(), name: f.name.value.trim(), url: f.url.value.trim(), kind: f.kind.value,
          sort_no: Number(f.sort_no.value || 100), active: f.active.checked ? 'Y' : 'N' })) fill(null);
      },
    }, el('label', {}, 'Κωδικός', f.code), el('label', {}, 'Όνομα', f.name), el('label', { class: 'grow' }, 'Διεύθυνση', f.url),
    el('label', {}, 'Είδος', f.kind), el('label', {}, 'Σειρά', f.sort_no), el('label', { class: 'check' }, f.active, 'Ενεργή'),
    el('button', { class: 'primary', type: 'submit' }, 'Αποθήκευση'))) : null,
    el('section', { class: 'panel' }, el('h2', {}, 'Backup της βάσης'), backup),
    el('section', { class: 'panel' }, el('h2', {}, 'Οι τελευταίες αλλαγές'), events),
    notifyBox());
  const timer = setInterval(() => load(), 30000);
  await load();
}

// -- the scratch tickets (σκρατς): bought in packs, sold one by one by the barcode of each (its game 4
// digits, its pack 7, its number 3). A pack loaded by a scan of one of its tickets; the games (έκδοση: the
// item it is sold as, the tickets of a pack); the packs, sold and left; the prizes paid, by day
async function scratchPage() {
  const code = el('input', { name: 'code', inputmode: 'numeric', autocomplete: 'off', placeholder: 'σάρωση ενός δελτίου του πακέτου' });
  const count = el('input', { name: 'count', type: 'number', min: '1', max: '999', class: 'w6', placeholder: '300' });
  const game = el('input', { name: 'game', inputmode: 'numeric', maxlength: 4, class: 'w6', placeholder: '1234' });
  const item = el('input', { name: 'item', autocomplete: 'off', placeholder: 'π.χ. SKR01' });
  const size = el('input', { name: 'pack_size', type: 'number', min: '1', max: '999', value: '300', class: 'w6' });
  const out = el('div');
  const draw = (r) => {
    out.replaceChildren(
      el('h2', {}, 'Εκδόσεις'),
      r.games.length ? table([['Έκδοση'], ['Είδος'], ['Τιμή', 'num'], ['Δελτία / πακέτο', 'num'], ['Διαθέσιμα', 'num']],
        r.games.map((x) => el('tr', {}, el('td', {}, x.game), el('td', { class: 'wrap' }, `${x.code} ${x.name}`),
          num(x.price), el('td', { class: 'num' }, x.pack_size), el('td', { class: 'num' }, x.left_))))
        : el('p', { class: 'muted' }, 'Καμία έκδοση ακόμα: δήλωσε την πρώτη παρακάτω (τα 4 πρώτα ψηφία του barcode).'),
      el('form', {
        class: 'panel row',
        onsubmit: async (ev) => {
          ev.preventDefault();
          try { draw(await api('scratch/games', { game: game.value.trim(), code: item.value.trim(), pack_size: Number(size.value || 300) })); toast('Η έκδοση ' + game.value + ' δηλώθηκε'); game.value = ''; } catch (e) { fail(e); }
        },
      }, el('label', {}, 'Έκδοση', game), el('label', { class: 'grow' }, 'Είδος (κωδικός ή barcode)', item),
      el('label', {}, 'Δελτία / πακέτο', size), el('button', { type: 'submit' }, 'Δήλωση έκδοσης')),
      el('h2', {}, 'Πακέτα'),
      r.packs.length ? table([['Έκδοση'], ['Πακέτο'], ['Είδος', 'hide-phone'], ['Δελτία', 'num'], ['Πουλήθηκαν', 'num'], ['Μένουν', 'num'], ['Επιστράφηκαν', 'num'], ['Φορτώθηκε', 'hide-phone']],
        r.packs.map((x) => el('tr', { class: x.left_ === 0 ? 'cancelled' : null }, el('td', {}, x.game), el('td', {}, x.pack),
          el('td', { class: 'hide-phone wrap' }, x.name), el('td', { class: 'num' }, x.tickets), el('td', { class: 'num' }, x.sold),
          el('td', { class: 'num' }, x.left_), el('td', { class: 'num' }, x.returned || ''), el('td', { class: 'hide-phone' }, day(x.loaded_at)))))
        : el('p', { class: 'muted' }, 'Κανένα πακέτο ακόμα.'),
      el('h2', {}, 'Κέρδη που πληρώθηκαν (31 ημέρες)'),
      r.prizes.length ? table([['Ημέρα'], ['Κέρδη', 'num'], ['Ποσό', 'num']],
        r.prizes.map((x) => el('tr', {}, el('td', {}, day(x.day)), el('td', { class: 'num' }, x.prizes), num(x.total))))
        : el('p', { class: 'muted' }, 'Κανένα κέρδος.'));
  };
  const form = el('form', {
    class: 'panel row',
    onsubmit: async (ev) => {
      ev.preventDefault();
      try {
        const r = await api('scratch/packs', { code: code.value.trim(), count: count.value ? Number(count.value) : null });
        toast(`Φορτώθηκαν ${r.loaded} δελτία`);
        code.value = '';
        count.value = '';
        draw(r);
      } catch (e) { fail(e); }
      code.focus();
    },
  }, el('label', { class: 'grow' }, 'Φόρτωση πακέτου', code), el('label', {}, 'Δελτία', count), camera(code), el('button', { class: 'primary', type: 'submit' }, 'Φόρτωση'));
  // the tickets of a pack not sold, back to the supplier
  const back = el('input', { name: 'return_code', inputmode: 'numeric', autocomplete: 'off', placeholder: 'σάρωση ενός δελτίου του πακέτου' });
  const returns = el('form', {
    class: 'panel row',
    onsubmit: async (ev) => {
      ev.preventDefault();
      if (!back.value.trim() || !confirm('Επιστροφή στον προμηθευτή όσων δελτίων του πακέτου δεν πουλήθηκαν;')) return;
      try {
        const r = await api('scratch/returns', { code: back.value.trim() });
        toast(`Επιστράφηκαν ${r.returned} δελτία: βγήκαν από το απόθεμα`);
        back.value = '';
        draw(r);
      } catch (e) { fail(e); }
    },
  }, el('label', { class: 'grow' }, 'Επιστροφή απούλητων', back), el('button', { type: 'submit', class: 'danger' }, 'Επιστροφή'));
  show(el('h1', {}, 'Σκρατς'), el('p', { class: 'muted' },
    'Το barcode ενός δελτίου: έκδοση (4 ψηφία), πακέτο (7), δελτίο (3). Σάρωσε ένα δελτίο του πακέτου για να μπουν όλα στο απόθεμα· στο ταμείο, η σάρωση ενός δελτίου πουλά αυτό το δελτίο.'),
  form, out, returns);
  try { draw(await api('scratch')); } catch (e) { fail(e); }
  code.focus();
}

// -- the counts of the stock: a phone scans (a scanner types the barcode and Enter) ------------------
async function countsPage() {
  const name = el('input', { placeholder: 'π.χ. Απογραφή ραφιών Νοεμβρίου' });
  // more than one warehouse: the count is of one of them
  let whs = [];
  try { whs = (await api('warehouses')).rows.filter((w) => w.active === 'Y'); } catch (e) { whs = []; }
  // (the store of the user first)
  const myWh = whs.some((w) => w.id === session.warehouse_id) ? session.warehouse_id : whs.length ? whs[0].id : '';
  const wh = el('select', { name: 'warehouse_id' }, ...options(whs, 'id', (w) => `${w.code} ${w.name}`, myWh));
  const out = el('div');
  const load = async () => {
    try {
      const r = await api('counts');
      const st = { O: 'ανοιχτή', P: 'καταχωρήθηκε', C: 'ακυρώθηκε' };
      out.replaceChildren(r.rows.length ? table([['#'], ['Όνομα'], ['Κατάσταση'], ['Είδη', 'num'], ['Από', 'hide-phone']],
        r.rows.map((x) => el('tr', { class: 'click', onclick: () => { location.hash = '#/count/' + x.id; } },
          el('td', {}, x.id), el('td', { class: 'wrap' }, x.name), el('td', {}, st[x.status] || x.status),
          el('td', { class: 'num' }, x.lines), el('td', { class: 'hide-phone' }, day(x.created_at)))))
        : el('p', { class: 'muted' }, 'Καμία απογραφή.'));
    } catch (e) { fail(e); }
  };
  show(el('h1', {}, 'Απογραφή'),
    act('COUNTS', 'CREATE') && el('form', {
      class: 'panel row',
      onsubmit: async (ev) => {
        ev.preventDefault();
        try {
          const c = await api('counts', { name: name.value.trim() || null, warehouse_id: whs.length > 1 ? Number(wh.value) : null });
          location.hash = '#/count/' + c.id;
        } catch (e) { fail(e); }
      },
    }, el('label', {}, 'Νέα απογραφή', name), whs.length > 1 ? el('label', {}, 'Αποθήκη', wh) : null,
    el('button', { class: 'primary', type: 'submit' }, 'Ξεκίνα')),
    out);
  load();
}

async function countPage(id) {
  const code = el('input', { name: 'code', inputmode: 'text', autocomplete: 'off', placeholder: 'barcode ή κωδικός' });
  const n = el('input', { name: 'qty', type: 'number', step: 'any', min: '0', value: '1', style: null });
  const mode = el('select', { name: 'mode' }, el('option', { value: 'ADD' }, 'πρόσθεσε'), el('option', { value: 'SET' }, 'όρισε'));
  const last = el('p', { class: 'big' });
  const out = el('div');
  const title = el('h1', {}, 'Απογραφή');
  let open = false;
  const load = async () => {
    try {
      const c = await api('counts/' + id);
      open = c.status === 'O';
      title.textContent = `${c.name} (${open ? 'ανοιχτή' : c.status === 'P' ? 'καταχωρήθηκε' : 'ακυρώθηκε'})`;
      form.hidden = !open;
      actions.hidden = !(open && (act('COUNTS', 'POST') || act('COUNTS', 'CANCEL')));
      out.replaceChildren(table([['Κωδικός'], ['Περιγραφή'], ['Μετρήθηκαν', 'num'], ['Σύστημα', 'num'], ['Διαφορά', 'num'], ['Συσκευή', 'hide-phone']],
        c.lines.map((x) => el('tr', {}, el('td', {}, x.code), el('td', { class: 'wrap' }, x.name), num(x.counted_qty, qty),
          num(x.system_qty, qty), num(x.diff, qty), el('td', { class: 'hide-phone' }, x.device || '')))));
    } catch (e) { fail(e); }
  };
  const form = el('form', {
    class: 'panel row scan',
    onsubmit: async (ev) => {
      ev.preventDefault();
      const v = code.value.trim();
      if (!v) return;
      try {
        const r = await api(`counts/${id}/scan`, { code: v, qty: Number(n.value || 1), mode: mode.value, device: 'web' });
        last.textContent = `${r.code} ${r.name}: ${qty(r.counted_qty)}`;
        code.value = '';
        n.value = '1';
        load();
      } catch (e) {
        fail(e);
        code.select();
      }
      code.focus();
    },
  }, el('label', {}, 'Σάρωση (Enter)', code), camera(code), el('label', {}, 'Ποσότητα', n), el('label', {}, 'Τρόπος', mode),
  el('button', { class: 'primary', type: 'submit' }, 'Βάλε'));
  const doIt = (what, ask) => async () => {
    if (!confirm(ask)) return;
    try {
      await api(`counts/${id}/${what}`, {});
      toast(what === 'post' ? 'Καταχωρήθηκε στο απόθεμα' : 'Ακυρώθηκε');
      load();
    } catch (e) { fail(e); }
  };
  const actions = el('div', { class: 'row' },
    act('COUNTS', 'POST') && el('button', { class: 'primary', onclick: doIt('post', 'Καταχώριση της απογραφής στο απόθεμα;') }, 'Καταχώριση'),
    act('COUNTS', 'CANCEL') && el('button', { class: 'danger', onclick: doIt('cancel', 'Ακύρωση της απογραφής;') }, 'Ακύρωση'));
  show(title, form, last, out, el('h2', {}), actions, el('p', {}, el('a', { href: '#/counts' }, 'Όλες οι απογραφές')));
  await load();
  code.focus();
}

// -- the parts of cars (MM_PARTS): any code (of the maker of the car, OE, or of another brand that fits,
// AM; with or without spaces and dashes) finds its group: all the codes that are the same part, which of
// them are on the shelf, their stock in each warehouse and their price; a code replaced, by the new one --
const PART_KIND = { OE: 'OE (κατασκευαστή)', AM: 'Συμβατό' };
async function partsPage(params) {
  const edit = act('PARTS', 'EDIT');
  const q = el('input', { name: 'q', type: 'search', placeholder: 'κωδικός OE ή συμβατού, π.χ. 1K0 698 151 (Enter)', autocomplete: 'off', value: params.get('q') || '' });
  const out = el('div');
  let asked = 0;                                  // (only the answer to the last search is drawn)
  const load = async (text) => {
    const v = (text === undefined ? q.value : text).trim();
    const mine = ++asked;
    try { history.replaceState(null, '', '#/parts' + (v ? '?q=' + encodeURIComponent(v) : '')); } catch (e) { /* a sandboxed frame */ }
    let r;
    try { r = await api('parts?q=' + encodeURIComponent(v)); } catch (e) { if (mine === asked) fail(e); return; }
    if (mine !== asked) return;
    const head = !v ? 'Οι τελευταίες ομάδες'
      : r.found === 'exact' ? (r.groups.length === 1 ? 'Βρέθηκε' : `Βρέθηκαν ${r.groups.length} ομάδες`)
        : r.groups.length ? 'Κανένας ακριβώς· αυτοί που αρχίζουν έτσι, ή ομάδες με αυτό το όνομα' : 'Δεν βρέθηκε τίποτα';
    out.replaceChildren(el('p', { class: 'muted', id: 'parts-found' }, head),
      ...r.groups.map((g) => partGroup(g, edit, () => load(v), loadCar)),
      edit ? partNew(v && !r.groups.length ? v : '', (g) => load(g)) : null);
  };
  // the parts that fit a car
  const loadCar = async (car) => {
    const mine = ++asked;
    q.value = '';                                 // (a car, not a code)
    try { history.replaceState(null, '', '#/parts?car=' + car); } catch (e) { /* a sandboxed frame */ }
    let r;
    try { r = await api('parts?car=' + car); } catch (e) { if (mine === asked) fail(e); return; }
    if (mine !== asked) return;
    out.replaceChildren(el('p', { class: 'muted', id: 'parts-found' }, `Για ${carName(r.car)}: `
      + (r.groups.length ? (r.groups.length === 1 ? '1 ανταλλακτικό' : `${r.groups.length} ανταλλακτικά`) : 'κανένα ανταλλακτικό ακόμα')),
    ...r.groups.map((g) => partGroup(g, edit, () => loadCar(car), loadCar)));
  };
  const imp = edit ? partImport(() => load()) : null;
  const byCar = el('section', { class: 'panel', id: 'part-cars' }, el('h2', {}, 'Κατά όχημα'),
    carPicker((c) => loadCar(c.id), 'Ανταλλακτικά'),
    edit ? carNew((c) => loadCar(c.id)) : null);
  show(el('h1', {}, 'Ανταλλακτικά'),
    el('form', { class: 'panel row', onsubmit: (e) => { e.preventDefault(); load(); } },
      el('label', { class: 'grow' }, 'Κωδικός', q), camera(q, () => load()), el('button', { class: 'primary', type: 'submit' }, 'Αναζήτηση')),
    byCar, out, imp);
  if (params.get('car')) await loadCar(Number(params.get('car'))); else await load();
  q.focus();
}
// the cars (make, model, engine, years) and a choice of one: make, then model, then year, then the car
const FUEL = { P: 'Βενζίνη', D: 'Diesel', H: 'Υβριδικό', E: 'Ηλεκτρικό', G: 'Αέριο' };
function carName(c) {
  return [c.make, c.model, c.engine, c.engine_code ? `(${c.engine_code})` : null, `${c.year_from}–${c.year_to || ''}`,
    c.fuel ? FUEL[c.fuel] || c.fuel : null, c.power_kw ? `${c.power_kw} kW` : null].filter(Boolean).join(' ');
}
function carPicker(pick, button, extra) {
  const make = el('select', { name: 'make', 'aria-label': 'Μάρκα οχήματος' });
  const model = el('select', { name: 'model', 'aria-label': 'Μοντέλο' });
  const year = el('input', { name: 'year', type: 'number', min: 1900, max: 2100, class: 'w6', placeholder: 'έτος', 'aria-label': 'Έτος' });
  const car = el('select', { name: 'car', 'aria-label': 'Όχημα' });
  let rows = [];
  let asked = 0;
  const fill = async (models) => {
    const mine = ++asked;
    if (!make.value) { rows = []; model.replaceChildren(); car.replaceChildren(el('option', { value: '' }, '—')); return; }
    const y = year.value.trim();
    let r;
    try {
      r = await api('cars?make=' + encodeURIComponent(make.value) + (models || !model.value ? '' : '&model=' + encodeURIComponent(model.value)) + (y ? '&year=' + y : ''));
    } catch (e) { if (mine === asked) fail(e); return; }
    if (mine !== asked) return;
    if (models) model.replaceChildren(el('option', { value: '' }, 'όλα τα μοντέλα'), ...r.models.map((m) => el('option', { value: m.model }, `${m.model} (${m.year_from}–${m.year_to === 9999 ? '' : m.year_to})`)));
    const was = car.value;                        // (kept while it is still there)
    rows = r.rows;
    car.replaceChildren(el('option', { value: '' }, rows.length ? `— ${rows.length} οχήματα —` : '— κανένα —'),
      ...rows.map((c) => el('option', { value: c.id, selected: String(c.id) === was }, carName(c))));
  };
  const reload = async () => {
    const v = make.value;
    let r;
    try { r = await api('cars'); } catch (e) { fail(e); return; }
    make.replaceChildren(el('option', { value: '' }, r.makes.length ? 'μάρκα…' : '(κανένα όχημα)'), ...r.makes.map((m) => el('option', { value: m.make, selected: m.make === v }, m.make)));
    await fill(true);
  };
  make.addEventListener('change', () => fill(true));
  model.addEventListener('change', () => fill(false));
  year.addEventListener('change', () => fill(false));
  const go = (e) => {
    e.preventDefault();
    const c = rows.find((x) => String(x.id) === car.value);
    if (!c) { toast('Διάλεξε ένα όχημα', true); return; }
    pick(c);
  };
  const form = el('form', { class: 'row car-pick', onsubmit: go },
    el('label', {}, 'Μάρκα', make), el('label', {}, 'Μοντέλο', model), el('label', {}, 'Έτος', year), el('label', { class: 'grow' }, 'Όχημα', car),
    ...(extra || []), el('button', { type: 'submit' }, button));
  form.reload = reload;
  reload();
  return form;
}
function carNew(done) {
  const f = {
    make: el('input', { name: 'cmake', maxlength: 40, class: 'w8', placeholder: 'π.χ. VW', required: true }),
    model: el('input', { name: 'cmodel', maxlength: 60, placeholder: 'π.χ. Golf V', required: true }),
    engine: el('input', { name: 'cengine', maxlength: 60, class: 'w8', placeholder: 'π.χ. 1.9 TDI' }),
    engine_code: el('input', { name: 'ccode', maxlength: 20, class: 'w6', placeholder: 'π.χ. BKC' }),
    fuel: el('select', { name: 'cfuel' }, el('option', { value: '' }, '—'), Object.entries(FUEL).map(([k, v]) => el('option', { value: k }, v))),
    power_kw: el('input', { name: 'ckw', type: 'number', min: 1, class: 'w6' }),
    year_from: el('input', { name: 'cfrom', type: 'number', min: 1900, max: 2100, class: 'w6', required: true }),
    year_to: el('input', { name: 'cto', type: 'number', min: 1900, max: 2100, class: 'w6' }),
  };
  return el('details', { id: 'car-new' }, el('summary', {}, 'Νέο όχημα'),
    el('form', {
      class: 'row',
      onsubmit: async (e) => {
        e.preventDefault();
        const body = {};
        for (const [k, v] of Object.entries(f)) body[k] = v.value.trim() || null;
        try {
          const c = await api('cars', body);
          toast('Το όχημα μπήκε');
          for (const v of Object.values(f)) v.value = '';
          document.querySelectorAll('.car-pick').forEach((x) => x.reload && x.reload());
          done(c);
        } catch (x) { fail(x); }
      },
    }, el('label', {}, 'Μάρκα', f.make), el('label', { class: 'grow' }, 'Μοντέλο', f.model), el('label', {}, 'Κινητήρας', f.engine),
    el('label', {}, 'Κωδ. κινητήρα', f.engine_code), el('label', {}, 'Καύσιμο', f.fuel), el('label', {}, 'kW', f.power_kw),
    el('label', {}, 'Από έτος', f.year_from), el('label', {}, 'Έως', f.year_to), el('button', { type: 'submit' }, 'Αποθήκευση')));
}
function partGroup(g, edit, reload, toCar) {
  const call = async (path, body, ok) => {
    try { await api(path, body); if (ok) toast(ok); reload(); } catch (e) { fail(e); }
  };
  const others = (c) => g.codes.filter((x) => x.id !== c.id);
  const rows = g.codes.map((c) => {
    const wh = c.warehouses.length > 1 ? el('div', { class: 'muted' }, c.warehouses.map((w) => `${w.warehouse} ${qty(w.stock)}`).join(' · ')) : null;
    return el('tr', { 'data-code': c.brand + ' ' + c.code, class: [c.matched === 'Y' ? 'matched' : '', c.replaced_by ? 'muted' : ''].join(' ').trim() || null },
      el('td', {}, c.brand), el('td', {}, el('strong', {}, c.code), c.kind === 'OE' ? el('span', { class: 'badge' }, 'OE') : null,
        c.replaced_by ? el('div', { class: 'muted' }, '→ αντικαταστάθηκε από ' + c.replaced_by_code) : null,
        c.note ? el('div', { class: 'muted' }, c.note) : null),
      el('td', { class: 'wrap' }, c.item_code ? el('a', { href: '#/item/' + encodeURIComponent(c.item_code) }, c.item_name) : el('span', { class: 'muted' }, '—')),
      el('td', { class: 'num' }, c.item_code ? money(c.price) : ''),
      el('td', { class: 'num' + (c.item_code && !(c.available > 0) ? ' bad' : '') }, c.item_code ? qty(c.available) : '', wh),
      edit ? el('td', { class: 'row' },
        el('button', { type: 'button', onclick: () => {
          const v = prompt(`Το είδος του καταστήματος για ${c.brand} ${c.code} (κωδικός ή barcode· κενό: κανένα)`, c.item_code || '');
          if (v !== null) call(`parts/codes/${c.id}/item`, { item: v.trim() || null });
        } }, 'Είδος'),
        others(c).length ? el('select', {
          'aria-label': 'Αντικαταστάθηκε από ' + c.code,
          onchange: (e) => call(`parts/codes/${c.id}/replace`, { by: e.target.value ? Number(e.target.value) : null }),
        }, el('option', { value: '' }, c.replaced_by ? 'δεν αντικαταστάθηκε' : 'αντικαταστάθηκε από…'),
        others(c).map((o) => el('option', { value: o.id, selected: o.id === c.replaced_by }, `${o.brand} ${o.code}`))) : null,
        el('button', { type: 'button', class: 'danger', 'aria-label': 'Αφαίρεση ' + c.code, onclick: () => { if (confirm(`Να φύγει ο κωδικός ${c.brand} ${c.code};`)) call(`parts/codes/${c.id}/delete`, {}); } }, '×'))
        : null);
  });
  const f = {
    brand: el('input', { name: 'brand', maxlength: 40, class: 'w8', placeholder: 'Μάρκα', required: true }),
    code: el('input', { name: 'code', maxlength: 40, placeholder: 'Κωδικός', required: true }),
    kind: el('select', { name: 'kind' }, Object.entries(PART_KIND).map(([k, v]) => el('option', { value: k, selected: k === 'AM' }, v))),
    item: el('input', { name: 'item', maxlength: 40, class: 'w11', placeholder: 'είδος μας (προαιρετικό)' }),
  };
  return el('section', { class: 'panel parts', 'data-group': g.id },
    el('div', { class: 'row' }, el('h2', { class: 'grow' }, g.name, el('span', { class: 'badge' }, g.in_stock ? `${g.in_stock} σε απόθεμα` : 'κανένα σε απόθεμα')),
      edit ? el('button', { type: 'button', onclick: () => {
        const v = prompt('Όνομα της ομάδας', g.name);
        if (v) call(`parts/${g.id}`, { name: v, note: g.note });
      } }, 'Μετονομασία') : null,
      edit ? el('button', { type: 'button', onclick: async () => {
        const v = prompt('Ένας κωδικός της άλλης ομάδας: οι κωδικοί της έρχονται σε αυτή');
        if (!v) return;
        try {
          const r = await api('parts?q=' + encodeURIComponent(v));
          const o = r.found === 'exact' ? r.groups.filter((x) => x.id !== g.id) : [];
          if (o.length !== 1) { toast(o.length ? 'Ο κωδικός είναι σε πολλές ομάδες' : 'Δεν βρέθηκε άλλη ομάδα με αυτόν τον κωδικό', true); return; }
          if (confirm(`Να έρθουν οι κωδικοί της «${o[0].name}» σε αυτή;`)) call(`parts/${g.id}/merge`, { from: o[0].id }, 'Συγχωνεύτηκαν');
        } catch (e) { fail(e); }
      } }, 'Συγχώνευση') : null,
      edit ? el('button', { type: 'button', class: 'danger', onclick: () => { if (confirm(`Να διαγραφεί η ομάδα «${g.name}» με όλους τους κωδικούς της;`)) call(`parts/${g.id}/delete`, {}, 'Διαγράφηκε'); } }, 'Διαγραφή') : null),
    g.note ? el('p', { class: 'muted' }, g.note) : null,
    table([['Μάρκα'], ['Κωδικός'], ['Είδος του καταστήματος'], ['Τιμή', 'num'], ['Διαθέσιμα', 'num'], edit ? [''] : null].filter(Boolean), rows),
    el('h3', {}, 'Ταιριάζει σε'),
    g.cars.length ? el('ul', { class: 'cars' }, g.cars.map((c) => el('li', { 'data-car': c.id },
      el('a', { href: '#/parts?car=' + c.id, onclick: (e) => { e.preventDefault(); toCar(c.id); } }, carName(c)),
      c.note ? el('span', { class: 'muted' }, ' · ' + c.note) : null,
      edit ? el('button', { type: 'button', class: 'danger', 'aria-label': 'Δεν ταιριάζει ' + carName(c), onclick: () => call(`parts/${g.id}/unfit`, { car: c.id }) }, '×') : null)))
      : el('p', { class: 'muted' }, 'κανένα όχημα ακόμα'),
    edit ? fitAdd(g, call) : null,
    edit ? el('form', {
      class: 'row',
      onsubmit: (e) => {
        e.preventDefault();
        call(`parts/${g.id}/codes`, { brand: f.brand.value.trim(), code: f.code.value.trim(), kind: f.kind.value, item: f.item.value.trim() || null }, 'Προστέθηκε');
      },
    }, el('label', {}, 'Μάρκα', f.brand), el('label', { class: 'grow' }, 'Κωδικός', f.code), el('label', {}, 'Είδος κωδικού', f.kind),
    el('label', {}, 'Είδος του καταστήματος', f.item), el('button', { type: 'submit' }, 'Προσθήκη κωδικού')) : null);
}
// a car this part fits: picked only when asked (each group would ask for the makes)
function fitAdd(g, call) {
  const d = el('details', { class: 'fit-add' }, el('summary', {}, 'Προσθήκη οχήματος'));
  d.addEventListener('toggle', () => {
    if (!d.open || d.querySelector('form')) return;
    const note = el('input', { name: 'fnote', maxlength: 200, class: 'w11', placeholder: 'σημείωση (π.χ. εμπρός)' });
    d.append(carPicker((c) => call(`parts/${g.id}/fit`, { car: c.id, note: note.value.trim() || null }, 'Προστέθηκε το όχημα'), 'Ταιριάζει',
      [el('label', {}, 'Σημείωση', note)]));
  });
  return d;
}
// the codes from a CSV (a list of a supplier): first what it would do, then done
const PART_IMPORT = { NEW_GROUP: 'νέα ομάδα', ADDED: 'προστέθηκε', CHANGED: 'άλλαξε', SAME: 'υπήρχε ήδη', CONFLICT: 'σε δύο ομάδες', ERROR: 'λάθος' };
function partImport(done) {
  const file = el('input', { type: 'file', name: 'csv', accept: '.csv,.txt,text/csv' });
  const res = el('div', { id: 'part-import-result' });
  let text = null;
  const run = async (apply) => {
    if (!text) { toast('Διάλεξε ένα αρχείο CSV', true); return; }
    let r;
    try { r = await api('parts/import', { csv: text, apply }); } catch (e) { fail(e); return; }
    const shown = r.rows.filter((x) => x.status !== 'SAME');
    res.replaceChildren(
      el('p', {}, `${apply ? 'Έγινε' : 'Θα γίνει'}: ${r.groups_new} νέες ομάδες, ${r.added} νέοι κωδικοί, ${r.changed} αλλαγές, ${r.same} ίδιοι`
        + (r.conflict || r.error ? ` · ${r.conflict} σε δύο ομάδες, ${r.error} με λάθος` : '') + ` (${r.lines} γραμμές).`),
      shown.length ? table([['Γραμμή', 'num'], ['Ομάδα'], ['Μάρκα'], ['Κωδικός'], ['Τι'], ['', 'wrap']], shown.slice(0, 300).map((x) => el('tr', { class: x.status === 'ERROR' || x.status === 'CONFLICT' ? 'expired' : null, 'data-status': x.status },
        el('td', { class: 'num' }, String(x.line)), el('td', { class: 'wrap' }, x.group || ''), el('td', {}, x.brand || ''), el('td', {}, x.code || ''),
        el('td', {}, PART_IMPORT[x.status] || x.status), el('td', { class: 'wrap' }, x.message || '')))) : null,
      shown.length > 300 ? el('p', { class: 'muted' }, `οι πρώτες 300 από ${shown.length}`) : null,
      !apply && (r.added || r.changed || r.groups_new) ? el('button', { class: 'primary', type: 'button', onclick: () => run(true) }, 'Εισαγωγή') : null);
    if (apply) { toast('Οι κωδικοί μπήκαν'); file.value = ''; text = null; done(); }
  };
  file.addEventListener('change', async () => {
    res.replaceChildren();
    text = file.files[0] ? await readText(file.files[0]) : null;
    if (text) run(false);
  });
  return el('section', { class: 'panel', id: 'part-import' }, el('h2', {}, 'Εισαγωγή κωδικών από CSV'),
    el('p', { class: 'muted' }, 'Ένας κωδικός ανά γραμμή, με στήλες «Ομάδα», «Μάρκα», «Κωδικός», και προαιρετικά «Είδος κωδικού» (OE ή AM), «Όνομα», «Είδος καταστήματος», «Σημείωση». Οι γραμμές με την ίδια «Ομάδα» είναι ένα ανταλλακτικό. '
      + 'Ή ζευγάρια, με στήλες «Μάρκα OE», «Κωδικός OE», «Μάρκα», «Κωδικός»: σε κάθε γραμμή ένας κωδικός OE και ένας συμβατός. Πρώτα δείχνει τι θα γίνει, και η «Εισαγωγή» το κάνει.'),
    el('label', {}, 'Αρχείο', file), res);
}
function partNew(code, done) {
  const f = {
    name: el('input', { name: 'gname', maxlength: 100, placeholder: 'π.χ. Τακάκια εμπρός', required: true }),
    brand: el('input', { name: 'gbrand', maxlength: 40, class: 'w8', placeholder: 'π.χ. VW', required: true }),
    code: el('input', { name: 'gcode', maxlength: 40, value: code, required: true }),
  };
  return el('section', { class: 'panel', id: 'part-new' }, el('h2', {}, 'Νέα ομάδα (ένα ανταλλακτικό)'),
    el('p', { class: 'muted' }, 'Ξεκινά με τον κωδικό του κατασκευαστή του αυτοκινήτου (OE). Μετά προσθέτεις τους συμβατούς κωδικούς των άλλων μαρκών.'),
    el('form', {
      class: 'row',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          const g = await api('parts', { name: f.name.value.trim() });
          try {
            await api(`parts/${g.id}/codes`, { brand: f.brand.value.trim(), code: f.code.value.trim(), kind: 'OE' });
          } catch (x) {
            await api(`parts/${g.id}/delete`, {});
            throw x;
          }
          done(f.code.value.trim());
        } catch (x) { fail(x); }
      },
    }, el('label', { class: 'grow' }, 'Όνομα', f.name), el('label', {}, 'Μάρκα', f.brand), el('label', {}, 'Κωδικός OE', f.code),
    el('button', { class: 'primary', type: 'submit' }, 'Δημιουργία')));
}

// -- the labels: A4 sheets of stickers (3 x 8 or 3 x 7), each the name, the price, the barcode (its
// EAN-13, else its code in Code 128) and a QR of the address of the item in these pages ---------------
const SHEETS = {
  '3x8': { cols: 3, rows: 8, w: 70, h: 37, name: '3 × 8 (70 × 37 mm)' },
  '3x7': { cols: 3, rows: 7, w: 70, h: 42.3, name: '3 × 7 (70 × 42,3 mm)' },
};
function store(key, fallback) {
  try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch (e) { return fallback; }
}
function keep(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* a private window */ }
}
let labelList = store('mm.labels', []);          // [{ code, barcode, name, price, unit, promo_text, promo_price, promo_to, n }]
const LABEL_KEYS = ['code', 'barcode', 'name', 'price', 'unit', 'promo_text', 'promo_price', 'promo_to'];
function labelAdd(x, n) {
  const have = labelList.find((l) => l.code === x.code);
  if (have) have.n += n;
  else labelList.push({ ...Object.fromEntries(LABEL_KEYS.map((k) => [k, x[k] === undefined ? null : x[k]])), n });
  keep('mm.labels', labelList);
}
// the labels as the items are now (MM_SHELF: their price, their promotion), before they are printed
// (true: something changed, to be drawn again)
async function labelsFresh() {
  if (!labelList.length) return false;
  const r = await api('labels?codes=' + encodeURIComponent(labelList.map((x) => x.code).join(',')));
  const by = Object.fromEntries(r.rows.map((x) => [x.code, x]));
  let changed = false;
  labelList.forEach((x) => {
    if (by[x.code]) LABEL_KEYS.forEach((k) => { if (x[k] !== by[x.code][k]) { x[k] = by[x.code][k]; changed = true; } });
  });
  keep('mm.labels', labelList);
  return changed;
}
const SHELF_REASON = { NEW: 'Νέο είδος', PRICE: 'Νέα τιμή', PROMO_START: 'Μπήκε σε προσφορά', PROMO_END: 'Τέλος προσφοράς', PROMO: 'Άλλη προσφορά' };
function label(x, opt) {
  const b = itemBars(x);
  const per = x.unit === 'KG' ? ' / κιλό' : '';
  const has = x.price !== null && x.price !== undefined;
  const promo = opt.price && has && x.promo_text
    ? el('div', { class: 'promo' }, x.promo_text + (x.promo_to ? ' έως ' + day(String(x.promo_to).slice(0, 10)).slice(0, 5) : '')) : null;
  const price = !opt.price || !has ? null
    : x.promo_price !== null && x.promo_price !== undefined
      ? el('div', { class: 'price' }, el('s', { class: 'was' }, money(x.price)), ' ' + money(x.promo_price) + ' €' + per)
      : el('div', { class: 'price' }, money(x.price) + ' €' + per);
  return el('div', { class: 'label' + (promo ? ' on-promo' : '') },
    el('div', { class: 'txt' }, el('div', { class: 'name' }, x.name), promo, price, el('div', { class: 'code' }, x.code)),
    el('div', { class: 'qr-box' }, qrSvg(opt.base.replace(/\/+$/, '') + '/web/#/item/' + encodeURIComponent(x.code))),
    el('div', { class: 'bc', 'data-kind': b.kind }, barsSvg(b.bars), el('div', { class: 'digits' }, b.text)));
}
function labelSheets(opt) {
  const s = SHEETS[opt.sheet];
  const per = s.cols * s.rows;
  const cells = new Array(Math.max(0, Math.min(per, opt.start) - 1)).fill(null);
  labelList.forEach((x) => { for (let k = 0; k < x.n; k += 1) cells.push(x); });
  const sheets = [];
  for (let i = 0; i < cells.length; i += per) {
    const page = el('div', { class: 'sheet sheet-' + opt.sheet });
    cells.slice(i, i + per).forEach((x) => page.append(x ? label(x, opt) : el('div', { class: 'label empty' })));
    sheets.push(page);
  }
  return sheets;
}
async function labelsPage() {
  const opt = { sheet: '3x8', start: 1, price: true, base: server || location.origin, ...store('mm.labelOpt', {}) };
  const q = el('input', { name: 'q', type: 'search', placeholder: 'περιγραφή, κωδικός ή barcode (Enter: σάρωση)', autocomplete: 'off' });
  const found = el('div');
  const chosen = el('div');
  const due = el('section', { class: 'panel', id: 'shelf-due' });
  const preview = el('div', { class: 'sheets' });
  const sheet = el('select', { name: 'sheet' }, Object.entries(SHEETS).map(([k, v]) => el('option', { value: k, selected: k === opt.sheet }, v.name)));
  const start = el('input', { name: 'start', type: 'number', min: '1', max: '24', value: opt.start, class: 'w6' });
  const price = el('input', { name: 'price', type: 'checkbox', checked: opt.price });
  const base = el('input', { name: 'base', value: opt.base, class: 'w-wide' });
  const redraw = () => {
    Object.assign(opt, { sheet: sheet.value, start: Math.max(1, Number(start.value) || 1), price: price.checked, base: base.value.trim() || location.origin });
    keep('mm.labelOpt', opt);
    const total = labelList.reduce((a, x) => a + x.n, 0);
    chosen.replaceChildren(labelList.length ? table([['Κωδικός'], ['Περιγραφή'], ['Τιμή', 'num'], ['Ετικέτες', 'num'], ['']],
      labelList.map((x) => {
        const n = el('input', { type: 'number', min: '0', value: x.n, class: 'w6', 'aria-label': 'Ετικέτες ' + x.code });
        n.addEventListener('change', () => {
          x.n = Math.max(0, Math.floor(Number(n.value) || 0));
          labelList = labelList.filter((y) => y.n > 0);
          keep('mm.labels', labelList);
          redraw();
        });
        const promo = x.promo_price !== null && x.promo_price !== undefined;
        return el('tr', {}, el('td', {}, x.code), el('td', { class: 'wrap' }, x.name),
          el('td', { class: 'num' }, money(promo ? x.promo_price : x.price) + (x.promo_text ? ' · ' + x.promo_text : '')), el('td', { class: 'num' }, n),
          el('td', { class: 'num' }, el('button', {
            type: 'button', class: 'danger', 'aria-label': 'Βγάλε ' + x.code,
            onclick: () => { labelList = labelList.filter((y) => y !== x); keep('mm.labels', labelList); redraw(); },
          }, '×')));
      })) : el('p', { class: 'muted' }, 'Καμία ετικέτα ακόμα: ψάξε ή σάρωσε είδη.'),
    el('p', { class: 'muted' }, `${total} ετικέτες`));
    doneBtn.disabled = !total;
    try {
      preview.replaceChildren(...labelSheets(opt));
    } catch (e) { fail(e); }
    printBtn.disabled = !total;
  };
  // (from the items: their promotion too, from the labels)
  const addFresh = async (xs) => {
    xs.forEach((x) => labelAdd(x, 1));
    redraw();
    try { if (await labelsFresh()) redraw(); } catch (e) { fail(e); }
  };
  const search = async () => {
    const v = q.value.trim();
    if (!v) { found.replaceChildren(); return; }
    try {
      const r = await api('items?limit=20&q=' + encodeURIComponent(v));
      found.replaceChildren(r.rows.length ? el('div', {},
        table([['Κωδικός'], ['Περιγραφή'], ['Τιμή', 'num'], ['']], r.rows.map((x) => el('tr', {},
          el('td', {}, x.code), el('td', { class: 'wrap' }, x.name), num(x.price),
          el('td', { class: 'num' }, el('button', { type: 'button', onclick: () => addFresh([x]) }, '+ 1'))))),
        el('div', { class: 'row' }, el('button', {
          type: 'button', onclick: () => addFresh(r.rows),
        }, `Όλα αυτά (${r.rows.length})`), r.total > r.rows.length ? el('span', { class: 'muted' }, `τα πρώτα 20 από ${r.total}`) : null))
        : el('p', { class: 'muted' }, 'Τίποτα.'));
    } catch (e) { fail(e); }
  };
  let timer;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 250); });
  q.addEventListener('keydown', async (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    const v = q.value.trim();
    if (!v) return;
    try {                                           // a scan: the item straight to the labels
      const x = await api('items/' + encodeURIComponent(v));
      q.value = '';
      found.replaceChildren();
      addFresh([x]);
    } catch (e) { search(); }
    q.focus();
  });
  [sheet, start, price, base].forEach((e) => e.addEventListener('change', redraw));
  const printBtn = el('button', { type: 'button', class: 'primary', onclick: () => window.print() }, 'Εκτύπωση');
  // the items whose label on the shelf is out of date: a new price, a promotion begun or ended, a new item
  const loadDue = async () => {
    let r;
    try { r = await api('labels'); } catch (e) { fail(e); return; }
    const was = (x) => (x.label_price === null || x.label_price === undefined ? '' : money(x.label_price)) + (x.label_promo_text ? ' · ' + x.label_promo_text : '');
    const now = (x) => money(x.promo_price !== null && x.promo_price !== undefined ? x.promo_price : x.price) + (x.promo_text ? ' · ' + x.promo_text : '');
    due.replaceChildren(el('h2', {}, `Για αλλαγή στο ράφι (${r.rows.length})`),
      r.rows.length ? el('div', {},
        el('p', { class: 'muted' }, 'Τα είδη που η ετικέτα τους στο ράφι δεν λέει πια σωστά: νέα τιμή, προσφορά που άρχισε ή τελείωσε, νέο είδος.'),
        table([['Κωδικός'], ['Περιγραφή'], ['Γιατί'], ['Η ετικέτα λέει', 'num hide-phone'], ['Τώρα', 'num'], ['']], r.rows.map((x) => el('tr', { 'data-code': x.code },
          el('td', {}, x.code), el('td', { class: 'wrap' }, x.name), el('td', {}, SHELF_REASON[x.reason] || x.reason),
          el('td', { class: 'num hide-phone' }, was(x)), el('td', { class: 'num' }, now(x)),
          el('td', { class: 'num' }, el('button', { type: 'button', onclick: () => { labelAdd(x, 1); redraw(); } }, '+ 1'))))),
        el('div', { class: 'row' }, el('button', {
          type: 'button', class: 'primary', onclick: () => { r.rows.forEach((x) => { if (!labelList.some((l) => l.code === x.code)) labelAdd(x, 1); }); redraw(); },
        }, 'Όλα στις ετικέτες')))
        : el('p', { class: 'muted' }, 'Όλες οι ετικέτες στο ράφι λένε σωστά.'));
  };
  const doneBtn = el('button', {
    type: 'button',
    hidden: !act('LABELS'),
    onclick: async () => {
      if (!confirm('Τυπώθηκαν και μπήκαν στο ράφι οι ετικέτες αυτών των ειδών;')) return;
      try {
        const r = await api('labels/printed', { codes: labelList.map((x) => x.code) });
        toast(`${r.printed} είδη: η ετικέτα τους λέει σωστά`);
        labelList = [];
        keep('mm.labels', labelList);
        redraw();
        loadDue();
      } catch (e) { fail(e); }
    },
  }, 'Τυπώθηκαν');
  show(el('div', { class: 'no-print' },
    el('h1', {}, 'Ετικέτες'),
    due,
    el('div', { class: 'panel row' }, el('label', { class: 'grow' }, 'Είδος', q), camera(q)), found,
    el('h2', {}, 'Για εκτύπωση'), chosen,
    el('div', { class: 'panel row' }, el('label', {}, 'Φύλλο A4', sheet), el('label', {}, 'Από την ετικέτα', start),
      el('label', { class: 'check' }, price, 'Τιμή'), el('label', {}, 'Διεύθυνση για το QR', base),
      printBtn, doneBtn, el('button', { type: 'button', onclick: () => { labelList = []; keep('mm.labels', labelList); redraw(); } }, 'Καθάρισε')),
    el('p', { class: 'muted' }, 'Στην εκτύπωση: μέγεθος A4, κλίμακα 100% (όχι «Προσαρμογή»), χωρίς περιθώρια, κεφαλίδες και υποσέλιδα. «Από την ετικέτα»: για φύλλο που έχει ήδη χρησιμοποιηθεί. «Τυπώθηκαν»: όταν μπουν στο ράφι, για να φύγουν από τα «Για αλλαγή στο ράφι».')),
  preview);
  redraw();
  q.focus();
  loadDue();
  try { if (await labelsFresh()) redraw(); } catch (e) { fail(e); }
}

// -- the till (as the form MM_POS): a register, its Z, the receipt of the register (made at the first
// scan: Enter of a scanner), its lines, paid by cash (what was given: the change) or card --------------
let posReg = null;
try { posReg = localStorage.getItem('mm.register'); } catch (e) { posReg = null; }
async function posPage(params) {
  let regs;
  try { regs = (await api('pos')).rows; } catch (e) { fail(e); return; }
  if (!regs.length) { show(el('h1', {}, 'Ταμείο'), el('p', { class: 'muted' }, 'Κανένα ταμείο.')); return; }
  // (the register chosen last on this device, if the user may use it; else its own, else the first)
  if (!regs.some((r) => r.code === posReg)) posReg = (regs.find((r) => r.mine === 'Y') || regs[0]).code;
  const pick = el('select', {
    'aria-label': 'Ταμείο',
    onchange: () => {
      posReg = pick.value;
      try { localStorage.setItem('mm.register', posReg); } catch (e) { /* a private window */ }
      load();
    },
  }, regs.map((r) => el('option', { value: r.code, selected: r.code === posReg }, `${r.code} ${r.name}`)));
  const zText = el('span', { class: 'muted' });
  const whBox = el('span');
  let posWhs = [];
  try { posWhs = (await api('warehouses')).rows.filter((w) => w.active === 'Y'); } catch (e) { posWhs = []; }
  const zBox = el('div', { class: 'row' });
  const code = el('input', { name: 'code', autocomplete: 'off', placeholder: 'barcode, κωδικός, PLU ή serial' });
  const n = el('input', { name: 'qty', type: 'number', step: 'any', min: '0', value: '1', class: 'w6' });
  const total = el('p', { class: 'big total-due' });
  const orderText = el('span', { class: 'muted order-text' });
  const orders = el('div');
  const lines = el('div');
  const given = el('input', { name: 'given', type: 'number', step: '0.01', min: '0', class: 'w8' });
  const change = el('p', { class: 'big' });
  const last = el('div');
  const cust = el('div', { class: 'panel row cust' });
  // the buttons of the till (a cafe: coffees, juices, sweets without a barcode, #/tiles): the tabs of the
  // groups (and «Συχνά»: the most sold of the week), the tiles of one; a press, the item into the receipt
  // (the quantity of the scan, then 1 again: ×2 ×3 ×5 before it); off on this device if not wanted (kept)
  let tiles = { groups: [], frequent: [] };
  try { tiles = await api('pos/tiles'); } catch (e) { tiles = { groups: [], frequent: [] }; }
  const tileTabs = [...(tiles.frequent.length ? [{ id: 'F', name: '⭐ Συχνά', color: '#b8860b', tiles: tiles.frequent }] : []),
    ...tiles.groups.filter((g) => g.tiles.length)];
  let tileTab = store('mm.tileGroup', null);
  const tilesOn = el('input', { type: 'checkbox', name: 'tiles_on', checked: store('mm.tiles', true) !== false });
  const tilesBox = el('div', { class: 'panel tiles' });
  const optGroups = new Map((tiles.options || []).map((g) => [g.id, g]));
  const put = async (t, q, options) => {
    const r = await run('/item', { item_id: t.item_id, qty: q, options });
    if (r) {
      n.value = '1';
      change.textContent = '';
    }
    return r;
  };
  // an item with options (a coffee: sugar, milk, extras): a dialog, big buttons, the defaults chosen
  const press = (t) => {
    const mine = new Set(t.option_ids || []);          // (the options for its category)
    const groups = (t.option_groups || []).map((id) => optGroups.get(id)).filter(Boolean)
      .map((g) => ({ ...g, options: g.options.filter((o) => mine.has(o.id)) })).filter((g) => g.options.length);
    if (!groups.length) return put(t, Number(n.value || 1));
    return chooseOptions(t, groups, Number(n.value || 1), put);
  };
  const drawTiles = () => {
    if (!tileTabs.length) return;
    if (!tileTabs.some((g) => String(g.id) === String(tileTab))) tileTab = tileTabs[0].id;
    const g = tileTabs.find((x) => String(x.id) === String(tileTab));
    tilesBox.replaceChildren(
      el('div', { class: 'tile-tabs', role: 'tablist', 'aria-label': 'Ομάδες κουμπιών' }, tileTabs.map((x) => paint(el('button', {
        type: 'button', role: 'tab', class: 'tile-tab', 'aria-selected': String(x.id) === String(tileTab) ? 'true' : 'false',
        onclick: () => { tileTab = x.id; keep('mm.tileGroup', x.id); drawTiles(); },
      }, x.name), x.color))),
      el('div', { class: 'tile-grid', role: 'tabpanel' }, g.tiles.map((t) => paint(el('button', {
        type: 'button', class: 'tile', 'aria-label': `${t.name} ${money(t.price)} €`, onclick: () => press(t),
      }, el('span', { class: 'tile-name' }, t.name), el('span', { class: 'tile-price' }, money(t.price)),
      t.plu ? el('span', { class: 'tile-plu', title: 'Σύντομος κωδικός (PLU)' }, String(t.plu)) : null), g.color))),
      el('div', { class: 'row tile-qty' }, el('span', { class: 'muted' }, 'Ποσότητα πριν από το κουμπί:'),
        [2, 3, 5].map((k) => el('button', { type: 'button', onclick: () => { n.value = String(k); toast(`×${k} στο επόμενο κουμπί`); } }, '×' + k))));
  };
  drawTiles();
  tilesOn.addEventListener('change', () => { keep('mm.tiles', tilesOn.checked); if (st) draw(); });
  let st = null;
  let seq = 0;              // (an answer after a newer call, or of a register left: not drawn)
  const run = async (path, body) => {
    const reg = posReg;
    const mine = ++seq;
    try {
      const r = await api(`pos/${encodeURIComponent(reg)}${path}`, body);
      if (mine !== seq || reg !== posReg) return r;
      st = r;
      draw();
      return st;
    } catch (e) {
      fail(e);
      return null;
    } finally { code.focus(); }
  };
  const load = () => run('');
  // the pumps of the forecourt (if the shop has them): their fills into this receipt; off on this device (kept)
  const tp = tillPumps(run);
  const pumpsOn = el('input', { type: 'checkbox', name: 'pumps_on', checked: store('mm.pumps', true) !== false });
  pumpsOn.addEventListener('change', () => { keep('mm.pumps', pumpsOn.checked); if (st) draw(); });
  const draw = () => {
    const z = st.z;
    zText.textContent = z ? `Ζ ${z.z_no}, ανοιχτό από ${day(z.opened_at)} · ${z.docs} αποδείξεις · μετρητά ${money(z.cash)}, κάρτα ${money(z.card)} · στο συρτάρι ${money(z.drawer)}`
      : 'Κλειστό: «Άνοιγμα Ζ» για να ξεκινήσεις';
    // more than one warehouse: the one of the register (its sales from there); a manager changes it
    whBox.replaceChildren();
    if (posWhs.length > 1) {
      const sel = el('select', { name: 'register_warehouse', disabled: !act('POS', 'WAREHOUSE') || !!st.receipt, 'aria-label': 'Αποθήκη του ταμείου' },
        ...options(posWhs, 'id', (w) => `${w.code} ${w.name}`, st.warehouse_id));
      sel.addEventListener('change', async () => {
        if (await run('/warehouse', { warehouse_id: Number(sel.value) })) toast('Οι πωλήσεις του ταμείου από: ' + sel.selectedOptions[0].text);
      });
      whBox.append(el('label', {}, 'Αποθήκη', sel));
    }
    if (z) {
      const amount = el('input', { type: 'number', step: '0.01', placeholder: '+ μπαίνουν, − βγαίνουν', class: 'w11' });
      const note = el('input', { placeholder: 'αιτιολογία' });
      const prize = el('input', { type: 'number', step: '0.01', min: '0', name: 'prize', class: 'w6' });
      const ticket = el('input', { name: 'ticket', placeholder: 'barcode', autocomplete: 'off', class: 'w11' });
      zBox.replaceChildren(
        el('label', {}, 'Κίνηση συρταριού', amount), el('label', {}, 'Αιτιολογία', note),
        el('button', { type: 'button', onclick: () => run('/cash', { amount: Number(amount.value), note: note.value.trim() }) }, 'Καταχώριση κίνησης'),
        // a prize of a scratch ticket: out of the drawer (its barcode, if scanned: in the note)
        el('label', {}, 'Κέρδος σκρατς €', prize), el('label', {}, 'Δελτίο (προαιρετικά)', ticket),
        el('button', {
          type: 'button',
          onclick: async () => {
            if (!(Number(prize.value) > 0)) { toast('Το κέρδος: ένα ποσό', true); return; }
            if (await run('/prize', { amount: Number(prize.value), ticket: ticket.value.trim() || null })) toast('Κέρδος σκρατς ' + money(Number(prize.value)) + ' από το συρτάρι');
          },
        }, 'Πληρωμή κέρδους'),
        el('button', {
          type: 'button',
          class: 'danger',
          onclick: async () => {
            if (!confirm(`Κλείσιμο του Ζ ${z.z_no};`)) return;
            const r = await run('/close', {});
            if (r && r.closed) toast(`Ζ ${r.closed.z_no} έκλεισε: σύνολο ${money(r.closed.total)}, μετρητά ${money(r.closed.cash)}, κάρτα ${money(r.closed.card)}`);
            if (r && r.closed && may('DAY') && confirm('Να ανοίξει η σύνοψη της ημέρας;')) location.hash = '#/day';
          },
        }, 'Κλείσιμο Ζ'));
    } else {
      const cash = el('input', { type: 'number', step: '0.01', min: '0', value: '0', class: 'w8' });
      zBox.replaceChildren(el('label', {}, 'Αρχικό ταμείο', cash),
        act('POS', 'OPEN_Z') ? el('button', { type: 'button', class: 'primary', onclick: () => run('/open', { cash: Number(cash.value || 0) }) }, 'Άνοιγμα Ζ') : null);
    }
    scan.hidden = !z;
    tilesBox.hidden = !z || !tileTabs.length || !tilesOn.checked;
    tp.show(!!z && pumpsOn.checked);
    pay.hidden = !st.receipt;
    const r = st.receipt;
    drawCustomer(r);
    total.textContent = 'Σύνολο: ' + money(r ? r.total : 0)
      + (r && r.deposit > 0 ? ` · προκαταβολή ${money(r.deposit)} · πληρωτέο ${money(r.due)}` : '');
    orderText.textContent = r && r.order_id ? `Παραγγελία ${r.order_id}` : '';
    orders.replaceChildren();
    lines.replaceChildren(r && r.lines.length ? table([['#'], ['Είδος'], ['Ποσότητα', 'num'], ['Τιμή', 'num'], ['Ποσό', 'num'], ['']],
      r.lines.map((x) => {
        const setQ = (q) => run(`/lines/${x.id}`, { qty: q });
        return el('tr', {}, el('td', {}, x.line_no),
          el('td', { class: 'wrap' }, `${x.code} ${x.name}`, x.options ? el('div', { class: 'line-options' }, x.options) : null,
            x.serials ? el('div', { class: 'muted' }, x.serials) : null, expiredNote(x)),
          num(x.qty, x.fill_id ? (v) => price3(v) + ' L' : qty), num(x.price, x.fill_id ? price3 : money), num(x.total),
          el('td', { class: 'num' },
            x.serial_tracked === 'Y' || x.fill_id ? null : el('button', { type: 'button', 'aria-label': 'Μία λιγότερη', disabled: x.qty <= 1, onclick: () => setQ(x.qty - 1) }, '−'),
            x.serial_tracked === 'Y' || x.fill_id ? null : el('button', { type: 'button', 'aria-label': 'Μία ακόμα', onclick: () => setQ(x.qty + 1) }, '+'),
            el('button', { type: 'button', class: 'danger', 'aria-label': 'Σβήσε τη γραμμή', onclick: () => setQ(0) }, '×')));
      })) : el('p', { class: 'muted' }, z ? 'Σάρωσε το πρώτο είδος.' : ''));
    last.replaceChildren(st.last.length ? el('div', {}, el('h2', {}, 'Τελευταίες αποδείξεις'),
      table([['Αριθμός'], ['Πάγκος'], ['Ώρα'], ['Πληρωμή'], ['Ποσό', 'num'], ['']], st.last.map((x) => el('tr', {},
        el('td', {}, 'ΑΛΠ ' + x.doc_no + (x.status === 'C' ? ' (ακυρώθηκε)' : '')), el('td', {}, x.ticket_no ? '#' + x.ticket_no : ''),
        el('td', {}, day(x.created_at)), el('td', {}, x.payment === 'CARD' ? 'κάρτα' : 'μετρητά'), num(x.total),
        el('td', { class: 'num' }, el('button', { type: 'button', 'aria-label': 'Εκτύπωση ΑΛΠ ' + x.doc_no, onclick: () => printReceipt(posReg, x.id) }, '🖨'),
          x.ticket_no ? el('button', { type: 'button', 'aria-label': 'Χαρτάκι πάγκου #' + x.ticket_no, title: 'Χαρτάκι πάγκου', onclick: () => printReceipt(posReg, x.id, { only: 'ticket' }) }, '🎫') : null))))) : '');
  };
  const scan = el('form', {
    class: 'panel row scan',
    onsubmit: async (ev) => {
      ev.preventDefault();
      const v = code.value.trim();
      if (!v) return;
      // the PLU of a button with options: its dialog
      const byPlu = /^\d{1,5}$/.test(v) && tileTabs.flatMap((g) => g.tiles).find((t) => String(t.plu) === String(Number(v)));
      if (byPlu && (byPlu.option_groups || []).length) {
        code.value = '';
        press(byPlu);
        return;
      }
      const r = await run('/scan', { code: v, qty: Number(n.value || 1) });
      if (r) {
        code.value = '';
        n.value = '1';
        change.textContent = '';
      } else code.select();
    },
  }, el('label', {}, 'Σάρωση (Enter)', code), camera(code), el('label', {}, 'Ποσότητα', n), el('button', { class: 'primary', type: 'submit' }, 'Βάλε'),
  el('button', { type: 'button', onclick: () => pickOrder() }, 'Παραγγελία'), orderText, total);
  // the customer of the receipt (its points): a scan of its card (here or in the scan above) or its phone;
  // a new one with a card; its points used as the discount of the receipt
  const drawCustomer = (r) => {
    cust.hidden = !st.z;
    const c = r && r.customer;
    const pts = st.points;
    if (!c) {
      const who = el('input', { name: 'customer', autocomplete: 'off', placeholder: 'κάρτα ή τηλέφωνο', class: 'w11' });
      const nm = el('input', { name: 'new_name', placeholder: 'ονοματεπώνυμο' });
      const ph = el('input', { name: 'new_phone', type: 'tel', placeholder: 'τηλέφωνο', class: 'w11' });
      cust.replaceChildren(
        el('form', { class: 'row', onsubmit: (ev) => { ev.preventDefault(); if (who.value.trim()) run('/customer', { code: who.value.trim() }); } },
          el('label', {}, 'Πελάτης με κάρτα', who), el('button', { type: 'submit' }, 'Πελάτης')),
        el('details', {}, el('summary', {}, 'Νέος πελάτης με κάρτα'),
          el('form', {
            class: 'row',
            onsubmit: async (ev) => {
              ev.preventDefault();
              const s2 = await run('/customer/new', { name: nm.value.trim(), phone: ph.value.trim() || null });
              if (s2 && s2.receipt && s2.receipt.customer) {
                const k = s2.receipt.customer;
                toast(`Νέα κάρτα ${k.card} για ${k.name}`);
                if (confirm('Εκτύπωση της κάρτας;')) printCard(k.name, k.card);
              }
            },
          }, el('label', { class: 'grow' }, 'Όνομα', nm), el('label', {}, 'Τηλέφωνο', ph), el('button', { type: 'submit' }, 'Νέα κάρτα'))));
      return;
    }
    const most = Math.min(c.points, Math.floor((r.total + (r.points_used > 0 ? r.disc_amount : 0)) / pts.value + 1e-9));
    const use = el('input', { name: 'points', type: 'number', min: '0', step: '1', class: 'w6', value: r.points_used || (most >= pts.min ? most : '') });
    cust.replaceChildren(...[                 // (replaceChildren writes a null as text: out first)
      el('div', { class: 'grow' }, el('strong', {}, c.name), ` · κάρτα ${c.card} · ${c.points} πόντοι`,
        el('div', { class: 'muted' }, `Με αυτή την απόδειξη: +${c.earn} πόντοι`
          + (r.points_used > 0 ? ` · εξαργύρωση ${r.points_used} πόντων = ${money(r.disc_amount)} €` : ''))),
      c.points >= pts.min ? el('label', {}, `Πόντοι (από ${pts.min})`, use) : null,
      c.points >= pts.min ? el('button', { type: 'button', onclick: () => run('/points', { points: Number(use.value || 0) }) }, 'Εξαργύρωση') : null,
      r.points_used > 0 ? el('button', { type: 'button', onclick: () => run('/points', { points: 0 }) }, 'Χωρίς πόντους') : null,
      el('button', { type: 'button', class: 'danger', 'aria-label': 'Χωρίς πελάτη', onclick: () => run('/customer', { code: '' }) }, '×'),
    ].filter(Boolean));
  };
  // an order into the receipt, all of it: the open ones of today and before, the ready ones first
  const loadOrder = async (id) => {
    const r = await run('/order', { id });
    if (r) toast(`Η παραγγελία ${id} μπήκε στην απόδειξη`);
  };
  const pickOrder = async () => {
    try {
      const r = await api('orders');
      const today = isoToday();
      const rows = r.rows.filter((x) => x.pickup_date <= today && !x.doc_id)
        .sort((x, y) => (y.ready_at ? 1 : 0) - (x.ready_at ? 1 : 0) || x.id - y.id);
      orders.replaceChildren(el('div', { class: 'panel' }, el('h2', {}, 'Παραγγελίες για σήμερα'),
        rows.length ? table([['#'], ['Όνομα'], ['Είδη', 'num'], ['Ποσό', 'num'], ['']], rows.map((x) => el('tr', {
          class: 'click', onclick: () => loadOrder(x.id),
        }, el('td', {}, x.id), el('td', { class: 'wrap' }, x.name + (x.customer ? ' · ' + x.customer : '')),
        num(x.lines, qty), num(x.total), el('td', {}, x.ready_at ? 'έτοιμη' : 'μαζεύεται'))))
          : el('p', { class: 'muted' }, 'Καμία ανοιχτή παραγγελία για σήμερα.'),
        el('button', { type: 'button', onclick: () => orders.replaceChildren() }, 'Κλείσε')));
    } catch (e) { fail(e); }
  };
  const payWith = async (how) => {
    const body = { payment: how };
    if (how === 'CASH' && given.value !== '') body.given = Number(given.value);
    const r = await run('/pay', body);
    if (r && r.paid) {
      given.value = '';
      const p = r.paid;
      const print = () => printReceipt(posReg, p.id, { given: p.given, change: p.change });
      change.replaceChildren(p.change !== null ? 'Ρέστα: ' + money(p.change) + ' ' : '',
        p.ticket_no ? el('span', { class: 'counter-no', title: 'Ο αριθμός του πελάτη στον πάγκο' }, '#' + p.ticket_no) : null,
        el('button', { type: 'button', class: 'print-btn', onclick: print }, 'Εκτύπωση απόδειξης'));
      toast(`Απόδειξη ${p.doc_no} καταχωρήθηκε: ${money(p.total)}` + (p.ticket_no ? ` · πάγκος #${p.ticket_no}` : ''));
      if (autoPrint.checked) print();
    }
  };
  const pay = el('div', { class: 'panel row' },
    el('label', {}, 'Δόθηκαν', given),
    el('button', { type: 'button', class: 'primary', onclick: () => payWith('CASH') }, 'Μετρητά (F9)'),
    el('button', { type: 'button', onclick: () => payWith('CARD') }, 'Κάρτα (F8)'),
    el('button', { type: 'button', class: 'danger', onclick: () => { if (confirm('Ακύρωση της απόδειξης;')) run('/void', {}); } }, 'Ακύρωση απόδειξης'));
  const keys = (ev) => {
    if (!document.body.contains(pay)) { document.removeEventListener('keydown', keys); return; }
    if (pay.hidden) return;
    if (ev.key === 'F9') { ev.preventDefault(); payWith('CASH'); }
    if (ev.key === 'F8') { ev.preventDefault(); payWith('CARD'); }
  };
  document.addEventListener('keydown', keys);
  // the print: by hand after each receipt, or by itself (kept in this browser); the header and the footer
  // of the receipts (a manager)
  const autoPrint = el('input', { type: 'checkbox', name: 'autoprint', checked: !!store('mm.autoprint', false) });
  autoPrint.addEventListener('change', () => keep('mm.autoprint', autoPrint.checked));
  const setup = act('POS', 'SETTINGS') ? el('details', { class: 'receipt-setup' }, el('summary', {}, 'Επικεφαλίδα και υποσέλιδο της απόδειξης')) : null;
  if (setup) {
    const head = el('textarea', { name: 'header', rows: 4, maxlength: 400, placeholder: 'π.χ. MINI MARKET Ο ΓΙΑΝΝΗΣ\nΑγ. Νικολάου 10, Πάτρα\nΑΦΜ 123456789 ΔΟΥ Α΄ Πατρών' });
    const foot = el('textarea', { name: 'footer', rows: 2, maxlength: 400, placeholder: 'π.χ. Ευχαριστούμε!' });
    setup.addEventListener('toggle', async () => {
      if (!setup.open || setup.dataset.loaded) return;
      try {
        const r = await api('pos/settings');
        head.value = r.header || '';
        foot.value = r.footer || '';
        setup.dataset.loaded = '1';
      } catch (e) { fail(e); }
    });
    setup.append(el('div', { class: 'row' }, el('label', { class: 'grow' }, 'Επικεφαλίδα', head), el('label', { class: 'grow' }, 'Υποσέλιδο', foot),
      el('button', {
        type: 'button',
        onclick: async () => {
          try { await api('pos/settings', { header: head.value.trim() || null, footer: foot.value.trim() || null }); toast('Αποθηκεύτηκε'); } catch (e) { fail(e); }
        },
      }, 'Αποθήκευση')));
  }
  show(el('h1', {}, 'Ταμείο'), el('div', { class: 'panel' }, el('div', { class: 'row' }, el('label', {}, 'Ταμείο', pick), whBox, zText), zBox),
    scan, tilesBox, tp.box, cust, orders, lines, pay, change, el('label', { class: 'check' }, autoPrint, 'Εκτύπωση απόδειξης αυτόματα'),
    tileTabs.length ? el('label', { class: 'check' }, tilesOn, 'Κουμπιά (καφέ, χυμοί, γλυκά) σε αυτή τη συσκευή') : null,
    el('label', { class: 'check', id: 'pumps-on' }, pumpsOn, 'Αντλίες καυσίμων σε αυτή τη συσκευή'), last, setup);
  await load();
  tp.poll();
  if (params && params.get('order') && st && st.z) loadOrder(Number(params.get('order')));
}

// -- the fuels (MM_FUELS, /api/fuel): the pumps of the forecourt on the till and on the page «Καύσιμα» ----------
// The pumps are simulated (no controller of real pumps): «▶» is a car at the pump, its nozzle lifted (a preset
// in euros or litres, or none: it fills up), the litres and the euros run as it flows; then the fill waits to
// be paid: a press puts it into the receipt (its litres at its price per litre), «Φυγή» writes it off (the car
// left, with a note). A pump flows one car at a time and keeps two to be paid at most.
const nf3f = new Intl.NumberFormat('el-GR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const price3 = (v) => (v === null || v === undefined ? '' : nf3f.format(v));      // 1,789 (€/L), 16,769 (L)
// a style set through the DOM (the Content-Security-Policy of the pages refuses style="..." in the HTML)
function styled(e, props) {
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('--')) e.style.setProperty(k, v);
    else e.style[k] = v;
  }
  return e;
}
const swatch = (color) => styled(el('span', { class: 'swatch' }), { background: color });
const litres0 = (v) => (v === null || v === undefined ? '' : nf0.format(v));       // 20.063 (L of a tank)

// a pump as a card: its number, what flows now (live), what is to be paid; ops (the till): start, stop, pay, off
function pumpCard(pm, ops) {
  const card = el('div', { class: 'pump pump-' + pm.state + (pm.active === 'Y' ? '' : ' off'), 'data-pump': pm.pump_no });
  const head = el('div', { class: 'pump-head' }, el('strong', { class: 'pump-no' }, String(pm.pump_no)),
    el('span', { class: 'muted' }, pm.name || ''),
    el('span', { class: 'pump-state' }, pm.active !== 'Y' ? 'εκτός' : pm.state === 'flowing' ? 'γεμίζει' : pm.state === 'due' ? 'για πληρωμή' : 'ελεύθερη'));
  card.append(head);
  const f = pm.flowing;
  if (f) {
    card.append(styled(el('div', { class: 'pump-flow' },
      el('div', { class: 'pump-fuel' }, f.fuel),
      el('div', { class: 'pump-amount' }, money(f.amount) + ' €'),
      el('div', { class: 'pump-litres' }, price3(f.litres) + ' L · ' + price3(f.price) + ' €/L'),
      f.preset_amount || f.preset_litres ? el('div', { class: 'muted' }, 'Προεπιλογή ' + (f.preset_amount ? money(f.preset_amount) + ' €' : price3(f.preset_litres) + ' L')) : null), { '--fuel': f.color }),
    ops ? el('button', { type: 'button', class: 'pump-stop', onclick: () => ops.stop(pm) }, '■ Τέλος') : null);
  }
  for (const d of pm.due) {
    card.append(styled(el('div', { class: 'pump-bill' },
      ops && d.state === 'D' ? el('button', {
        type: 'button', class: 'pump-pay', 'data-fill': d.id, onclick: () => ops.pay(d),
        'aria-label': `Αντλία ${pm.pump_no}: ${d.fuel} ${price3(d.litres)} λίτρα, ${money(d.amount)} ευρώ, στην απόδειξη`,
      }, el('span', {}, d.fuel), el('strong', {}, money(d.amount) + ' €'), el('span', { class: 'muted' }, price3(d.litres) + ' L'))
        : el('div', { class: 'pump-pay is-in' }, el('span', {}, d.fuel), el('strong', {}, money(d.amount) + ' €'),
          el('span', { class: 'muted' }, d.state === 'R' ? 'στην απόδειξη' : price3(d.litres) + ' L')),
      ops && d.state === 'D' ? el('button', { type: 'button', class: 'danger pump-off', title: 'Έφυγε χωρίς να πληρώσει', onclick: () => ops.off(d, pm) }, 'Φυγή') : null), { '--fuel': d.color }));
  }
  if (ops && pm.active === 'Y' && !f && pm.due.length < 2 && pm.nozzles.length) {
    const noz = el('select', { name: 'nozzle', 'aria-label': `Αντλία ${pm.pump_no}: καύσιμο` },
      pm.nozzles.map((z) => el('option', { value: z.nozzle_no }, `${z.fuel} ${price3(z.price)}`)));
    const pre = el('input', { name: 'preset', type: 'number', min: '0', step: '0.01', placeholder: '€ (όλο)', class: 'w6', 'aria-label': `Αντλία ${pm.pump_no}: προεπιλογή ευρώ` });
    card.append(el('div', { class: 'row pump-start' }, pm.nozzles.length > 1 ? noz : null, pre,
      el('button', {
        type: 'button', class: 'primary', title: 'Ένα αυτοκίνητο στην αντλία (προσομοίωση)',
        onclick: () => ops.start(pm, Number(pm.nozzles.length > 1 ? noz.value : pm.nozzles[0].nozzle_no), pre.value ? Number(pre.value) : null),
      }, '▶')));
  }
  return card;
}

// the pumps on the till: asked every second while a car fills, else every 3; gone with the page. payKey: where
// the choice "a fill that ends: into the receipt by itself" is kept (payOn: its default)
function tillPumps(runPos, onTanks, payKey = 'mm.pumpsPayPos', payOn = false) {
  const mayPump = act('POS') || act('PUMPS');
  const box = el('div', { class: 'panel pumps', hidden: true });
  const auto = el('input', { type: 'checkbox', name: 'pumps_auto', checked: !!store('mm.pumpsAuto', false) });
  auto.addEventListener('change', () => keep('mm.pumpsAuto', auto.checked));
  const autoPay = el('input', { type: 'checkbox', name: 'pumps_pay', checked: !!store(payKey, payOn) });
  autoPay.addEventListener('change', () => { keep(payKey, autoPay.checked); if (autoPay.checked) { tried.clear(); poll(); } });
  const tried = new Set();                                         // (a fill tried once: an error is not repeated)
  let pumps = [];
  let timer = null;
  let shown = false;
  let lastAuto = 0;
  const call = async (path, body) => {
    try {
      const r = await api('fuel/' + path, body);
      if (r.pumps) { pumps = r.pumps; draw(); }
      return r;
    } catch (e) { fail(e); return null; }
  };
  const ops = {
    start: (pm, nozzle, amount) => call(`pumps/${pm.id}/start`, { nozzle_no: nozzle, amount }),
    stop: (pm) => call(`pumps/${pm.id}/stop`, {}),
    pay: async (d, later) => {
      const r = await runPos('/fuel', { fill_id: d.id });
      if (r) { toast(`Αντλία ${d.pump_no || ''}: ${d.fuel} ${price3(d.litres)} L, ${money(d.amount)} € στην απόδειξη` + (onTanks ? ' του ταμείου ' + posReg : '')); if (!later) poll(); }
      return r;
    },
    off: async (d, pm) => {
      const note = prompt(`Αντλία ${pm.pump_no}: ${d.fuel} ${money(d.amount)} € χωρίς πληρωμή. Σημείωση (π.χ. αριθμός κυκλοφορίας):`);
      if (note && note.trim() && await call(`fills/${d.id}/off`, { note: note.trim() })) toast('Γράφτηκε ως φυγή', true);
    },
  };
  const draw = () => {
    box.replaceChildren(el('div', { class: 'row pumps-head' }, el('h2', {}, 'Αντλίες'),
      mayPump ? el('span', { class: 'row' }, el('label', { class: 'check' }, autoPay, 'Χρέωση αυτόματα στο ταμείο'),
        el('label', { class: 'check' }, auto, 'Αυτοκίνητα μόνα τους (προσομοίωση)')) : null),
    el('div', { class: 'pump-grid' }, pumps.map((pm) => pumpCard(pm, mayPump ? ops : null))));
  };
  // the simulation: now and then a car at a free pump (a random fuel; one in three with a preset)
  const autoCar = () => {
    if (!auto.checked || Date.now() - lastAuto < 6000) return;
    lastAuto = Date.now();
    const free = pumps.filter((p) => p.active === 'Y' && !p.flowing && p.due.length === 0 && p.nozzles.length);
    if (!free.length || Math.random() < 0.4) return;
    const pm = free[Math.floor(Math.random() * free.length)];
    const z = pm.nozzles[Math.floor(Math.random() * pm.nozzles.length)];
    const presets = [null, null, 20, 30, 50];
    ops.start(pm, z.nozzle_no, presets[Math.floor(Math.random() * presets.length)]);
  };
  // a fill that ended: into the receipt by itself (once; another screen may have taken it first)
  const payDue = async () => {
    if (!mayPump || !autoPay.checked) return 0;
    let n = 0;
    for (const pm of pumps) {
      for (const d of pm.due) {
        if (d.state !== 'D' || tried.has(d.id)) continue;
        tried.add(d.id);
        if (await ops.pay({ ...d, pump_no: pm.pump_no }, true)) n++;
      }
    }
    return n;
  };
  const poll = async () => {
    clearTimeout(timer);
    if (!document.body.contains(box) && shown) return;            // (the page left)
    try {
      const r = await api('fuel/pumps');
      pumps = r.pumps;
      if (onTanks) onTanks(r.tanks || []);
    } catch (e) { pumps = []; }
    shown = true;
    box.hidden = !pumps.length || box.dataset.off === '1';
    if (pumps.length) draw();
    const paid = await payDue();
    autoCar();
    if (document.body.contains(box)) timer = setTimeout(poll, paid ? 200 : pumps.some((p) => p.flowing) ? 1000 : 3000);
  };
  return { box, poll, count: () => pumps.length, show: (on) => { box.dataset.off = on ? '' : '1'; box.hidden = !on || !pumps.length; } };
}

// a tank as a card: the litres by the book against the capacity (a gauge, the red line at the minimum; low:
// under it), the last measurement, the pumps that draw from it
function tankCard(t) {
  return el('div', { class: 'tank' + (t.low === 'Y' ? ' low' : '') + (t.active === 'Y' ? '' : ' off'), 'data-tank': t.code },
    el('div', { class: 'row' }, el('strong', {}, t.code), el('span', {}, t.fuel), t.low === 'Y' ? el('span', { class: 'badge bad' }, 'χαμηλή') : null),
    el('div', { class: 'tank-body' },
      el('div', { class: 'gauge cyl', role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': t.capacity, 'aria-valuenow': t.book, 'aria-label': `${t.code}: ${t.book} από ${t.capacity} λίτρα` },
        styled(el('div', { class: 'gauge-fill' }), { height: Math.max(0, Math.min(100, t.pct)) + '%', '--fuel': t.color }),
        styled(el('div', { class: 'gauge-min', title: 'Ελάχιστο ' + litres0(t.min_level) + ' L' }), { bottom: Math.min(100, t.min_level * 100 / t.capacity) + '%' })),
      el('div', { class: 'tank-info' },
        el('div', {}, el('strong', { class: 'tank-book' }, litres0(t.book)), el('div', { class: 'muted' }, `από ${litres0(t.capacity)} L (${t.pct}%)`)),
        el('div', { class: 'muted' }, t.dip_at ? `Μέτρηση ${day(t.dip_at)}: ${litres0(t.dip_litres)} L` + (t.water_mm ? `, νερό ${t.water_mm} mm` : '') : 'Καμία μέτρηση'),
        el('div', { class: 'muted' }, t.nozzles ? 'Αντλία/ακροφύσιο: ' + t.nozzles : 'Χωρίς αντλία'))));
}

// the page of the pumps and the tanks (#/pumps, PUMPS): the forecourt on a screen of its own, live (as on the
// till: a car started, stopped, a drive-off); a fill to be paid into the receipt of the register chosen here;
// the tanks below, their litres falling as the pumps flow
async function pumpsPage() {
  let regs = [];
  try { regs = (await api('pos')).rows; } catch (e) { regs = []; }
  if (!regs.some((r) => r.code === posReg)) posReg = regs.length ? (regs.find((r) => r.mine === 'Y') || regs[0]).code : null;
  const pick = el('select', { name: 'pumps_register', 'aria-label': 'Ταμείο για την πληρωμή' },
    regs.map((r) => el('option', { value: r.code, selected: r.code === posReg }, `${r.code} ${r.name}` + (r.z_id ? '' : ' (κλειστό)'))));
  pick.addEventListener('change', () => {
    posReg = pick.value;
    try { localStorage.setItem('mm.register', posReg); } catch (e) { /* a private window */ }
  });
  const tanks = el('div', { class: 'tank-grid' });
  const tp = tillPumps(async (path, body) => {
    if (!pick.value) { toast('Κανένα ταμείο', true); return null; }
    try {
      return await api(`pos/${encodeURIComponent(pick.value)}${path}`, body);
    } catch (e) { fail(e); return null; }
  }, (ts) => tanks.replaceChildren(...ts.map(tankCard)), 'mm.pumpsPay', true);
  tp.box.classList.add('pumps-page');
  show(el('h1', {}, 'Αντλίες και δεξαμενές'),
    el('div', { class: 'panel row' }, el('label', {}, 'Η πληρωμή στο ταμείο', pick),
      el('a', { href: '#/pos' }, 'Στο ταμείο'), may('FUEL') ? el('a', { href: '#/fuel' }, 'Καύσιμα: τιμές, παραλαβές, μετρήσεις') : null),
    tp.box, el('section', { class: 'panel', id: 'pumps-tanks' }, el('h2', {}, 'Δεξαμενές'), tanks));
  tp.show(true);
  await tp.poll();
  if (!tp.count()) tp.box.replaceWith(el('p', { class: 'panel muted' }, 'Καμία αντλία ακόμα (Καύσιμα → Ρυθμίσεις).'));
}

async function fuelPage(params) {
  let r;
  try { r = await api('fuel'); } catch (e) { fail(e); return; }
  const reload = () => fuelPage(params);
  const post = async (path, body, done) => {
    try { await api('fuel/' + path, body); toast(done || 'Αποθηκεύτηκε'); reload(); } catch (e) { fail(e); }
  };
  const tankOpts = (sel) => r.tanks.filter((t) => t.active === 'Y').map((t) => el('option', { value: t.id, selected: String(t.id) === String(sel) }, `${t.code} ${t.fuel}`));
  // the prices per litre (with the VAT)
  const prices = el('section', { class: 'panel' }, el('h2', {}, 'Τιμές ανά λίτρο'),
    r.fuels.length ? table([['Καύσιμο'], ['€/L με ΦΠΑ', 'num'], ['Από'], ['Απόθεμα L', 'num'], ['']], r.fuels.map((f) => {
      const v = el('input', { type: 'number', step: '0.001', min: '0', value: f.price, class: 'w8', name: 'price_' + f.code, 'aria-label': 'Νέα τιμή ' + f.name });
      return el('tr', { 'data-fuel': f.code }, el('td', {}, swatch(f.color), ' ', f.name, el('span', { class: 'muted' }, ' ' + f.code)),
        num(f.price, price3), el('td', {}, day(f.price_from)), num(f.stock, litres0),
        el('td', { class: 'num' }, act('FUEL', 'PRICE') ? el('span', { class: 'row' }, v, el('button', {
          type: 'button', onclick: () => post('prices', { item_id: f.item_id, price: Number(v.value) }, `${f.name}: ${price3(Number(v.value))} €/L`),
        }, 'Αλλαγή')) : null));
    })) : el('p', { class: 'muted' }, 'Κανένα καύσιμο ακόμα (Ρυθμίσεις, παρακάτω).'));
  // the tanks: the litres by the book against the capacity; low: under the minimum
  const tanks = el('section', { class: 'panel' }, el('h2', {}, 'Δεξαμενές'),
    el('div', { class: 'tank-grid' }, r.tanks.map(tankCard)));
  if (act('FUEL', 'STOCK') && r.tanks.length) {
    const dt = el('select', { name: 'del_tank' }, tankOpts());
    const dl = el('input', { name: 'del_litres', type: 'number', min: '1', step: '1', class: 'w8' });
    const dd = el('input', { name: 'del_doc', type: 'number', min: '1', step: '1', class: 'w8', placeholder: 'προαιρετικά' });
    const dn = el('input', { name: 'del_note', placeholder: 'π.χ. βυτίο, αριθμός δελτίου' });
    const mt = el('select', { name: 'dip_tank' }, tankOpts());
    const ml = el('input', { name: 'dip_litres', type: 'number', min: '0', step: '1', class: 'w8' });
    const mw = el('input', { name: 'dip_water', type: 'number', min: '0', step: '1', value: '0', class: 'w6' });
    const mn = el('input', { name: 'dip_note' });
    tanks.append(
      el('form', {
        class: 'row', id: 'fuel-delivery',
        onsubmit: (ev) => { ev.preventDefault(); post('deliveries', { tank_id: Number(dt.value), litres: Number(dl.value), doc_id: dd.value ? Number(dd.value) : null, note: dn.value.trim() || null }, 'Η παραλαβή καταχωρήθηκε'); },
      }, el('strong', {}, 'Παραλαβή'), el('label', {}, 'Δεξαμενή', dt), el('label', {}, 'Λίτρα', dl), el('label', {}, 'Δελτίο παραλαβής (id)', dd), el('label', { class: 'grow' }, 'Σημείωση', dn),
      el('button', { type: 'submit' }, 'Καταχώριση')),
      el('form', {
        class: 'row', id: 'fuel-dip',
        onsubmit: (ev) => { ev.preventDefault(); post('dips', { tank_id: Number(mt.value), litres: Number(ml.value), water_mm: Number(mw.value || 0), note: mn.value.trim() || null }, 'Η μέτρηση καταχωρήθηκε'); },
      }, el('strong', {}, 'Μέτρηση'), el('label', {}, 'Δεξαμενή', mt), el('label', {}, 'Λίτρα', ml), el('label', {}, 'Νερό mm', mw), el('label', { class: 'grow' }, 'Σημείωση', mn),
      el('button', { type: 'submit' }, 'Καταχώριση')),
      el('p', { class: 'muted' }, 'Η παραλαβή λέει σε ποια δεξαμενή μπήκαν τα λίτρα· το απόθεμα και το κόστος έρχονται από το δελτίο παραλαβής (Τιμολόγια).'));
  }
  // the pumps now (and their meters)
  const pumps = el('section', { class: 'panel' }, el('h2', {}, 'Αντλίες'),
    el('div', { class: 'pump-grid' }, r.pumps.map((pm) => pumpCard(pm, null))),
    r.pumps.length ? table([['Αντλία'], ['Ακροφύσιο', 'num'], ['Καύσιμο'], ['Δεξαμενή'], ['Μετρητής L', 'num']],
      r.pumps.flatMap((pm) => pm.nozzles.map((z) => el('tr', {}, el('td', {}, String(pm.pump_no)), num(z.nozzle_no, String),
        el('td', {}, z.fuel), el('td', {}, z.tank), num(z.totalizer, price3))))) : null);
  // the reconciliation, the sales of days, the moves: loaded when opened
  const rec = el('details', { class: 'panel', id: 'fuel-reconcile' }, el('summary', {}, el('strong', {}, 'Συμφωνία δεξαμενών (60 ημέρες)')));
  rec.addEventListener('toggle', async () => {
    if (!rec.open || rec.dataset.loaded) return;
    try {
      const x = await api('fuel/reconcile?days=60');
      rec.dataset.loaded = '1';
      rec.append(x.rows.length ? table([['Δεξαμενή'], ['Από'], ['Έως'], ['Αρχή', 'num'], ['Παραλαβές', 'num'], ['Αντλίες', 'num'],
        ['Βιβλία', 'num'], ['Μέτρηση', 'num'], ['Διαφορά', 'num'], ['% πωλήσεων', 'num']], x.rows.map((y) => el('tr', { 'data-tank': y.tank },
        el('td', {}, y.tank), el('td', {}, day(y.prev_at)), el('td', {}, day(y.at)), num(y.opening, litres0), num(y.delivered, litres0),
        num(y.sold, price3), num(y.expected, price3), num(y.measured, litres0), num(y.diff, price3), num(y.pct, (v) => (v === null ? '' : money(v) + '%'))))) : el('p', { class: 'muted' }, 'Χρειάζονται δύο μετρήσεις μιας δεξαμενής.'),
      el('p', { class: 'muted' }, 'Βιβλία: η προηγούμενη μέτρηση, συν τις παραλαβές, μείον ό,τι έδωσαν οι αντλίες της δεξαμενής. Διαφορά: η μέτρηση μείον τα βιβλία (μείον: λείπει καύσιμο).'));
    } catch (e) { fail(e); }
  });
  const from = el('input', { type: 'date', name: 'from', value: isoToday() });
  const to = el('input', { type: 'date', name: 'to', value: isoToday() });
  const repOut = el('div');
  const report = async () => {
    try {
      const x = await api(`fuel/report?from=${from.value}&to=${to.value}`);
      const t = x.fuels.reduce((a, f) => ({ l: a.l + f.litres, a: a.a + f.amount }), { l: 0, a: 0 });
      repOut.replaceChildren(table([['Καύσιμο'], ['Ανεφοδιασμοί', 'num'], ['Λίτρα', 'num'], ['Ποσό', 'num'], ['Πληρώθηκαν', 'num'], ['Για πληρωμή', 'num'], ['Φυγές', 'num']],
        [...x.fuels.map((f) => el('tr', {}, el('td', {}, swatch(f.color), ' ', f.fuel), num(f.fills, String), num(f.litres, price3), num(f.amount),
          num(f.paid), num(f.due), num(f.off_amount))),
        el('tr', { class: 'sum' }, el('td', {}, 'Σύνολο'), el('td'), num(t.l, price3), num(t.a), el('td'), el('td'), el('td'))]),
      el('h3', {}, 'Ανά ακροφύσιο'),
      table([['Αντλία'], ['Ακροφύσιο', 'num'], ['Καύσιμο'], ['Ανεφοδιασμοί', 'num'], ['Λίτρα', 'num'], ['Ποσό', 'num'], ['Μετρητής τώρα', 'num']],
        x.nozzles.map((z) => el('tr', {}, el('td', {}, String(z.pump_no)), num(z.nozzle_no, String), el('td', {}, z.fuel), num(z.fills, String), num(z.litres, price3), num(z.amount), num(z.totalizer, price3)))),
      x.offs.length ? el('div', {}, el('h3', {}, 'Φυγές χωρίς πληρωμή'), table([['Ώρα'], ['Αντλία'], ['Καύσιμο'], ['Λίτρα', 'num'], ['Ποσό', 'num'], ['Σημείωση']],
        x.offs.map((o) => el('tr', {}, el('td', {}, day(o.ended_at)), el('td', {}, String(o.pump_no)), el('td', {}, o.fuel), num(o.litres, price3), num(o.amount), el('td', { class: 'wrap' }, o.note))))) : null);
    } catch (e) { fail(e); }
  };
  const sales = el('section', { class: 'panel', id: 'fuel-report' }, el('h2', {}, 'Πωλήσεις αντλιών'),
    el('form', { class: 'row', onsubmit: (ev) => { ev.preventDefault(); report(); } }, el('label', {}, 'Από', from), el('label', {}, 'Έως', to), el('button', { type: 'submit' }, 'Εμφάνιση')), repOut);
  const moves = el('details', { class: 'panel' }, el('summary', {}, el('strong', {}, 'Παραλαβές, μετρήσεις και τιμές (30 ημέρες)')));
  moves.addEventListener('toggle', async () => {
    if (!moves.open || moves.dataset.loaded) return;
    try {
      const x = await api('fuel/moves?days=30');
      moves.dataset.loaded = '1';
      moves.append(el('h3', {}, 'Παραλαβές'), table([['Ώρα'], ['Δεξαμενή'], ['Λίτρα', 'num'], ['Δελτίο'], ['Σημείωση'], ['Από']],
        x.deliveries.map((v) => el('tr', {}, el('td', {}, day(v.at)), el('td', {}, `${v.tank} ${v.fuel}`), num(v.litres, litres0),
          el('td', {}, v.doc_id ? `${v.doc_type} ${v.doc_no}` + (v.supplier ? ' · ' + v.supplier : '') : ''), el('td', { class: 'wrap' }, v.note || ''), el('td', {}, v.by_user || '')))),
      el('h3', {}, 'Μετρήσεις'), table([['Ώρα'], ['Δεξαμενή'], ['Λίτρα', 'num'], ['Νερό mm', 'num'], ['Σημείωση'], ['Από']],
        x.dips.map((v) => el('tr', {}, el('td', {}, day(v.at)), el('td', {}, `${v.tank} ${v.fuel}`), num(v.litres, litres0), num(v.water_mm, String),
          el('td', { class: 'wrap' }, v.note || ''), el('td', {}, v.by_user || '')))),
      el('h3', {}, 'Αλλαγές τιμών'), table([['Από'], ['Καύσιμο'], ['€/L', 'num'], ['Από']],
        x.prices.map((v) => el('tr', {}, el('td', {}, day(v.from_at)), el('td', {}, v.fuel), num(v.price, price3), el('td', {}, v.by_user || '')))));
    } catch (e) { fail(e); }
  });
  // the settings: an item in litres a fuel, the tanks, the pumps and their nozzles
  let setup = null;
  if (act('FUEL', 'SETUP')) {
    const fi = el('input', { name: 'fuel_item', placeholder: 'κωδικός είδους σε L', class: 'w11' });
    const fp = el('input', { name: 'fuel_price', type: 'number', step: '0.001', min: '0', class: 'w8' });
    const fc = el('input', { name: 'fuel_color', type: 'color', value: '#2e7d32' });
    const tc = el('input', { name: 'tank_code', class: 'w6' });
    const tn = el('input', { name: 'tank_name' });
    const tf = el('select', { name: 'tank_fuel' }, r.fuels.map((f) => el('option', { value: f.item_id }, f.name)));
    const tcap = el('input', { name: 'tank_capacity', type: 'number', min: '1', step: '1', class: 'w8' });
    const tmin = el('input', { name: 'tank_min', type: 'number', min: '0', step: '1', value: '0', class: 'w8' });
    const pn = el('input', { name: 'pump_no', type: 'number', min: '1', max: '99', step: '1', class: 'w6',
      value: String(r.pumps.reduce((m, p) => Math.max(m, p.pump_no), 0) + 1) });
    const pname = el('input', { name: 'pump_name', placeholder: 'π.χ. Νησίδα 1' });
    setup = el('details', { class: 'panel', id: 'fuel-setup' }, el('summary', {}, el('strong', {}, 'Ρυθμίσεις: καύσιμα, δεξαμενές, αντλίες')),
      el('form', { class: 'row', onsubmit: (ev) => { ev.preventDefault(); post('fuels', { item: fi.value.trim(), price: Number(fp.value), color: fc.value }, 'Το είδος είναι καύσιμο'); } },
        el('strong', {}, 'Καύσιμο'), el('label', {}, 'Είδος (σε λίτρα)', fi), el('label', {}, '€/L', fp), el('label', {}, 'Χρώμα', fc), el('button', { type: 'submit' }, 'Αποθήκευση')),
      r.fuels.length ? el('form', {
        class: 'row',
        onsubmit: (ev) => { ev.preventDefault(); post('tanks', { code: tc.value.trim(), name: tn.value.trim(), item_id: Number(tf.value), capacity: Number(tcap.value), min_level: Number(tmin.value || 0) }, 'Νέα δεξαμενή'); },
      }, el('strong', {}, 'Νέα δεξαμενή'), el('label', {}, 'Κωδικός', tc), el('label', { class: 'grow' }, 'Όνομα', tn), el('label', {}, 'Καύσιμο', tf),
      el('label', {}, 'Χωρητικότητα L', tcap), el('label', {}, 'Ελάχιστο L', tmin), el('button', { type: 'submit' }, 'Αποθήκευση')) : null,
      r.tanks.length ? table([['Δεξαμενή'], ['Καύσιμο'], ['Χωρητικότητα', 'num'], ['Ελάχιστο', 'num'], ['']], r.tanks.map((t) => el('tr', {}, el('td', {}, `${t.code} ${t.name}`), el('td', {}, t.fuel),
        num(t.capacity, litres0), num(t.min_level, litres0),
        el('td', { class: 'num' }, el('button', {
          type: 'button',
          onclick: () => post('tanks', { id: t.id, code: t.code, name: t.name, item_id: t.item_id, capacity: t.capacity, min_level: t.min_level, active: t.active !== 'Y' }, t.active === 'Y' ? 'Ανενεργή' : 'Ενεργή'),
        }, t.active === 'Y' ? 'Απενεργοποίηση' : 'Ενεργοποίηση'))))) : null,
      el('form', { class: 'row', onsubmit: (ev) => { ev.preventDefault(); post('pumps', { pump_no: Number(pn.value), name: pname.value.trim() || null }, 'Νέα αντλία'); } },
        el('strong', {}, 'Νέα αντλία'), el('label', {}, 'Αριθμός', pn), el('label', { class: 'grow' }, 'Όνομα', pname), el('button', { type: 'submit' }, 'Αποθήκευση')),
      r.pumps.map((pm) => {
        const zno = el('input', { type: 'number', min: '1', max: '9', step: '1', class: 'w6', name: `nozzle_no_${pm.pump_no}`, value: String(pm.nozzles.reduce((m, z) => Math.max(m, z.nozzle_no), 0) + 1) });
        const zt = el('select', { name: `nozzle_tank_${pm.pump_no}` }, tankOpts());
        return el('div', { class: 'row pump-setup', 'data-pump': pm.pump_no }, el('strong', {}, `Αντλία ${pm.pump_no}`),
          pm.nozzles.map((z) => el('span', { class: 'chip' }, `${z.nozzle_no}: ${z.fuel} (${z.tank})`,
            el('button', { type: 'button', class: 'danger', 'aria-label': `Βγάλε το ακροφύσιο ${z.nozzle_no}`, onclick: () => post(`pumps/${pm.id}/nozzles`, { nozzle_no: z.nozzle_no, tank_id: null }, 'Το ακροφύσιο βγήκε') }, '×'))),
          el('label', {}, 'Ακροφύσιο', zno), el('label', {}, 'Από', zt),
          el('button', { type: 'button', onclick: () => post(`pumps/${pm.id}/nozzles`, { nozzle_no: Number(zno.value), tank_id: Number(zt.value) }, 'Το ακροφύσιο ορίστηκε') }, 'Ακροφύσιο'),
          el('button', { type: 'button', onclick: () => post('pumps', { id: pm.id, pump_no: pm.pump_no, name: pm.name, active: pm.active !== 'Y' }, pm.active === 'Y' ? 'Εκτός λειτουργίας' : 'Σε λειτουργία') },
            pm.active === 'Y' ? 'Εκτός λειτουργίας' : 'Σε λειτουργία'));
      }));
  }
  show(el('h1', {}, 'Καύσιμα'), prices, tanks, pumps, sales, rec, moves, setup);
  report();
}

// -- the options of an item at the till (a coffee: Ζάχαρη one of them, Γάλα, Έξτρα any): a modal dialog, a
// group a row of big buttons (aria-pressed), the defaults chosen; a group of one: a press chooses it (again:
// none, unless required); the quantity; the price with the extras; Enter or «Βάλε», Esc out
function chooseOptions(t, groups, q0, put) {
  const chosen = new Set();
  groups.forEach((g) => g.options.forEach((o) => { if (o.is_default === 'Y') chosen.add(o.id); }));
  const dlg = el('dialog', { class: 'options-dialog', 'aria-label': 'Επιλογές: ' + t.name });
  let q = q0 > 0 ? q0 : 1;
  const qText = el('span', { class: 'opt-qty', 'aria-live': 'polite' });
  const price = el('strong', { class: 'opt-price' });
  const msg = el('p', { class: 'opt-msg', role: 'alert' });
  const rows = groups.map((g) => {
    const btns = g.options.map((o) => el('button', {
      type: 'button', class: 'opt', 'data-id': o.id,
      onclick: () => {
        if (chosen.has(o.id)) {
          if (!(g.pick === 'O' && g.required === 'Y')) chosen.delete(o.id);
        } else {
          if (g.pick === 'O') g.options.forEach((x) => chosen.delete(x.id));
          chosen.add(o.id);
        }
        draw();
      },
    }, o.name, o.price > 0 ? el('span', { class: 'opt-extra' }, '+' + money(o.price)) : null));
    return { g, btns, row: el('fieldset', { class: 'opt-group' }, el('legend', {}, g.name, g.required === 'Y' ? ' *' : '',
      el('span', { class: 'muted' }, g.pick === 'M' ? ' (όσα θέλεις)' : ' (ένα)')), el('div', { class: 'opt-row' }, btns)) };
  });
  const draw = () => {
    let extra = 0;
    rows.forEach(({ g, btns }) => btns.forEach((b, k) => {
      const on = chosen.has(g.options[k].id);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (on) extra += g.options[k].price;
    }));
    qText.textContent = `× ${q}`;
    price.textContent = money((t.price + extra) * q) + ' €';
  };
  const close = () => { dlg.close(); dlg.remove(); };
  const ok = async () => {
    const missing = rows.find(({ g }) => g.required === 'Y' && !g.options.some((o) => chosen.has(o.id)));
    if (missing) { msg.textContent = 'Διάλεξε: ' + missing.g.name; return; }
    const ids = rows.flatMap(({ g }) => g.options.filter((o) => chosen.has(o.id)).map((o) => o.id));
    if (await put(t, q, ids)) close();
  };
  dlg.append(el('form', {
    method: 'dialog',
    onsubmit: (ev) => { ev.preventDefault(); ok(); },
  }, el('h2', {}, t.name, ' ', el('span', { class: 'muted' }, money(t.price) + ' €')),
  rows.map((r) => r.row), msg,
  el('div', { class: 'row opt-foot' },
    el('button', { type: 'button', 'aria-label': 'Μία λιγότερη', onclick: () => { if (q > 1) { q -= 1; draw(); } } }, '−'), qText,
    el('button', { type: 'button', 'aria-label': 'Μία ακόμα', onclick: () => { q += 1; draw(); } }, '+'),
    el('span', { class: 'grow' }), price,
    el('button', { type: 'button', onclick: close }, 'Άκυρο'),
    el('button', { type: 'submit', class: 'primary' }, 'Βάλε στην απόδειξη'))));
  dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); close(); });
  document.body.append(dlg);
  draw();
  dlg.showModal();
  dlg.querySelector('button[type=submit]').focus();
}

const UNIT_TEXT = { PCS: 'τεμ.', KG: 'kg', L: 'L' };

// a color of a group of buttons on an element (CSSOM: the CSP allows no style attribute)
function paint(e, color) {
  e.style.setProperty('--tile', color);
  return e;
}

// -- the buttons of the till: groups of buttons (a name, a color, an order, active), in each the items as
// tiles (an order, at the till as here); the short number of an item (PLU), typed at the till instead of
// a scan. An item without a barcode is made in «Είδη» and comes here by its code
async function tilesPage() {
  const out = el('div');
  const w = act('TILES');
  const canPlu = act('TILES', 'PLU');
  const name = el('input', { name: 'group_name', maxlength: 40, placeholder: 'π.χ. Καφέδες' });
  const color = el('input', { name: 'group_color', type: 'color', value: '#8b5a2b', class: 'color' });
  let draw = null;
  const call = async (path, body, said) => {
    try {
      draw(await api(path, body));
      if (said) toast(said);
      return true;
    } catch (e) { fail(e); return false; }
  };
  draw = (r) => { drawTiles(r); drawOptions(r); };
  // the materials of a recipe (a kit never assembled: each sale takes them, by FIFO) or of an option (signed:
  // more of a material, or less of one of the recipe, e.g. oat milk instead of the fresh); their cost by the
  // last price of each, and what is left of the price of the item
  const materials = (title, signed, find, rowsOf, set, price) => {
    const dlg = el('dialog', { class: 'options-dialog materials', 'aria-label': title });
    const body = el('div');
    const code = el('input', { name: 'material_code', placeholder: 'κωδικός ή barcode του υλικού', class: 'w11', 'aria-label': 'Υλικό' });
    const q = el('input', { name: 'material_qty', type: 'number', step: '0.001', class: 'w6', 'aria-label': 'Ποσότητα υλικού' });
    const close = () => { dlg.close(); dlg.remove(); };
    const perRecipe = el('input', { type: 'checkbox', name: 'material_per_recipe' });
    const change = async (c, v, pr) => {
      try {
        const r = await set(c, v, pr);
        draw(r);
        fill(rowsOf(find(r)) || []);
        return true;
      } catch (e) { fail(e); return false; }
    };
    const fill = (rows) => {
      const cost = rows.reduce((s, x) => s + (x.per_recipe === 'Y' ? 0 : x.qty * x.cost), 0);
      body.replaceChildren(rows.length ? table([['Υλικό'], ['Ποσότητα', 'num'], [''], ['Κόστος €', 'num'], ['']], rows.map((x) => {
        const inp = el('input', { type: 'number', step: '0.001', value: x.qty, class: 'w6', 'aria-label': 'Ποσότητα: ' + x.name });
        const rec = x.per_recipe === 'Y';
        inp.addEventListener('change', () => change(x.code, Number(inp.value || 0), rec));
        return el('tr', {}, el('td', { class: 'wrap' }, `${x.code} ${x.name}`), el('td', { class: 'num' }, inp),
          el('td', {}, rec ? '× της συνταγής' : UNIT_TEXT[x.unit] || x.unit),
          rec ? el('td', { class: 'num muted' }, 'όσο η συνταγή') : num(x.qty * x.cost),
          el('td', { class: 'num' }, el('button', { type: 'button', class: 'danger', 'aria-label': 'Έξω: ' + x.name, onclick: () => change(x.code, 0, rec) }, '×')));
      })) : el('p', { class: 'muted' }, signed ? 'Κανένα υλικό: η επιλογή δεν αλλάζει τη συνταγή.' : 'Καμία συνταγή: το είδος πουλιέται από το δικό του απόθεμα.'),
      el('p', {}, el('strong', {}, `Κόστος ${money(cost)} €`),
        price !== null && rows.length ? ` · μένουν ${money(price - cost)} € από τα ${money(price)} € (${Math.round((price - cost) / price * 100)}%)` : '',
        el('span', { class: 'muted' }, ' · με την τελευταία τιμή αγοράς κάθε υλικού')));
    };
    dlg.append(el('h2', {}, title),
      el('p', { class: 'muted' }, signed ? 'Περισσότερο από ένα υλικό (π.χ. 0,009 kg καφέ για ένα σφηνάκι) ή λιγότερο από ένα της συνταγής, με μείον (π.χ. −0,15 L φρέσκο γάλα όταν μπαίνει ρόφημα βρώμης). '
        + '«× της συνταγής»: όσο έχει η συνταγή του κάθε είδους από αυτό το υλικό, επί την ποσότητα (Διπλός: 1 δόση ακόμα, σε κάθε καφέ η δική του).'
        : 'Ό,τι φεύγει από την αποθήκη με κάθε πώληση (π.χ. 0,018 kg καφέ, 1 ποτήρι). Τα υλικά είναι κανονικά είδη, που αγοράζονται με δελτίο παραλαβής.'),
      body,
      el('form', {
        class: 'row',
        onsubmit: async (ev) => {
          ev.preventDefault();
          if (code.value.trim() && q.value !== '' && await change(code.value.trim(), Number(q.value), perRecipe.checked)) { code.value = ''; q.value = ''; code.focus(); }
        },
      }, el('label', { class: 'grow' }, 'Υλικό', code), camera(code), el('label', {}, 'Ποσότητα', q),
      signed ? el('label', { class: 'check', title: 'Η ποσότητα × όσο έχει η συνταγή του είδους από αυτό το υλικό (Διπλός: 1)' }, perRecipe, '× της συνταγής') : null,
      el('button', { type: 'submit' }, 'Βάλε')),
      el('div', { class: 'row opt-foot' }, el('span', { class: 'grow' }), el('button', { type: 'button', class: 'primary', onclick: close }, 'Κλείσιμο')));
    dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); close(); });
    document.body.append(dlg);
    api('tiles').then((r) => fill(rowsOf(find(r)) || [])).catch(fail);
    dlg.showModal();
    code.focus();
  };
  // the options: groups (one of them / any, required, active, the order), their options (a price with VAT,
  // the default of a group of one, active, the order); which items have which: in each tile above
  const opts = el('div');
  const oName = el('input', { name: 'optgroup_name', maxlength: 40, placeholder: 'π.χ. Ζάχαρη' });
  const oPick = el('select', { name: 'optgroup_pick', 'aria-label': 'Πόσες' }, el('option', { value: 'O' }, 'μία από αυτές'), el('option', { value: 'M' }, 'όσες θέλεις'));
  const oReq = el('input', { type: 'checkbox', name: 'optgroup_required' });
  const drawOptions = (r) => opts.replaceChildren(...(r.options || []).map((g, gi) => {
    const nm = el('input', { value: g.name, maxlength: 40, 'aria-label': 'Όνομα επιλογών ' + g.name, disabled: !w });
    const pk = el('select', { 'aria-label': 'Πόσες: ' + g.name, disabled: !w },
      el('option', { value: 'O', selected: g.pick === 'O' }, 'μία από αυτές'), el('option', { value: 'M', selected: g.pick === 'M' }, 'όσες θέλεις'));
    const rq = el('input', { type: 'checkbox', checked: g.required === 'Y', 'aria-label': 'Υποχρεωτική: ' + g.name, disabled: !w });
    const on = el('input', { type: 'checkbox', checked: g.active === 'Y', 'aria-label': 'Ενεργή: ' + g.name, disabled: !w });
    const newName = el('input', { name: 'option_name', maxlength: 40, placeholder: 'π.χ. Μέτριος', 'aria-label': 'Νέα επιλογή στο ' + g.name });
    const newPrice = el('input', { name: 'option_price', type: 'number', step: '0.01', min: '0', value: '0', class: 'w6', 'aria-label': 'Τιμή νέας επιλογής' });
    const newDef = el('input', { type: 'checkbox', name: 'option_default', 'aria-label': 'Προεπιλογή νέας επιλογής' });
    return el('section', { class: 'panel opt-admin' + (g.active === 'Y' ? '' : ' cancelled') },
      el('div', { class: 'row' }, el('label', { class: 'grow' }, 'Επιλογές', nm), el('label', {}, 'Πόσες', pk),
        el('label', { class: 'check' }, rq, 'Υποχρεωτική'), el('label', { class: 'check' }, on, 'Ενεργή'),
        w ? el('button', { type: 'button', onclick: () => call('tiles/options/' + g.id, { name: nm.value.trim(), pick: pk.value, required: rq.checked, active: on.checked }, 'Αποθηκεύτηκε') }, 'Αποθήκευση') : null,
        w ? el('button', { type: 'button', 'aria-label': 'Πιο πάνω: ' + g.name, disabled: gi === 0, onclick: () => call(`tiles/options/${g.id}/move`, { dir: -1 }) }, '↑') : null,
        w ? el('button', { type: 'button', 'aria-label': 'Πιο κάτω: ' + g.name, disabled: gi === r.options.length - 1, onclick: () => call(`tiles/options/${g.id}/move`, { dir: 1 }) }, '↓') : null,
        w ? el('button', { type: 'button', class: 'danger', onclick: () => { if (confirm(`Να φύγουν οι επιλογές «${g.name}»;`)) call(`tiles/options/${g.id}/delete`, {}, 'Έφυγαν'); } }, 'Διαγραφή') : null),
      (r.categories || []).length ? el('div', { class: 'row cat-row' }, el('span', { class: 'muted' }, 'Σε κατηγορίες (όλα τους τα είδη):'),
        r.categories.map((c) => el('label', { class: 'check' }, el('input', {
          type: 'checkbox', checked: (g.categories || []).includes(c.id), disabled: !w, 'aria-label': `${g.name} στην κατηγορία ${c.name}`,
          onchange: (ev) => call(`tiles/options/${g.id}/category`, { category_id: c.id, on: ev.target.checked },
            `${g.name}: ${ev.target.checked ? 'σε' : 'όχι σε'} ${c.name}`),
        }), c.name))) : null,
      g.options.length ? table([['Επιλογή'], ['Έξτρα €', 'num'], ['Προεπιλογή'], ['Ενεργή'], ['Μόνο για'], ['']], g.options.map((o, oi) => {
        const only = (o.categories || []);
        const onlyFor = el('details', { class: 'only-for' }, el('summary', {}, only.length
          ? (r.categories || []).filter((c) => only.includes(c.id)).map((c) => c.name).join(', ') : 'όλες'),
        (r.categories || []).map((c) => el('label', { class: 'check' }, el('input', {
          type: 'checkbox', checked: only.includes(c.id), disabled: !w, 'aria-label': `${o.name} μόνο για ${c.name}`,
          onchange: (ev) => call(`tiles/option/${o.id}/category`, { category_id: c.id, on: ev.target.checked },
            `${o.name}: ${ev.target.checked ? 'και για' : 'όχι για'} ${c.name}`),
        }), c.name)));
        const on2 = el('input', { value: o.name, maxlength: 40, 'aria-label': 'Όνομα: ' + o.name, disabled: !w });
        const pr = el('input', { type: 'number', step: '0.01', min: '0', value: o.price, class: 'w6', 'aria-label': 'Έξτρα: ' + o.name, disabled: !w });
        const df = el('input', { type: 'checkbox', checked: o.is_default === 'Y', 'aria-label': 'Προεπιλογή: ' + o.name, disabled: !w });
        const ac = el('input', { type: 'checkbox', checked: o.active === 'Y', 'aria-label': 'Ενεργή: ' + o.name, disabled: !w });
        return el('tr', { class: o.active === 'Y' ? null : 'cancelled' }, el('td', {}, on2), el('td', { class: 'num' }, pr), el('td', {}, df), el('td', {}, ac), el('td', {}, onlyFor),
          el('td', { class: 'num' }, w ? [
            el('button', { type: 'button', onclick: () => call('tiles/option/' + o.id, { name: on2.value.trim(), price: Number(pr.value || 0), default: df.checked, active: ac.checked }, 'Αποθηκεύτηκε: ' + on2.value.trim()) }, 'Αποθήκευση'),
            el('button', { type: 'button', 'aria-label': 'Πιο πάνω: ' + o.name, disabled: oi === 0, onclick: () => call(`tiles/option/${o.id}/move`, { dir: -1 }) }, '↑'),
            el('button', { type: 'button', 'aria-label': 'Πιο κάτω: ' + o.name, disabled: oi === g.options.length - 1, onclick: () => call(`tiles/option/${o.id}/move`, { dir: 1 }) }, '↓'),
            el('button', { type: 'button', class: 'danger', 'aria-label': 'Έξω: ' + o.name, onclick: () => call(`tiles/option/${o.id}/delete`, {}, 'Έξω: ' + o.name) }, '×'),
            el('button', {
              type: 'button', 'aria-label': 'Υλικά: ' + o.name,
              onclick: () => materials(`Υλικά της επιλογής: ${o.name}`, true, (x) => x.options.flatMap((gg) => gg.options).find((y) => y.id === o.id),
                (y) => y.components, (code, q, pr) => api(`tiles/option/${o.id}/component`, { component: code, qty: q, per_recipe: !!pr }), null),
            }, (o.components || []).length ? `Υλικά (${o.components.length})` : 'Υλικά')] : null));
      })) : el('p', { class: 'muted' }, 'Καμία επιλογή ακόμα.'),
      w ? el('form', {
        class: 'row',
        onsubmit: (ev) => {
          ev.preventDefault();
          if (newName.value.trim()) call(`tiles/options/${g.id}/add`, { name: newName.value.trim(), price: Number(newPrice.value || 0), default: newDef.checked }, 'Νέα επιλογή: ' + newName.value.trim());
        },
      }, el('label', { class: 'grow' }, 'Νέα επιλογή', newName), el('label', {}, 'Έξτρα €', newPrice), el('label', { class: 'check' }, newDef, 'Προεπιλογή'),
      el('button', { type: 'submit' }, 'Βάλε')) : null);
  }));
  const drawTiles = (r) => out.replaceChildren(...(r.groups.length ? r.groups.map((g, gi) => {
    const nm = el('input', { value: g.name, maxlength: 40, 'aria-label': 'Όνομα ομάδας ' + g.name, disabled: !w });
    const col = el('input', { type: 'color', value: g.color, class: 'color', 'aria-label': 'Χρώμα ' + g.name, disabled: !w });
    const on = el('input', { type: 'checkbox', checked: g.active === 'Y', 'aria-label': 'Ενεργή ' + g.name, disabled: !w });
    const code = el('input', { name: 'tile_code', placeholder: 'κωδικός, barcode ή PLU', class: 'w11', 'aria-label': 'Νέο κουμπί στην ομάδα ' + g.name });
    return el('section', { class: 'panel tile-group' + (g.active === 'Y' ? '' : ' cancelled') },
      el('div', { class: 'row' }, paint(el('span', { class: 'swatch' }), g.color),
        el('label', { class: 'grow' }, 'Ομάδα', nm), el('label', {}, 'Χρώμα', col), el('label', { class: 'check' }, on, 'Ενεργή'),
        w ? el('button', { type: 'button', onclick: () => call('tiles/groups/' + g.id, { name: nm.value.trim(), color: col.value, active: on.checked ? 'Y' : 'N' }, 'Αποθηκεύτηκε') }, 'Αποθήκευση') : null,
        w ? el('button', { type: 'button', 'aria-label': 'Πιο πάνω: ' + g.name, disabled: gi === 0, onclick: () => call(`tiles/groups/${g.id}/move`, { dir: -1 }) }, '↑') : null,
        w ? el('button', { type: 'button', 'aria-label': 'Πιο κάτω: ' + g.name, disabled: gi === r.groups.length - 1, onclick: () => call(`tiles/groups/${g.id}/move`, { dir: 1 }) }, '↓') : null,
        w ? el('button', {
          type: 'button', class: 'danger',
          onclick: () => { if (confirm(`Να φύγει η ομάδα «${g.name}» με τα κουμπιά της; (τα είδη μένουν)`)) call(`tiles/groups/${g.id}/delete`, {}, 'Η ομάδα έφυγε'); },
        }, 'Διαγραφή') : null),
      g.tiles.length ? el('div', { class: 'tile-grid edit' }, g.tiles.map((t, ti) => {
        const p = el('input', { type: 'number', min: 1, max: 99999, step: 1, class: 'w6', value: t.plu ?? '', 'aria-label': 'PLU ' + t.name, disabled: !canPlu });
        p.addEventListener('change', () => call('tiles/plu', { code: t.code, plu: p.value === '' ? null : Number(p.value) },
          p.value === '' ? 'Χωρίς PLU: ' + t.name : `PLU ${p.value}: ${t.name}`));
        const og = (r.options || []).length ? el('div', { class: 'tile-opts' }, r.options.map((o) => el('label', { class: 'check' },
          el('input', {
            type: 'checkbox', checked: (t.option_groups || []).includes(o.id), disabled: !w, 'aria-label': `${o.name}: ${t.name}`,
            onchange: (ev) => call('tiles/item-options', { code: t.code, group_id: o.id, on: ev.target.checked },
              (ev.target.checked ? 'Με ' : 'Χωρίς ') + o.name + ': ' + t.name),
          }), o.name, (t.category_groups || []).includes(o.id) ? el('span', { class: 'muted', title: 'Από την κατηγορία του είδους' }, ' ᶜ') : null))) : null;
        return paint(el('div', { class: 'tile' + (t.active === 'Y' ? '' : ' cancelled') },
          el('span', { class: 'tile-name' }, t.name), el('span', { class: 'tile-price' }, `${t.code} · ${money(t.price)} €`),
          el('label', { class: 'tile-plu-edit' }, 'PLU', p), og,
          el('button', {
            type: 'button', class: 'recipe-btn', 'aria-label': 'Συνταγή: ' + t.name,
            onclick: () => materials(`Συνταγή: ${t.name}`, false, (x) => x.groups.flatMap((gg) => gg.tiles).find((y) => y.code === t.code),
              (y) => y.recipe, (code, q) => api('tiles/recipe', { code: t.code, component: code, qty: q }), t.price),
          }, t.recipe && t.recipe.length ? `Συνταγή (${t.recipe.length}) · κόστος ${money(t.recipe_cost)}` : 'Συνταγή'),
          w ? el('div', { class: 'row tile-tools' },
            el('button', { type: 'button', 'aria-label': 'Πιο πριν: ' + t.name, disabled: ti === 0, onclick: () => call(`tiles/${t.id}/move`, { dir: -1 }) }, '←'),
            el('button', { type: 'button', 'aria-label': 'Πιο μετά: ' + t.name, disabled: ti === g.tiles.length - 1, onclick: () => call(`tiles/${t.id}/move`, { dir: 1 }) }, '→'),
            el('button', { type: 'button', class: 'danger', 'aria-label': 'Έξω: ' + t.name, onclick: () => call(`tiles/${t.id}/delete`, {}, 'Έξω: ' + t.name) }, '×')) : null), g.color);
      })) : el('p', { class: 'muted' }, 'Κανένα κουμπί ακόμα.'),
      w ? el('form', {
        class: 'row',
        onsubmit: (ev) => { ev.preventDefault(); if (code.value.trim()) call(`tiles/groups/${g.id}/tiles`, { code: code.value.trim() }, 'Μπήκε στην ομάδα ' + g.name); },
      }, el('label', {}, 'Νέο κουμπί', code), camera(code), el('button', { type: 'submit' }, 'Βάλε')) : null);
  }) : [el('p', { class: 'muted' }, 'Καμία ομάδα κουμπιών ακόμα: φτιάξε την πρώτη, π.χ. «Καφέδες».')]));
  show(el('h1', {}, 'Κουμπιά ταμείου'),
    el('p', { class: 'muted' }, 'Τα είδη χωρίς barcode (καφέδες, χυμοί, γλυκά) ως κουμπιά στο Ταμείο, σε ομάδες με χρώμα. Ένα είδος φτιάχνεται στα «Είδη» (χωρίς barcode) και μπαίνει εδώ με τον κωδικό του. '
      + 'Ο σύντομος κωδικός (PLU) γράφεται στη σάρωση του ταμείου αντί για barcode.'),
    w ? el('form', {
      class: 'panel row',
      onsubmit: async (ev) => {
        ev.preventDefault();
        const nmv = name.value.trim();
        if (nmv && await call('tiles/groups', { name: nmv, color: color.value }, 'Νέα ομάδα ' + nmv)) name.value = '';
      },
    }, el('label', { class: 'grow' }, 'Νέα ομάδα', name), el('label', {}, 'Χρώμα', color), el('button', { class: 'primary', type: 'submit' }, 'Νέα ομάδα')) : null,
    out,
    el('h2', {}, 'Επιλογές (ζάχαρη, γάλα, έξτρα)'),
    el('p', { class: 'muted' }, 'Στο Ταμείο, ένα κουμπί με επιλογές ανοίγει ένα παράθυρο: «μία από αυτές» (π.χ. σκέτος / μέτριος / γλυκός) ή «όσες θέλεις» (π.χ. έξτρα σφηνάκι, σιρόπι). '
      + 'Μια υποχρεωτική μπαίνει πάντα (η προεπιλογή, αν δεν διαλέξεις). Το έξτρα (με ΦΠΑ) μπαίνει στην τιμή της γραμμής. Ποιο είδος έχει ποιες: στα κουμπιά παραπάνω.'),
    w ? el('form', {
      class: 'panel row',
      onsubmit: (ev) => {
        ev.preventDefault();
        const v = oName.value.trim();
        if (v) call('tiles/options', { name: v, pick: oPick.value, required: oReq.checked }, 'Νέες επιλογές: ' + v).then((done) => { if (done) oName.value = ''; });
      },
    }, el('label', { class: 'grow' }, 'Νέα ομάδα επιλογών', oName), el('label', {}, 'Πόσες', oPick), el('label', { class: 'check' }, oReq, 'Υποχρεωτική'),
    el('button', { class: 'primary', type: 'submit' }, 'Νέες επιλογές')) : null,
    opts);
  try { draw(await api('tiles')); } catch (e) { fail(e); }
}

// -- the poster of the door: a QR of the page of the orders of the customers (/shop/), A4, printed
function posterPage() {
  const base = (server || location.origin).replace(/\/+$/, '');
  const url = base + '/shop/';
  const addr = el('input', { name: 'base', value: base, class: 'w-wide' });
  const box = el('div', { class: 'poster' });
  const draw = () => {
    const u = addr.value.trim().replace(/\/+$/, '') + '/shop/';
    box.replaceChildren(el('div', { class: 'poster-title' }, 'Παράγγειλε από το κινητό σου'),
      el('div', { class: 'poster-text' }, 'Σύνδεσε το κινητό στο WiFi του μαγαζιού και σκάναρε:'),
      qrSvg(u), el('div', { class: 'poster-url' }, u),
      el('div', { class: 'poster-text' }, 'Σε παίρνουμε τηλέφωνο για επιβεβαίωση και την ετοιμάζουμε για σήμερα.'));
  };
  addr.addEventListener('change', draw);
  show(el('div', { class: 'no-print' }, el('h1', {}, 'Αφίσα για τις παραγγελίες'),
    el('div', { class: 'panel row' }, el('label', {}, 'Η διεύθυνση που βλέπουν τα κινητά', addr),
      el('button', { type: 'button', class: 'primary', onclick: () => window.print() }, 'Εκτύπωση'),
      el('a', { href: url, target: '_blank', rel: 'noopener' }, 'Άνοιγμα της σελίδας'))), box);
  draw();
}

// -- the receipt on a printer of receipts (80 mm, its driver in Windows: the paper 80 mm wide): a page of
// its own size (a named @page: the A4 of the labels stays), what the till prints
const nfQty = new Intl.NumberFormat('el-GR', { maximumFractionDigits: 3 });
async function printReceipt(reg, id, extra = {}) {
  let r;
  try { r = await api(`${extra.base || 'pos'}/${encodeURIComponent(reg)}/receipt/${id}`); } catch (e) { fail(e); return; }
  const lines = (text) => String(text || '').split('\n').filter((x) => x.trim()).map((x) => el('div', {}, x));
  const pair = (a, b, cls) => el('div', { class: 'rc-pair' + (cls ? ' ' + cls : '') }, el('span', {}, a), el('span', {}, b));
  const box = el('div', { class: 'receipt', id: 'receipt' },
    el('div', { class: 'rc-head' }, lines(r.header)),
    el('div', { class: 'rc-title' }, 'ΑΠΟΔΕΙΞΗ ΛΙΑΝΙΚΗΣ ΠΩΛΗΣΗΣ'),
    pair('ΑΛΠ ' + r.doc_no, day(r.created_at)), pair('Ταμείο ' + r.register, r.z_no ? 'Ζ ' + r.z_no : ''),
    r.cashier ? pair('Ταμίας', r.cashier) : null,
    r.status === 'C' ? el('div', { class: 'rc-title' }, '*** ΑΚΥΡΩΘΗΚΕ ***') : null,
    el('hr'),
    r.ticket_no ? el('div', { class: 'rc-title' }, 'Αριθμός στον πάγκο: #' + r.ticket_no) : null,
    r.lines.map((x) => el('div', { class: 'rc-line' }, el('div', {}, x.name), x.options ? el('div', { class: 'rc-opt' }, x.options) : null,
      pair(`${nfQty.format(x.qty)} x ${money(x.price)}` + (x.discount > 0 ? ` -${nfQty.format(x.discount)}%` : ''), money(x.total) + ' ' + x.vat_code))),
    el('hr'),
    r.disc_amount > 0 ? pair('Έκπτωση' + (r.disc_reason ? ' (' + r.disc_reason + ')' : ''), '-' + money(r.disc_amount)) : null,
    pair('ΣΥΝΟΛΟ', money(r.total) + ' €', 'rc-total'),
    r.deposit > 0 ? [pair('Προκαταβολή', money(r.deposit)), pair('Πληρωτέο', money(r.due))] : null,
    pair(r.payment === 'CARD' ? 'Κάρτα' : 'Μετρητά', money(r.due)),
    extra.given !== undefined && extra.given !== null ? [pair('Δόθηκαν', money(extra.given)), pair('Ρέστα', money(extra.change))] : null,
    el('hr'),
    r.vat_rows.map((v) => pair(`ΦΠΑ ${v.vat_code} ${nfQty.format(v.vat_rate)}%`, `${money(v.net)} + ${money(v.vat)}`)),
    r.cards.length ? [el('hr'), r.cards.map((c) => el('div', { class: 'rc-card' }, el('div', {}, c.name), pair('Serial', c.serial),
      c.pin ? pair('PIN', c.pin, 'rc-pin') : null))] : null,
    r.card ? [el('hr'), el('div', {}, r.customer), pair('Κάρτα', r.card),
      r.points_used > 0 ? pair('Πόντοι που εξαργυρώθηκαν', '-' + r.points_used) : null,
      pair('Πόντοι από αυτή την αγορά', '+' + r.points_earned), pair('Πόντοι τώρα', String(r.points))] : null,
    el('div', { class: 'rc-foot' }, lines(r.footer)));
  // the ticket of the counter (a cafe): its number big, the time, what to make, with the options; under the
  // receipt after a cut, or alone (🎫)
  const bar = r.lines.filter((x) => x.counter === 'Y');
  if (r.ticket_no && bar.length && r.status === 'P') {
    const ticket = [el('div', { class: 'rc-no' }, '#' + r.ticket_no), el('div', { class: 'rc-head' }, day(r.created_at) + ' · ΑΛΠ ' + r.doc_no),
      el('hr'), bar.map((x) => el('div', { class: 'rc-make' }, el('div', {}, el('strong', {}, nfQty.format(x.qty) + ' × '), x.name),
        x.options ? el('div', { class: 'rc-opt' }, x.options) : null))];
    if (extra.only === 'ticket') box.replaceChildren(...ticket);
    else box.append(el('div', { class: 'rc-cut' }, '✂ - - - - - - - - - - - - - - - -'), ...ticket);
  }
  const old = $('#receipt');
  if (old) old.remove();
  document.body.append(box);
  // its length: as tall as it is (in mm, for the @page of the receipt; the CSSOM: the CSP allows it)
  const mm = Math.ceil(box.getBoundingClientRect().height * 25.4 / 96) + 12;
  const sheet = [...document.styleSheets].find((x) => (x.href || '').endsWith('app.css'));
  if (sheet) {
    for (let k = sheet.cssRules.length - 1; k >= 0; k -= 1) {
      if (sheet.cssRules[k].cssText.startsWith('@page receipt')) sheet.deleteRule(k);
    }
    sheet.insertRule(`@page receipt { size: 80mm ${mm}mm; margin: 0; }`, sheet.cssRules.length);
  }
  document.body.classList.remove('printing-doc', 'printing-card');   // (one before it, with no afterprint)
  document.body.classList.add('printing-receipt');
  const done = () => { document.body.classList.remove('printing-receipt'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

// -- a document of the office on A4 (an invoice, a delivery note ...): the shop (the header of the
// receipts), the partner, its lines, the VAT by rate, the totals; sent to myDATA: its MARK, UID and the QR
// of AADE. As the receipt: a box off the screen, alone on the page while printed
async function printDoc(d) {
  let shop = { header: '', footer: '' };
  try { shop = await api('pos/settings'); } catch (e) { /* the shop without a header */ }
  const lines = (text) => String(text || '').split('\n').filter((x) => x.trim()).map((x) => el('div', {}, x));
  const vat = {};
  d.lines.forEach((x) => {
    const k = String(x.vat_rate);
    vat[k] = vat[k] || { net: 0, vat: 0 };
    vat[k].net += x.net;
    vat[k].vat += x.vat;
  });
  const sent = d.mydata_state === 'S' && d.mydata_mark;
  const order = d.status === 'D' && d.doc_type === 'DPA';      // a draft delivery note of purchase: an order
  const box = el('div', { class: 'docprint', id: 'docprint' },
    el('div', { class: 'dp-head' }, el('div', { class: 'dp-shop' }, lines(shop.header)),
      el('div', { class: 'dp-title' }, el('div', { class: 'dp-type' }, order ? 'Παραγγελία προς προμηθευτή' : d.type_name),
        order ? null : el('div', {}, `${d.doc_type} ${d.doc_no || ''}`),
        el('div', {}, day(d.doc_date)), d.status === 'C' ? el('div', { class: 'dp-cancel' }, 'ΑΚΥΡΩΘΗΚΕ') : null)),
    d.doc_type === 'DAN' ? el('div', { class: 'dp-partner' }, el('div', { class: 'dp-label' }, 'Ανάλωση'),
      el('div', { class: 'dp-name' }, `Αποθήκη: ${d.warehouse} ${d.warehouse_name}`), el('div', {}, 'Αιτία: ' + REASONS[d.reason || 'USE']),
      el('div', {}, 'Στην τιμή κόστους κάθε παραλαβής (FIFO), χωρίς ΦΠΑ')) :
    d.side === 'T' ? el('div', { class: 'dp-partner' }, el('div', { class: 'dp-label' }, 'Ενδοδιακίνηση'),
      el('div', { class: 'dp-name' }, `Από: ${d.warehouse} ${d.warehouse_name}`), el('div', { class: 'dp-name' }, `Προς: ${d.to_warehouse} ${d.to_warehouse_name}`),
      el('div', {}, 'Στην τιμή κόστους κάθε παραλαβής (FIFO), χωρίς ΦΠΑ')) :
    el('div', { class: 'dp-partner' }, el('div', { class: 'dp-label' }, d.side === 'S' ? 'Πελάτης' : 'Προμηθευτής'),
      el('div', { class: 'dp-name' }, d.partner || ''), d.partner_afm ? el('div', {}, 'ΑΦΜ ' + d.partner_afm + (d.partner_doy ? ' · ΔΟΥ ' + d.partner_doy : '')) : null,
      d.partner_address ? el('div', {}, d.partner_address) : null,
      el('div', {}, 'Πληρωμή: ' + { CREDIT: 'επί πιστώσει', CASH: 'μετρητά', CARD: 'κάρτα' }[d.payment]),
      d.ref_text ? el('div', {}, 'Σχετικό: ' + d.ref_text) : null,
      d.notes_in.length ? el('div', {}, 'Δελτία: ' + d.notes_in.map(docText).join(', ')) : null),
    el('table', { class: 'dp-lines' }, el('thead', {}, el('tr', {}, ['#', 'Κωδικός', 'Περιγραφή', 'Ποσότητα', 'Τιμή', 'Έκπτ. %', 'ΦΠΑ %', 'Καθαρό']
      .map((h, k) => el('th', { class: k >= 3 ? 'num' : null }, h)))),
    el('tbody', {}, d.lines.map((x) => el('tr', {}, el('td', {}, x.line_no), el('td', {}, x.code),
      el('td', {}, x.name, x.serials ? el('div', { class: 'dp-small' }, x.serials) : null), el('td', { class: 'num' }, qty(x.qty)),
      el('td', { class: 'num' }, nf2.format(x.price)), el('td', { class: 'num' }, x.discount ? qty(x.discount) : ''),
      el('td', { class: 'num' }, qty(x.vat_rate)), el('td', { class: 'num' }, money(x.net)))))),
    el('div', { class: 'dp-foot' },
      el('div', { class: 'dp-mydata' }, sent ? [
        qrSvg(d.mydata_qr || ('MARK ' + d.mydata_mark)),
        el('div', {}, el('div', {}, 'MARK ' + d.mydata_mark), d.mydata_uid ? el('div', { class: 'dp-small' }, 'UID ' + d.mydata_uid) : null,
          el('div', { class: 'dp-small' }, 'Διαβιβάστηκε στο myDATA της ΑΑΔΕ'))] : null),
      el('table', { class: 'dp-sums' }, el('tbody', {},
        Object.entries(vat).map(([r, v]) => el('tr', {}, el('td', {}, `ΦΠΑ ${qty(Number(r))}%`), el('td', { class: 'num' }, money(v.net)), el('td', { class: 'num' }, money(v.vat)))),
        el('tr', { class: 'dp-total' }, el('td', {}, 'Καθαρό'), el('td'), el('td', { class: 'num' }, money(d.net))),
        el('tr', { class: 'dp-total' }, el('td', {}, 'ΦΠΑ'), el('td'), el('td', { class: 'num' }, money(d.vat))),
        el('tr', { class: 'dp-total dp-grand' }, el('td', {}, 'Σύνολο'), el('td'), el('td', { class: 'num' }, money(d.total) + ' €'))))),
    el('div', { class: 'dp-shop dp-footer' }, lines(shop.footer)));
  const old = $('#docprint');
  if (old) old.remove();
  document.body.append(box);
  document.body.classList.remove('printing-receipt', 'printing-card');   // (one before it, with no afterprint)
  document.body.classList.add('printing-doc');
  const done = () => { document.body.classList.remove('printing-doc'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

// -- the orders: written on a phone (a call, the shop), picked from the shelves, ready; at the till all
// of it at once (Ταμείο, «Παραγγελία»); a customer on credit: a delivery note (a manager) ----------
const ORDER_ST = { O: 'ανοιχτή', D: 'παραδόθηκε', C: 'ακυρώθηκε' };
// myDATA of a document (MM_DOC.MYDATA_STATE)
const MYDATA_ST = { '': 'δεν διαβιβάστηκε', Q: 'περιμένει διαβίβαση', S: 'διαβιβάστηκε', E: 'απέτυχε', X: 'ακυρώθηκε στο myDATA' };
async function ordersPage(params) {
  const all = params.get('all') === '1';
  const name = el('input', { name: 'name', required: true, autocomplete: 'off' });
  const phone = el('input', { name: 'phone', type: 'tel', required: true, autocomplete: 'off' });
  const date = el('input', { name: 'pickup_date', type: 'date', value: isoToday() });
  const notes = el('input', { name: 'notes', autocomplete: 'off' });
  const cust = el('select', { name: 'customer_id' }, el('option', { value: '' }, '—'));
  const out = el('div');
  if (may('CUSTOMERS')) {
    api('customers?limit=500').then((r) => r.rows.forEach((x) => cust.append(el('option', { value: x.id }, x.name))))
      .catch(fail);
    cust.addEventListener('change', async () => {
      if (!cust.value) return;
      try {
        const x = await api('customers/' + cust.value);
        if (!name.value) name.value = x.name;
        if (!phone.value && x.phone) phone.value = x.phone;
      } catch (e) { fail(e); }
    });
  }
  const form = el('form', {
    class: 'panel row',
    onsubmit: async (ev) => {
      ev.preventDefault();
      try {
        const o = await api('orders', {
          name: name.value.trim(), phone: phone.value.trim(), pickup_date: date.value || null,
          notes: notes.value.trim() || null, customer_id: cust.value ? Number(cust.value) : null,
        });
        location.hash = '#/order/' + o.id;
      } catch (e) { fail(e); }
    },
  }, el('label', {}, 'Όνομα', name), el('label', {}, 'Τηλέφωνο', phone), el('label', {}, 'Για', date),
  may('CUSTOMERS') ? el('label', {}, 'Πελάτης (χονδρική)', cust) : null, el('label', { class: 'grow' }, 'Σημείωση', notes),
  el('button', { class: 'primary', type: 'submit' }, 'Νέα παραγγελία'));
  try {
    const r = await api('orders' + (all ? '?status=all' : ''));
    out.replaceChildren(r.rows.length ? table([['#'], ['Όνομα'], ['Για'], ['Είδη', 'num'], ['Ποσό', 'num'], ['Κατάσταση'], ['Από', 'hide-phone']],
      r.rows.map((x) => el('tr', { class: 'click', onclick: () => { location.hash = '#/order/' + x.id; } },
        el('td', {}, x.id), el('td', { class: 'wrap' }, x.name + (x.customer ? ' · ' + x.customer : '')), el('td', {}, day(x.pickup_date)),
        num(x.lines, qty), num(x.total),
        el('td', {}, x.status === 'O' ? (x.doc_id ? 'στο ταμείο' : x.ready_at ? 'έτοιμη' : x.source === 'O' && !x.confirmed_at ? 'online · προς επιβεβαίωση' : 'μαζεύεται') : ORDER_ST[x.status],
          x.source === 'O' ? el('span', { class: 'badge' }, 'online') : null,
          x.delivery === 'Y' ? el('span', { class: 'badge', title: x.address }, 'παράδοση') : null),
        el('td', { class: 'hide-phone' }, x.created_by || ''))))
      : el('p', { class: 'muted' }, 'Καμία παραγγελία.'));
  } catch (e) { fail(e); }
  show(el('h1', {}, 'Παραγγελίες'), form,
    el('p', { class: 'row' }, el('a', { href: all ? '#/orders' : '#/orders?all=1' }, all ? 'Μόνο οι ανοιχτές' : 'Και οι παλιές (90 ημερών)'),
      el('a', { href: '#/poster' }, 'Αφίσα με QR για τις παραγγελίες των πελατών'),
      el('label', { class: 'check' }, el('input', {
        type: 'checkbox', name: 'sound', checked: soundOn(),
        onchange: (ev) => { try { localStorage.setItem('mm.sound', ev.target.checked ? 'on' : 'off'); } catch (e) { /* */ } if (ev.target.checked) { bellAudio(); bellSound(); } },
      }), '🔔 Ήχος για νέες online παραγγελίες')), out);
  name.focus();
}

async function orderPage(id) {
  const code = el('input', { name: 'code', autocomplete: 'off', placeholder: 'barcode, κωδικός ή περιγραφή' });
  const n = el('input', { name: 'qty', type: 'number', step: 'any', min: '0', value: '1', class: 'w6' });
  const found = el('div');
  const head = el('div', { class: 'panel' });
  const lines = el('div');
  const actions = el('div', { class: 'row' });
  const deliv = el('div');
  const title = el('h1', {}, 'Παραγγελία ' + id);
  let o = null;
  const run = async (path, body) => {
    try {
      o = path === '' ? await api('orders/' + id) : await api(`orders/${id}/${path}`, body);
      draw();
      return o;
    } catch (e) { fail(e); return null; }
  };
  const add = async (c, q, mode = 'ADD') => {
    const r = await run('lines', { code: c, qty: q, mode });
    if (r) { code.value = ''; n.value = '1'; found.replaceChildren(); }
    code.focus();
    return r;
  };
  const draw = () => {
    const open = o.status === 'O' && !o.doc_id;
    title.textContent = `Παραγγελία ${o.id}: ${o.name}`;
    head.replaceChildren(el('dl', { class: 'kv' },
      [['Τηλέφωνο', el('a', { href: 'tel:' + o.phone }, o.phone)],
        ['Από', o.source === 'O' ? (o.confirmed_at ? 'online · επιβεβαιώθηκε ' + day(o.confirmed_at) : 'online · προς επιβεβαίωση: τηλεφώνησε στον πελάτη') : null],
        ['Για', day(o.pickup_date)], ['Πελάτης', o.customer], ['Σημείωση', o.notes],
        ['Κατάσταση', o.status === 'O' ? (o.doc_id ? `στο ταμείο (${o.doc_text || 'πρόχειρη απόδειξη'})` : o.ready_at ? 'έτοιμη' : 'μαζεύεται') : ORDER_ST[o.status] + (o.doc_text ? ' · ' + o.doc_text : '')],
        ['Προκαταβολή', o.deposit > 0 ? money(o.deposit) : null], ['Έγραψε', o.created_by], ['Σύνολο', money(o.total)]]
        .filter(([, v]) => v !== null && v !== undefined && v !== '')
        .flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])));
    deliv.replaceChildren(deliveryBox(o, (body) => run('delivery', body)));
    scan.hidden = !open;
    lines.replaceChildren(o.lines.length ? table([['Κωδικός', 'hide-phone'], ['Είδος'], ['Ποσότητα', 'num'], ['Τιμή', 'num hide-phone'], ['Ποσό', 'num'], ['Μαζεύτηκε'], ['']],
      o.lines.map((x) => {
        const done = x.picked >= x.qty;
        return el('tr', { class: done ? 'picked' : null }, el('td', { class: 'hide-phone' }, x.code),
          el('td', { class: 'wrap' }, x.name, x.available < 0 ? el('div', { class: 'neg' }, 'δεν φτάνει το απόθεμα') : null),
          num(x.qty, qty), num(x.price, money, 'num hide-phone'), num(x.total),
          el('td', {}, el('input', {
            type: 'checkbox', checked: done, disabled: !open, 'aria-label': 'Μαζεύτηκε ' + x.code,
            onchange: (ev) => run('pick', { item_id: x.item_id, qty: ev.target.checked ? x.qty : 0 }),
          })),
          el('td', { class: 'num' }, open ? [
            el('button', { type: 'button', 'aria-label': 'Μία λιγότερη ' + x.code, disabled: x.qty <= 1, onclick: () => add(x.code, x.qty - 1, 'SET') }, '−'),
            el('button', { type: 'button', 'aria-label': 'Μία ακόμα ' + x.code, onclick: () => add(x.code, 1) }, '+'),
            el('button', { type: 'button', class: 'danger', 'aria-label': 'Βγάλε ' + x.code, onclick: () => add(x.code, 0, 'SET') }, '×')] : null));
      })) : el('p', { class: 'muted' }, 'Κανένα είδος ακόμα: σάρωσε ή ψάξε.'));
    const btn = (text, fn, cls) => el('button', { type: 'button', class: cls || null, onclick: fn }, text);
    actions.replaceChildren(...(open ? [
      o.source === 'O' && !o.confirmed_at ? btn('Επιβεβαιώθηκε (μίλησα με τον πελάτη)', () => run('confirm', {}), 'primary') : null,
      o.ready_at ? btn('Όχι έτοιμη', () => run('ready', { ready: false }))
        : btn('Έτοιμη (όλα μαζεύτηκαν)', () => run('ready', { ready: true }), 'primary'),
      btn('Στο ταμείο', () => { location.hash = '#/pos?order=' + o.id; }),
      act('ORDERS', 'NOTE') && o.customer_id ? btn('Δελτίο αποστολής', async () => {
        if (!confirm('Δελτίο αποστολής (με πίστωση) για όλη την παραγγελία;')) return;
        if (await run('note', {})) toast('Το δελτίο αποστολής καταχωρήθηκε');
      }) : null,
      btn('Ακύρωση παραγγελίας', async () => {
        if (!confirm('Ακύρωση της παραγγελίας;')) return;
        await run('cancel', o.deposit > 0 ? { register: posReg } : {});
      }, 'danger')] : []).filter(Boolean));
  };
  const scan = el('form', {
    class: 'panel row scan',
    onsubmit: async (ev) => {
      ev.preventDefault();
      const v = code.value.trim();
      if (!v) return;
      // a code or a barcode (a scanner): the item; a word: the one item it finds, else the list
      try {
        const r = await api('items?limit=10&q=' + encodeURIComponent(v));
        const one = r.rows.find((x) => x.code.toUpperCase() === v.toUpperCase() || x.barcode === v)
          || (r.total === 1 ? r.rows[0] : null);
        if (one) await add(one.code, Number(n.value || 1));
        else if (!r.rows.length) toast('Δεν βρέθηκε: ' + v, true);
        else search();
      } catch (e) { fail(e); }
    },
  }, el('label', {}, 'Σάρωση ή αναζήτηση (Enter)', code), camera(code), el('label', {}, 'Ποσότητα', n), el('button', { class: 'primary', type: 'submit' }, 'Βάλε'));
  const search = async () => {
    const v = code.value.trim();
    if (v.length < 2) { found.replaceChildren(); return; }
    try {
      const r = await api('items?limit=10&q=' + encodeURIComponent(v));
      found.replaceChildren(r.rows.length ? table([['Κωδικός'], ['Περιγραφή'], ['Τιμή', 'num'], ['Απόθεμα', 'num'], ['']],
        r.rows.map((x) => el('tr', {}, el('td', {}, x.code), el('td', { class: 'wrap' }, x.name), num(x.price), num(x.stock, qty),
          el('td', { class: 'num' }, el('button', { type: 'button', onclick: () => add(x.code, Number(n.value || 1)) }, '+'))))) : '');
    } catch (e) { fail(e); }
  };
  let timer;
  code.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 300); });
  show(title, head, deliv, scan, found, lines, actions, el('p', {}, el('a', { href: '#/orders' }, 'Όλες οι παραγγελίες')));
  await run('');
  code.focus();
}

// -- the deliveries: the map (Leaflet, web/leaflet.js; the tiles of OpenStreetMap), the address of an order,
// the runs of a day, the phone of the driver ---------------------------------------------------------
const ATHENS = [37.9838, 23.7275];
let leafletWait = null;
function leaflet() {            // leaflet.js and its css, once, when a page with a map opens
  if (window.L) return Promise.resolve(window.L);
  if (!leafletWait) {
    leafletWait = new Promise((ok, bad) => {
      document.head.append(el('link', { rel: 'stylesheet', href: 'leaflet.css' }));
      const s = el('script', { src: 'leaflet.js' });
      s.addEventListener('load', () => ok(window.L));
      s.addEventListener('error', () => { leafletWait = null; bad(new Error('leaflet.js')); });
      document.head.append(s);
    });
  }
  return leafletWait;
}
async function newMap(div, center, zoom) {
  const L = await leaflet();
  const m = L.map(div).setView(center, zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin', attribution: '© OpenStreetMap',
  }).addTo(m);
  return m;
}
// an encoded polyline (OSRM, VROOM: precision 5) to [[lat, lon], ...]
function decodePolyline(str) {
  const out = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let b;
    let shift = 0;
    let result = 0;
    do {
      b = str.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && i < str.length);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < str.length) {
    lat += next();
    lon += next();
    out.push([lat / 1e5, lon / 1e5]);
  }
  return out;
}
const RUN_COLORS = ['#1f6feb', '#c2410c', '#15803d', '#7c3aed', '#b91c1c', '#0e7490'];
const RUN_ST = { P: 'σχεδιάζεται', S: 'στον δρόμο', D: 'τελείωσε' };
const STOP_ST = { P: 'περιμένει', D: 'παραδόθηκε', F: 'δεν παραδόθηκε' };
const hhmi = (iso) => (iso ? String(iso).split('T')[1].slice(0, 5) : '');
const windowText = (x) => (x.window_from ? `${x.window_from}–${x.window_to}` : '');
const navUrl = (lat, lon) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=driving`;

// the panel of an order: to deliver (its address, its pin, its window) or picked up at the shop
function deliveryBox(o, save) {
  const box = el('div', { class: 'panel' });
  const view = () => {
    box.replaceChildren(el('h2', {}, 'Παράδοση'), o.delivery === 'Y'
      ? el('dl', { class: 'kv' }, el('dt', {}, 'Διεύθυνση'), el('dd', {}, o.address),
        el('dt', {}, 'Ώρες'), el('dd', {}, windowText(o) || 'όλη τη μέρα'),
        el('dt', {}, 'Χάρτης'), el('dd', {}, el('a', { href: navUrl(o.lat, o.lon), target: '_blank', rel: 'noopener' }, `${o.lat}, ${o.lon}`)),
        o.track_token ? [el('dt', {}, 'Για τον πελάτη'), el('dd', {}, trackLink(o.track_token, o.track_url))] : null)
      : el('p', { class: 'muted' }, 'Παραλαβή από το μαγαζί.'),
    o.status !== 'C' ? el('p', { class: 'row' }, el('button', { type: 'button', onclick: edit }, o.delivery === 'Y' ? 'Αλλαγή διεύθυνσης' : 'Για παράδοση στο σπίτι'),
      o.delivery === 'Y' ? el('button', { type: 'button', onclick: () => save({ address: null }) }, 'Παραλαβή από το μαγαζί') : null) : null);
  };
  const edit = async () => {
    const address = el('input', { name: 'address', value: o.address || '', class: 'grow', autocomplete: 'off', placeholder: 'οδός, αριθμός, περιοχή' });
    const from = el('input', { name: 'from', type: 'time', value: o.window_from || '' });
    const to = el('input', { name: 'to', type: 'time', value: o.window_to || '' });
    const hits = el('div');
    const where = el('p', { class: 'muted' });
    const div = el('div', { class: 'map' });
    let point = o.lat ? [Number(o.lat), Number(o.lon)] : null;
    let marker = null;
    const showPoint = () => { where.textContent = point ? `Σημείο: ${point[0].toFixed(6)}, ${point[1].toFixed(6)}` : 'Βάλε την πινέζα: «Βρες» ή πάτα στον χάρτη.'; };
    box.replaceChildren(el('h2', {}, 'Παράδοση'),
      el('form', {
        class: 'row',
        onsubmit: async (ev) => {
          ev.preventDefault();
          const q = address.value.trim();
          if (q.length < 3) return;
          try {
            const r = await api('geocode?q=' + encodeURIComponent(q));
            hits.replaceChildren(r.rows.length ? el('ul', { class: 'hits' }, r.rows.map((x) => el('li', {},
              el('button', { type: 'button', class: 'link', onclick: () => { put([x.lat, x.lon], 17); hits.replaceChildren(); } }, x.name))))
              : el('p', { class: 'muted' }, 'Δεν βρέθηκε: βάλε την πινέζα στον χάρτη.'));
            if (r.rows.length === 1) { put([r.rows[0].lat, r.rows[0].lon], 17); hits.replaceChildren(); }
          } catch (e) { fail(e); }
        },
      }, el('label', { class: 'grow' }, 'Διεύθυνση', address), el('button', { type: 'submit' }, 'Βρες'),
      el('label', {}, 'Από', from), el('label', {}, 'Ως', to)),
      hits, div, where,
      el('p', { class: 'row' }, el('button', {
        type: 'button', class: 'primary',
        onclick: () => {
          if (!point) { toast('Βάλε την πινέζα στον χάρτη', true); return; }
          save({ address: address.value.trim(), lat: point[0], lon: point[1], from: from.value || null, to: to.value || null });
        },
      }, 'Αποθήκευση'), el('button', { type: 'button', onclick: view }, 'Άκυρο')));
    showPoint();
    let map;
    try { map = await newMap(div, point || ATHENS, point ? 16 : 12); } catch (e) { fail(e); return; }
    const L = window.L;
    function put(p, zoom) {
      point = [Number(p[0]), Number(p[1])];
      if (!marker) {
        marker = L.marker(point, { draggable: true, icon: L.divIcon({ className: 'pin', iconSize: [18, 18] }) }).addTo(map);
        marker.on('dragend', () => { const g = marker.getLatLng(); point = [g.lat, g.lng]; showPoint(); });
      } else marker.setLatLng(point);
      if (zoom) map.setView(point, zoom);
      showPoint();
    }
    if (point) put(point);
    map.on('click', (ev) => put([ev.latlng.lat, ev.latlng.lng]));
    address.focus();
  };
  view();
  return box;
}

// the standing orders of the customers (σταθερές παραγγελίες, MM_STANDING): what a customer takes, on which days,
// delivered where; their orders of each day made by themselves (today and tomorrow), to wait in «Προς διανομή»
const WEEKDAYS = ['Δε', 'Τρ', 'Τε', 'Πε', 'Πα', 'Σα', 'Κυ'];
const daysText = (d) => String(d || '').split('').map((k) => WEEKDAYS[Number(k) - 1]).join(' ');
async function standingPage() {
  const out = el('div');
  const when = el('input', { type: 'date', name: 'date', value: new Date().toISOString().slice(0, 10) });
  const can = act('STANDING');
  const go = async () => {
    try {
      const r = await api('standing');
      out.replaceChildren(r.rows.length ? table([['Πελάτης'], ['Ημέρες'], ['Διεύθυνση', 'hide-phone'], ['Ώρες', 'hide-phone'], ['Είδη', 'num'],
        ['Ποσό', 'num'], ['Επόμενη'], ['']],
      r.rows.map((x) => el('tr', { class: x.active === 'Y' ? null : 'muted', 'data-standing': x.id },
        el('td', { class: 'wrap' }, el('a', { href: '#/standing/' + x.id }, x.name), el('div', { class: 'muted' }, x.phone),
          x.last_note ? el('div', { class: 'neg' }, x.last_note) : null),
        el('td', {}, daysText(x.days)), el('td', { class: 'wrap hide-phone' }, x.address), el('td', { class: 'hide-phone' }, windowText(x)),
        num(x.lines.length, qty), num(x.total),
        el('td', {}, x.active === 'Y' ? (x.next_date ? day(x.next_date) : '—') : 'ανενεργή'),
        el('td', { class: 'num' }, x.last_order_id ? el('a', { href: '#/order/' + x.last_order_id }, 'τελευταία ›') : null)))))
        : el('p', { class: 'muted panel' }, 'Καμία σταθερή παραγγελία ακόμα.'));
      head.textContent = `Οι παραγγελίες τους φτιάχνονται μόνες τους για σήμερα${r.ahead > 0 ? ` και τις επόμενες ${r.ahead} ημέρες` : ''}, `
        + 'με τη διεύθυνσή τους: περιμένουν στις «Προς διανομή» των Διανομών, για δρομολόγιο.';
    } catch (e) { fail(e); }
  };
  const head = el('p', { class: 'muted' });
  show(el('h1', {}, 'Σταθερές παραγγελίες'), head,
    can ? el('p', { class: 'row' }, el('a', { class: 'button primary', href: '#/standing/new' }, 'Νέα σταθερή παραγγελία')) : null,
    out,
    can ? el('form', {
      class: 'panel row',
      onsubmit: async (ev) => {
        ev.preventDefault();
        try {
          const r = await api('standing/make', { date: when.value });
          toast(r.made ? `${r.made} νέες παραγγελίες για ${day(r.date)}` : `Καμία νέα για ${day(r.date)}: όσες χρειάζονταν υπάρχουν ήδη`);
          go();
        } catch (e) { fail(e); }
      },
    }, el('label', {}, 'Οι παραγγελίες της ημέρας', when), el('button', { type: 'submit' }, 'Φτιάξε τώρα'),
    el('a', { href: '#/deliveries?date=' + when.value, onclick: (ev) => { ev.currentTarget.href = '#/deliveries?date=' + when.value; } }, 'στις Διανομές ›')) : null);
  await go();
}

async function standingEditPage(id) {
  const can = act('STANDING');
  let s = id === 'new' ? { id: null, name: '', phone: '', days: '', address: null, lat: null, lon: null, window_from: null, window_to: null,
    starts_on: new Date().toISOString().slice(0, 10), ends_on: null, notes: '', active: 'Y', lines: [], total: 0 } : null;
  const title = el('h1', {}, 'Σταθερή παραγγελία');
  const form = el('div');
  const deliv = el('div');
  const lines = el('div');
  const code = el('input', { name: 'code', autocomplete: 'off', placeholder: 'barcode, κωδικός ή περιγραφή' });
  const n = el('input', { name: 'qty', type: 'number', step: 'any', min: '0', value: '1', class: 'w6' });
  const found = el('div');
  const draw = () => {
    title.textContent = s.id ? `Σταθερή παραγγελία: ${s.name}` : 'Νέα σταθερή παραγγελία';
    const name = el('input', { name: 'name', value: s.name || '', class: 'grow', disabled: !can });
    const phone = el('input', { name: 'phone', value: s.phone || '', inputmode: 'tel', disabled: !can });
    const boxes = WEEKDAYS.map((w, k) => el('input', { type: 'checkbox', name: 'day' + (k + 1), checked: String(s.days || '').includes(String(k + 1)), disabled: !can }));
    const starts = el('input', { type: 'date', name: 'starts_on', value: (s.starts_on || '').slice(0, 10), disabled: !can });
    const ends = el('input', { type: 'date', name: 'ends_on', value: (s.ends_on || '').slice(0, 10), disabled: !can });
    const notes = el('input', { name: 'notes', value: s.notes || '', class: 'grow', disabled: !can });
    const active = el('input', { type: 'checkbox', name: 'active', checked: s.active !== 'N', disabled: !can });
    form.replaceChildren(el('form', {
      class: 'panel',
      onsubmit: async (ev) => {
        ev.preventDefault();
        try {
          const body = {
            name: name.value.trim(), phone: phone.value.trim(), days: boxes.map((b, k) => (b.checked ? String(k + 1) : '')).join(''),
            address: s.address, lat: s.lat, lon: s.lon, from: s.window_from, to: s.window_to,
            starts_on: starts.value || null, ends_on: ends.value || null, notes: notes.value.trim() || null, active: active.checked,
          };
          const r = await api(s.id ? 'standing/' + s.id : 'standing', body);
          toast('Αποθηκεύτηκε');
          if (!s.id) { location.hash = '#/standing/' + r.id; return; }
          s = r; draw();
        } catch (e) { fail(e); }
      },
    }, el('div', { class: 'row' }, el('label', { class: 'grow' }, 'Όνομα', name), el('label', {}, 'Τηλέφωνο', phone)),
    el('fieldset', { class: 'row' }, el('legend', {}, 'Ημέρες'), boxes.map((b, k) => el('label', { class: 'check' }, b, ' ' + WEEKDAYS[k]))),
    el('div', { class: 'row' }, el('label', {}, 'Από', starts), el('label', {}, 'Ως (κενό: χωρίς τέλος)', ends),
      el('label', { class: 'check' }, active, ' ενεργή')),
    el('div', { class: 'row' }, el('label', { class: 'grow' }, 'Σημείωση', notes)),
    s.last_note ? el('p', { class: 'neg' }, s.last_note) : null,
    can ? el('p', { class: 'row' }, el('button', { type: 'submit', class: 'primary' }, s.id ? 'Αποθήκευση' : 'Αποθήκευση (μετά τα είδη)'),
      s.id ? el('button', {
        type: 'button', class: 'danger',
        onclick: async () => {
          if (!confirm('Να σβηστεί η σταθερή παραγγελία; (όσες παραγγελίες της έγιναν μένουν)')) return;
          try { await api(`standing/${s.id}/delete`, {}); toast('Σβήστηκε'); location.hash = '#/standing'; } catch (e) { fail(e); }
        },
      }, 'Διαγραφή') : null) : null));
    // the address: as of an order (its pin on the map); kept here, saved with «Αποθήκευση»
    const o = { ...s, delivery: s.address ? 'Y' : 'N', status: can ? 'O' : 'C' };
    deliv.replaceChildren(deliveryBox(o, (b) => {
      Object.assign(s, { address: b.address || null, lat: b.lat ?? null, lon: b.lon ?? null, window_from: b.from || null, window_to: b.to || null });
      draw();
      if (s.id || b.address) toast('Η διεύθυνση μπαίνει με «Αποθήκευση»');
    }));
    scan.hidden = !s.id || !can;
    lines.replaceChildren(!s.id ? el('p', { class: 'muted' }, 'Τα είδη μπαίνουν μετά την πρώτη αποθήκευση.')
      : s.lines.length ? table([['Κωδικός', 'hide-phone'], ['Είδος'], ['Ποσότητα', 'num'], ['Τιμή', 'num hide-phone'], ['Ποσό', 'num'], ['']],
        s.lines.map((x) => el('tr', { class: x.active === 'N' ? 'muted' : null }, el('td', { class: 'hide-phone' }, x.code),
          el('td', { class: 'wrap' }, x.name, x.active === 'N' ? el('div', { class: 'neg' }, 'ανενεργό: δεν θα μπαίνει') : null),
          num(x.qty, qty), num(x.price, money, 'num hide-phone'), num(x.total),
          el('td', { class: 'num' }, can ? [
            el('button', { type: 'button', 'aria-label': 'Μία λιγότερη ' + x.code, disabled: x.qty <= 1, onclick: () => add(x.code, x.qty - 1, 'SET') }, '−'),
            el('button', { type: 'button', 'aria-label': 'Μία ακόμα ' + x.code, onclick: () => add(x.code, 1) }, '+'),
            el('button', { type: 'button', class: 'danger', 'aria-label': 'Βγάλε ' + x.code, onclick: () => add(x.code, 0, 'SET') }, '×')] : null)))
        .concat([el('tr', {}, el('td', { class: 'hide-phone' }), el('td', {}, el('strong', {}, 'Σύνολο (τιμές σήμερα)')), el('td'),
          el('td', { class: 'hide-phone' }), num(s.total), el('td'))]))
        : el('p', { class: 'muted' }, 'Κανένα είδος ακόμα: σάρωσε ή ψάξε.'));
  };
  const add = async (c, q, mode = 'ADD') => {
    try {
      s = await api(`standing/${s.id}/lines`, { code: c, qty: q, mode });
      code.value = ''; n.value = '1'; found.replaceChildren();
      draw();
    } catch (e) { fail(e); }
    code.focus();
  };
  const search = async () => {
    const v = code.value.trim();
    if (v.length < 2) { found.replaceChildren(); return; }
    try {
      const r = await api('items?limit=10&q=' + encodeURIComponent(v));
      found.replaceChildren(r.rows.length ? table([['Κωδικός'], ['Περιγραφή'], ['Τιμή', 'num'], ['']],
        r.rows.map((x) => el('tr', {}, el('td', {}, x.code), el('td', { class: 'wrap' }, x.name), num(x.price),
          el('td', { class: 'num' }, el('button', { type: 'button', onclick: () => add(x.code, Number(n.value || 1)) }, '+'))))) : '');
    } catch (e) { fail(e); }
  };
  const scan = el('form', {
    class: 'panel row scan',
    onsubmit: async (ev) => {
      ev.preventDefault();
      const v = code.value.trim();
      if (!v) return;
      try {
        const r = await api('items?limit=10&q=' + encodeURIComponent(v));
        const one = r.rows.find((x) => x.code.toUpperCase() === v.toUpperCase() || x.barcode === v) || (r.total === 1 ? r.rows[0] : null);
        if (one) await add(one.code, Number(n.value || 1));
        else if (!r.rows.length) toast('Δεν βρέθηκε: ' + v, true);
        else search();
      } catch (e) { fail(e); }
    },
  }, el('label', {}, 'Είδος (Enter)', code), camera(code), el('label', {}, 'Ποσότητα', n), el('button', { class: 'primary', type: 'submit' }, 'Βάλε'));
  let timer;
  code.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 300); });
  if (!s) {
    try { s = await api('standing/' + id); } catch (e) { fail(e); return; }
  }
  show(title, form, deliv, el('h2', {}, 'Είδη'), scan, found, lines, el('p', {}, el('a', { href: '#/standing' }, 'Όλες οι σταθερές παραγγελίες')));
  draw();
}

// the link of a delivery for its customer (/track/#<token>): to send it (SMS, Viber), copied with a press; by the
// address on the internet when there is one (TRACK_URL: Tailscale Funnel), else by this server's (the house only)
function trackLink(token, base) {
  const url = (base || (APP ? server : location.origin)) + '/track/#' + token;
  return el('span', { class: 'row' }, el('a', { href: url, target: '_blank', rel: 'noopener' }, 'Πού είναι η παράδοση'),
    el('button', {
      type: 'button',
      onclick: async () => {
        try { await navigator.clipboard.writeText(url); toast('Ο σύνδεσμος αντιγράφηκε: στείλ\' τον στον πελάτη'); } catch (e) { prompt('Ο σύνδεσμος για τον πελάτη:', url); }
      },
    }, 'Αντιγραφή συνδέσμου'));
}

async function deliveriesPage(params) {
  const date = params.get('date') || isoToday();
  const go = (d) => { location.hash = '#/deliveries?date=' + d; };
  const out = el('div');
  const div = el('div', { class: 'map big' });
  show(el('h1', {}, 'Διανομές'),
    el('p', { class: 'row' }, el('button', { type: 'button', onclick: () => go(dayShift(date, -1)) }, '‹'),
      el('input', { type: 'date', name: 'date', value: date, onchange: (ev) => ev.target.value && go(ev.target.value) }),
      el('button', { type: 'button', onclick: () => go(dayShift(date, 1)) }, '›'),
      el('a', { href: '#/orders' }, 'Παραγγελίες')),
    div, out);
  let map = null;
  let layer = null;
  let depotPick = null;            // the next press on the map: the point of the shop (the settings below)
  try { map = await newMap(div, ATHENS, 12); layer = window.L.layerGroup().addTo(map); } catch (e) { div.hidden = true; }
  if (map) map.on('click', (ev) => { if (depotPick) depotPick(ev.latlng); });
  // the vehicles on the road: their own layer (not redrawn with the rest), asked again every 5 seconds
  const carLayer = map ? window.L.layerGroup().addTo(map) : null;
  const cars = {};
  const sims = {};                 // the simulations running here: run -> its timer
  const putCars = (runs) => {
    if (!carLayer) return;
    const seen = new Set();
    runs.filter((r) => r.status === 'S' && r.pos_lat !== null && r.pos_lat !== undefined).forEach((r) => {
      seen.add(r.id);
      const at = [Number(r.pos_lat), Number(r.pos_lon)];
      if (cars[r.id]) cars[r.id].setLatLng(at);
      else cars[r.id] = window.L.marker(at, { icon: window.L.divIcon({ className: 'car', iconSize: [22, 22] }), zIndexOffset: 1000 })
        .bindTooltip(`${r.vehicle} · ${hhmi(r.pos_at)}`).addTo(carLayer);
    });
    Object.keys(cars).forEach((k) => { if (!seen.has(Number(k))) { cars[k].remove(); delete cars[k]; } });
  };
  const carTimer = setInterval(async () => {
    if (!location.hash.startsWith('#/deliveries')) { clearInterval(carTimer); Object.values(sims).forEach(clearInterval); return; }
    try { putCars((await api('deliveries?date=' + date)).runs); } catch (e) { /* the next time */ }
  }, 5000);
  // a simulation of the drive (no driver, no GPS yet): the vehicle along its route, a stop "delivered" as it reaches
  // it, the positions to the server as a phone would send them (the page of the customer sees it too)
  const simulate = async (shown) => {
    if (sims[shown.id]) { clearInterval(sims[shown.id]); delete sims[shown.id]; draw(); return; }
    // the run as it is now (the driver may have marked stops since this page was drawn)
    let r;
    try { r = await api('deliveries/runs/' + shown.id); } catch (e) { fail(e); return; }
    if (r.status !== 'S') { draw(); return; }
    const left = r.stops.filter((x) => x.status === 'P');
    const path = r.geometry ? decodePolyline(r.geometry) : left.map((x) => [Number(x.lat), Number(x.lon)]);
    if (!path.length || !left.length) return;
    const near = (pt, from) => {      // the point of the path nearest to a stop, from where the vehicle is
      let best = from;
      let bd = Infinity;
      for (let i = from; i < path.length; i++) {
        const dd = (path[i][0] - pt[0]) ** 2 + (path[i][1] - pt[1]) ** 2;
        if (dd < bd) { bd = dd; best = i; }
      }
      return best;
    };
    let i = 0;
    let k = 0;
    let wait = 0;
    let target = near([Number(left[0].lat), Number(left[0].lon)], 0);
    const step = Math.max(1, Math.round(path.length / 90));      // the whole route in about a minute and a half
    let busy = false;                // (a tick while the one before still waits for the server: skipped)
    const stop = () => { clearInterval(sims[r.id]); delete sims[r.id]; };
    const tick = async () => {
      if (wait > 0) { wait -= 1; return; }
      i = Math.min(i + step, target);
      try { await api(`deliveries/runs/${r.id}/position`, { lat: path[i][0], lon: path[i][1] }); } catch (e) { fail(e); stop(); return; }
      if (cars[r.id]) cars[r.id].setLatLng(path[i]);
      if (i < target) return;
      try { await api(`deliveries/stops/${left[k].id}`, { status: 'D' }); } catch (e) { fail(e); }
      k += 1;
      wait = 3;
      if (k >= left.length) { stop(); toast('Η προσομοίωση τελείωσε: όλες οι στάσεις παραδόθηκαν'); }
      else target = near([Number(left[k].lat), Number(left[k].lon)], i);
      await draw();
    };
    sims[r.id] = setInterval(async () => {
      if (busy || !sims[r.id]) return;
      busy = true;
      try { await tick(); } finally { busy = false; }
    }, 1000);
    draw();
  };
  const call = async (path, body) => {
    try { await api(path, body); await draw(); } catch (e) { fail(e); }
  };
  async function draw() {
    let d;
    try { d = await api('deliveries?date=' + date); } catch (e) { fail(e); return; }
    const planned = d.runs.filter((r) => r.status === 'P');
    const runColor = (r) => RUN_COLORS[d.runs.indexOf(r) % RUN_COLORS.length];
    // the map: what waits (gray), the stops of each run (its color, their number)
    if (layer) {
      const L = window.L;
      layer.clearLayers();
      const pts = [];
      d.pending.forEach((x) => {
        pts.push([x.lat, x.lon]);
        L.circleMarker([x.lat, x.lon], { radius: 8, color: '#667085', fillOpacity: 0.6 }).bindTooltip(`${x.name} · ${x.address}`).addTo(layer);
      });
      d.runs.forEach((r) => {
        const c = runColor(r);
        const line = [];
        r.stops.forEach((s) => {
          pts.push([s.lat, s.lon]);
          line.push([s.lat, s.lon]);
          L.circleMarker([s.lat, s.lon], { radius: 10, color: c, fillOpacity: s.status === 'P' ? 0.8 : 0.25 })
            .bindTooltip(String(s.seq), { permanent: true, direction: 'center', className: 'seq' }).addTo(layer);
        });
        // the route on the roads (the best routes); else, the order by hand: straight, dashed
        const road = r.geometry ? decodePolyline(r.geometry) : null;
        if (road && road.length > 1) {
          road.forEach((p) => pts.push(p));
          L.polyline(road, { color: c, weight: 5, opacity: 0.75 }).addTo(layer);
        } else if (line.length > 1) L.polyline(line, { color: c, weight: 3, opacity: 0.6, dashArray: '6 8' }).addTo(layer);
      });
      const dp = d.routing;
      if (dp && dp.lat !== null) {
        pts.push([dp.lat, dp.lon]);
        L.marker([dp.lat, dp.lon], { icon: L.divIcon({ className: 'depot', iconSize: [18, 18] }) }).bindTooltip('Μαγαζί (αφετηρία)').addTo(layer);
      }
      if (pts.length) map.fitBounds(pts, { padding: [30, 30], maxZoom: 16 });
    }
    // the best routes of the day (VROOM): the orders shared among the planned runs, their order, their ETA
    const routing = d.routing || {};
    const best = planned.length && routing.on ? el('p', { class: 'row' }, el('button', {
      type: 'button', class: 'primary',
      disabled: routing.lat === null,
      title: routing.lat === null ? 'Πρώτα η αφετηρία (Ρυθμίσεις διαδρομών, κάτω)' : null,
      onclick: async (ev) => {
        ev.target.disabled = true;
        try {
          const r = await api('deliveries/plan', { date });
          toast(r.unassigned.length ? `Η διαδρομή βρέθηκε· ${r.unassigned.length} παραγγελίες δεν χωρούν (περιμένουν)` : 'Η διαδρομή βρέθηκε');
          await draw();
        } catch (e) { fail(e); ev.target.disabled = false; }
      },
    }, 'Βέλτιστη διαδρομή'), el('span', { class: 'muted' }, routing.lat === null ? 'Πρώτα η αφετηρία: Ρυθμίσεις διαδρομών, κάτω.'
      : `Όλες οι παραγγελίες της ημέρας ${planned.length === 1 ? 'στο δρομολόγιο που σχεδιάζεται' : `στα ${planned.length} δρομολόγια που σχεδιάζονται`}, `
        + `από τις ${routing.start}, ${routing.service}′ σε κάθε στάση.`)) : null;
    const runSel = el('select', { name: 'run' }, planned.map((r) => el('option', { value: r.id }, `${r.vehicle} #${r.id}`)));
    const vehSel = el('select', { name: 'vehicle' }, d.vehicles.filter((v) => v.active === 'Y').map((v) => el('option', { value: v.id }, v.name)));
    const pending = el('section', { class: 'panel' }, el('h2', {}, `Προς διανομή (${d.pending.length})`),
      d.pending.length ? table([['#'], ['Όνομα'], ['Διεύθυνση'], ['Ώρες'], ['Ποσό', 'num'], ['']],
        d.pending.map((x) => el('tr', {},
          el('td', {}, el('a', { href: '#/order/' + x.id }, x.id)), el('td', { class: 'wrap' }, x.name, x.standing_id ? el('div', { class: 'muted' }, '🔁 σταθερή') : null),
          el('td', { class: 'wrap' }, x.address, x.failed_note ? el('div', { class: 'neg' }, 'Δεν παραδόθηκε: ' + x.failed_note) : null),
          el('td', {}, windowText(x)), num(x.total),
          el('td', { class: 'num' }, planned.length ? el('button', {
            type: 'button', 'aria-label': 'Στο δρομολόγιο ' + x.id,
            onclick: () => call(`deliveries/runs/${runSel.value}/stops`, { order_id: x.id }),
          }, '→ δρομολόγιο') : null))))
        : el('p', { class: 'muted' }, 'Καμία παραγγελία για παράδοση που να περιμένει.'),
      planned.length ? el('p', { class: 'row' }, el('label', {}, 'Στο δρομολόγιο', runSel)) : null,
      d.vehicles.some((v) => v.active === 'Y') ? el('form', {
        class: 'row',
        onsubmit: (ev) => { ev.preventDefault(); call('deliveries/runs', { vehicle_id: Number(vehSel.value), date }); },
      }, el('label', {}, 'Αυτοκίνητο', vehSel), el('button', { type: 'submit', class: 'primary' }, 'Νέο δρομολόγιο'))
        : el('p', { class: 'muted' }, 'Κανένα ενεργό αυτοκίνητο: πρώτα ένα, παρακάτω.'));
    const runs = d.runs.map((r) => {
      const open = r.status === 'P';
      const ids = r.stops.map((s) => s.id);
      const move = (i, k) => {
        const a = ids.slice();
        [a[i], a[i + k]] = [a[i + k], a[i]];
        call(`deliveries/runs/${r.id}/order`, { stops: a });
      };
      return el('section', { class: 'panel run' },
        el('h2', {}, el('span', { class: 'dot', style: null, 'data-color': runColor(r) }), `${r.vehicle}${r.plate ? ' (' + r.plate + ')' : ''} · #${r.id}`,
          el('span', { class: 'badge' }, RUN_ST[r.status])),
        el('p', { class: 'muted' }, [r.driver ? 'Οδηγός: ' + r.driver : 'Χωρίς οδηγό', r.km ? `${r.km} km` : null, r.minutes ? `${r.minutes}′` : null,
          r.started_at ? 'ξεκίνησε ' + day(r.started_at) : null, r.finished_at ? 'τελείωσε ' + day(r.finished_at) : null].filter(Boolean).join(' · ')),
        r.stops.length ? table([['Σειρά'], ['Όνομα'], ['Διεύθυνση'], ['Ώρες'], ['Άφιξη'], ['Κατάσταση'], ['']],
          r.stops.map((s, i) => el('tr', { class: s.status !== 'P' ? 'picked' : null },
            el('td', {}, s.seq), el('td', { class: 'wrap' }, el('a', { href: '#/order/' + s.order_id }, s.name)),
            el('td', { class: 'wrap' }, s.address), el('td', {}, windowText(s)), el('td', {}, hhmi(s.eta)),
            el('td', { class: 'wrap' }, STOP_ST[s.status], s.note ? ' · ' + s.note : ''),
            el('td', { class: 'num' }, open ? [
              el('button', { type: 'button', 'aria-label': 'Πιο νωρίς ' + s.name, disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
              el('button', { type: 'button', 'aria-label': 'Πιο αργά ' + s.name, disabled: i === r.stops.length - 1, onclick: () => move(i, 1) }, '↓'),
              el('button', { type: 'button', class: 'danger', 'aria-label': 'Έξω ' + s.name, onclick: () => call(`deliveries/stops/${s.id}/delete`, {}) }, '×')]
              : r.status === 'S' && s.status === 'P' ? [
                el('button', { type: 'button', onclick: () => call(`deliveries/stops/${s.id}`, { status: 'D' }) }, '✓'),
                el('button', {
                  type: 'button',
                  onclick: () => { const n = prompt('Γιατί δεν παραδόθηκε;'); if (n) call(`deliveries/stops/${s.id}`, { status: 'F', note: n }); },
                }, '✗')] : null))))
          : el('p', { class: 'muted' }, 'Καμία στάση ακόμα.'),
        r.status === 'S' ? el('p', { class: 'row' },
          el('button', { type: 'button', class: sims[r.id] ? 'danger' : null, onclick: () => simulate(r) },
            sims[r.id] ? 'Σταμάτα την προσομοίωση' : 'Προσομοίωση της διαδρομής'),
          el('span', { class: 'muted' }, r.pos_at ? `Θέση: ${hhmi(r.pos_at)}` : 'Καμία θέση ακόμα (το κινητό του οδηγού, ή η προσομοίωση)')) : null,
        open ? el('p', { class: 'row' },
          el('button', { type: 'button', class: 'primary', disabled: !r.stops.length, onclick: () => call(`deliveries/runs/${r.id}/start`, {}) }, 'Στον δρόμο'),
          el('button', {
            type: 'button', class: 'danger',
            onclick: () => { if (confirm('Διαγραφή του δρομολογίου; Οι παραγγελίες του γυρίζουν στις «προς διανομή».')) call(`deliveries/runs/${r.id}/cancel`, {}); },
          }, 'Διαγραφή')) : null);
    });
    out.replaceChildren(best || '', pending, ...runs, act('DELIVERIES', 'VEHICLES') ? vehiclesBox(d.vehicles, draw) : null,
      act('DELIVERIES', 'VEHICLES') ? routingBox(routing, (fn) => { depotPick = fn; }, draw) : null);
    out.querySelectorAll('.dot').forEach((x) => { x.style.background = x.dataset.color; });
    putCars(d.runs);
  }
  await draw();
}

// the settings of the routes: the shop (where the runs start and end: a press on the map), the hour a run starts,
// the minutes at a stop
function routingBox(r, pick, done) {
  const start = el('input', { name: 'start', type: 'time', value: r.start || '09:00' });
  const service = el('input', { name: 'service', type: 'number', min: '0', max: '60', value: String(r.service ?? 3), class: 'w6' });
  let point = r.lat !== null && r.lat !== undefined ? [r.lat, r.lon] : null;
  const where = el('span', { class: 'muted' }, point ? `${point[0].toFixed(5)}, ${point[1].toFixed(5)}` : 'δεν έχει οριστεί');
  const choose = el('button', {
    type: 'button',
    onclick: () => {
      where.textContent = 'Πάτα στον χάρτη, πάνω, στο μαγαζί…';
      pick((ll) => { point = [ll.lat, ll.lng]; where.textContent = `${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)} (Αποθήκευση)`; pick(null); });
    },
  }, 'Από τον χάρτη');
  return el('section', { class: 'panel' }, el('h2', {}, 'Ρυθμίσεις διαδρομών'),
    r.on ? null : el('p', { class: 'neg' }, 'Ο υπολογισμός διαδρομών δεν είναι ρυθμισμένος σε αυτόν τον server (MM_VROOM_URL).'),
    el('form', {
      class: 'row',
      onsubmit: async (ev) => {
        ev.preventDefault();
        if (!point) { toast('Η αφετηρία: «Από τον χάρτη»', true); return; }
        try {
          await api('deliveries/routing', { lat: point[0], lon: point[1], start: start.value || null, service: Number(service.value || 0) });
          toast('Οι ρυθμίσεις αποθηκεύτηκαν');
          await done();
        } catch (e) { fail(e); }
      },
    }, el('label', {}, 'Αφετηρία (το μαγαζί)', where), choose, el('label', {}, 'Ώρα έναρξης', start),
    el('label', {}, 'Λεπτά σε κάθε στάση', service), el('button', { type: 'submit', class: 'primary' }, 'Αποθήκευση')),
    trackUrlForm(r));
}

// the address of the page of the customers on the internet (https: k3s/funnel.sh), for the links of the orders
function trackUrlForm(r) {
  const url = el('input', { name: 'track_url', type: 'url', value: r.track_url || '', class: 'grow', placeholder: 'https://track.tail1234.ts.net' });
  return el('form', {
    class: 'row',
    onsubmit: async (ev) => {
      ev.preventDefault();
      try {
        await api('deliveries/track-url', { url: url.value.trim() || null });
        toast(url.value.trim() ? 'Οι σύνδεσμοι των πελατών: από το internet' : 'Οι σύνδεσμοι των πελατών: μόνο από το σπίτι');
      } catch (e) { fail(e); }
    },
  }, el('label', { class: 'grow' }, 'Δημόσια διεύθυνση για τους πελάτες (https, κενό: μόνο από το σπίτι)', url),
  el('button', { type: 'submit' }, 'Αποθήκευση διεύθυνσης'));
}

// the vehicles: their name, plate, driver (a user of the shop), how many orders a run takes, active
function vehiclesBox(rows, done) {
  const name = el('input', { name: 'vname', required: true, autocomplete: 'off' });
  const plate = el('input', { name: 'plate', autocomplete: 'off', class: 'w6' });
  const driver = el('input', { name: 'driver', autocomplete: 'off', placeholder: 'όνομα χρήστη' });
  const cap = el('input', { name: 'capacity', type: 'number', min: '1', max: '200', value: '20', class: 'w6' });
  const active = el('input', { name: 'active', type: 'checkbox', checked: true });
  let id = null;
  const btn = el('button', { type: 'submit', class: 'primary' }, 'Νέο αυτοκίνητο');
  const pick = (v) => {
    id = v.id; name.value = v.name; plate.value = v.plate || ''; driver.value = v.driver || ''; cap.value = v.capacity;
    active.checked = v.active === 'Y'; btn.textContent = 'Αποθήκευση ' + v.name; name.focus();
  };
  return el('section', { class: 'panel' }, el('h2', {}, 'Αυτοκίνητα'),
    rows.length ? table([['Όνομα'], ['Πινακίδα'], ['Οδηγός'], ['Παραγγελίες', 'num'], ['Ενεργό']],
      rows.map((v) => el('tr', { class: 'click', onclick: () => pick(v) }, el('td', {}, v.name), el('td', {}, v.plate || ''),
        el('td', {}, v.driver || ''), num(v.capacity, qty), el('td', {}, v.active === 'Y' ? 'ναι' : 'όχι')))) : null,
    el('form', {
      class: 'row',
      onsubmit: async (ev) => {
        ev.preventDefault();
        try {
          await api('deliveries/vehicles' + (id ? '/' + id : ''), {
            name: name.value.trim(), plate: plate.value.trim() || null, driver: driver.value.trim() || null,
            capacity: Number(cap.value || 20), active: active.checked,
          });
          toast('Το αυτοκίνητο αποθηκεύτηκε');
          await done();
        } catch (e) { fail(e); }
      },
    }, el('label', {}, 'Όνομα', name), el('label', {}, 'Πινακίδα', plate), el('label', {}, 'Οδηγός', driver),
    el('label', {}, 'Παραγγελίες ανά δρομολόγιο', cap), el('label', { class: 'check' }, active, 'Ενεργό'), btn));
}

// the phone of the driver: the runs of today, the stops in their order; asks again every minute (a new stop,
// another order: the shop changed the run)
let driverTimer = null;
let driverGps = null;
// the app (Android): its own GPS, a foreground service that sends also behind Google Maps (DriverGpsPlugin.java)
let nativeGps;
let nativeRun = 0;
function driverNative() {
  if (nativeGps === undefined) {
    const C = window.Capacitor;
    nativeGps = APP && C && C.registerPlugin && C.isPluginAvailable && C.isPluginAvailable('DriverGps') ? C.registerPlugin('DriverGps') : null;
  }
  return nativeGps;
}
// its run on the road: the GPS on for it; none: off. The line of the page says which.
async function driverGpsFor(runs, line) {
  const gps = driverNative();
  if (!gps) return;
  const r = runs.find((x) => x.status === 'S');
  try {
    if (r && nativeRun !== r.id) {
      await gps.start({ server, token: session.token, run: r.id });
      nativeRun = r.id;
    } else if (!r && nativeRun) {
      await gps.stop();
      nativeRun = 0;
    }
  } catch (e) {
    line.textContent = '⚠ ' + (e.message || e);
    line.className = 'neg';
    return;
  }
  line.textContent = nativeRun ? '📡 Η θέση σας στέλνεται στο μαγαζί (GPS), και πίσω από το Google Maps.' : '';
}
async function driverPage() {
  const out = el('div');
  show(el('h1', {}, 'Διανομή'), out);
  const call = async (path, body) => {
    try { await api(path, body); await draw(); } catch (e) { fail(e); }
  };
  async function draw() {
    if (!location.hash.startsWith('#/driver')) { clearInterval(driverTimer); driverTimer = null; return; }
    let d;
    try { d = await api('driver'); } catch (e) { fail(e); return; }
    const gpsLine = el('p', { class: 'muted' });
    driverGpsFor(d.runs, gpsLine);
    out.replaceChildren(gpsLine, ...(d.runs.length ? d.runs.map((r) => {
      const left = r.stops.filter((s) => s.status === 'P');
      // the whole route in Google Maps: the stops left, in their order (its waypoints: up to 9)
      const route = left.length ? 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination='
        + `${left[left.length - 1].lat},${left[left.length - 1].lon}`
        + (left.length > 1 ? '&waypoints=' + left.slice(0, -1).slice(0, 9).map((s) => `${s.lat},${s.lon}`).join('%7C') : '') : null;
      return el('section', { class: 'panel' },
        el('h2', {}, `${r.vehicle} · ${RUN_ST[r.status]}`, el('span', { class: 'badge' }, `${r.stops.length - left.length}/${r.stops.length}`)),
        el('p', { class: 'row' },
          r.status === 'P' ? el('button', { type: 'button', class: 'primary', onclick: () => call(`driver/runs/${r.id}/start`, {}) }, 'Ξεκινάω') : null,  // (draw: its GPS on)
          route ? el('a', { class: 'button', href: route, target: '_blank', rel: 'noopener' }, 'Όλη η διαδρομή στον χάρτη') : null),
        r.stops.map((s) => el('div', { class: 'stop' + (s.status !== 'P' ? ' done' : '') },
          el('div', { class: 'stop-head' }, el('strong', {}, `${s.seq}. ${s.name}`), el('span', { class: 'badge' }, STOP_ST[s.status])),
          el('div', {}, s.address),
          el('div', { class: 'muted' }, [windowText(s) ? 'Ώρες ' + windowText(s) : null, s.eta ? 'άφιξη ~' + hhmi(s.eta) : null,
            money(s.total) + ' €', s.notes].filter(Boolean).join(' · ')),
          s.note ? el('div', { class: 'neg' }, s.note) : null,
          s.status === 'P' ? el('p', { class: 'row' },
            el('a', { class: 'button', href: navUrl(s.lat, s.lon), target: '_blank', rel: 'noopener' }, '📍 Πλοήγηση'),
            el('a', { class: 'button', href: 'tel:' + s.phone }, '📞 ' + s.phone),
            r.status === 'S' ? el('button', { type: 'button', class: 'primary', onclick: () => call(`driver/stops/${s.id}`, { status: 'D' }) }, '✓ Παραδόθηκε') : null,
            r.status === 'S' ? el('button', {
              type: 'button', class: 'danger',
              onclick: () => { const n = prompt('Γιατί δεν παραδόθηκε;'); if (n) call(`driver/stops/${s.id}`, { status: 'F', note: n }); },
            }, '✗ Όχι') : null) : null)));
    }) : [el('p', { class: 'muted' }, 'Κανένα δρομολόγιο για σήμερα.')]));
  }
  await draw();
  if (!driverTimer) driverTimer = setInterval(draw, 60000);
  // its GPS, when the browser gives it (a secure page: https, or the app; on http: not offered), every 20 s
  if (navigator.geolocation && window.isSecureContext && !driverGps && !driverNative()) {
    let last = 0;
    driverGps = navigator.geolocation.watchPosition(async (pos) => {
      if (Date.now() - last < 20000 || !location.hash.startsWith('#/driver')) return;
      last = Date.now();
      try {
        const d = await api('driver');
        const r = d.runs.find((x) => x.status === 'S');
        if (r) await api(`driver/runs/${r.id}/position`, { lat: pos.coords.latitude, lon: pos.coords.longitude });
      } catch (e) { /* the next time */ }
    }, () => { /* no GPS: the shop sees no position */ }, { enableHighAccuracy: true, maximumAge: 10000 });
  }
}

// -- the office: the documents but the retail receipts (as the form «Τιμολόγια»), the receipts and
// payments (as «Εισπράξεις και πληρωμές») ---------------------------------------------------------
const DOC_ST = { D: 'πρόχειρο', P: 'καταχωρημένο', C: 'ακυρωμένο' };
let docTypes = null;
async function kinds() {
  if (!docTypes) docTypes = (await api('doc-types')).rows.filter((t) => t.code !== 'ALP');
  return docTypes;
}
let partnerLists = {};
async function partnersOf(kind) {           // customers / suppliers: [{id, name}]
  if (!partnerLists[kind]) partnerLists[kind] = (await api(kind + '?limit=500')).rows.filter((x) => x.active !== 'N');
  return partnerLists[kind];
}
function options(rows, value, text, chosen, empty) {
  return [empty ? el('option', { value: '' }, empty) : null,
    ...rows.map((x) => el('option', { value: x[value], selected: String(x[value]) === String(chosen) }, text(x)))];
}
const docText = (x) => `${x.doc_type} ${x.doc_no || '(πρόχειρο)'}`;

async function docsPage(params) {
  let types;
  try { types = await kinds(); } catch (e) { fail(e); return; }
  const type = el('select', { name: 'type' }, options(types, 'code', (t) => `${t.code} ${t.name}`, params.get('type') || 'DAP'));
  const partner = el('select', { name: 'partner' });
  const pay = el('select', { name: 'payment' }, [['CREDIT', 'Πίστωση'], ['CASH', 'Μετρητά'], ['CARD', 'Κάρτα']]
    .map(([v, t]) => el('option', { value: v }, t)));
  const date = el('input', { name: 'doc_date', type: 'date', value: isoToday() });
  // a transfer (DEN): from a warehouse to another, no partner, no payment
  const fromWh = el('select', { name: 'warehouse_id' });
  const toWh = el('select', { name: 'to_warehouse_id' });
  let whs = [];
  try { whs = (await api('warehouses')).rows.filter((w) => w.active === 'Y'); } catch (e) { whs = []; }
  fromWh.replaceChildren(...options(whs, 'id', (w) => `${w.code} ${w.name}`, whs.length ? whs[0].id : ''));
  toWh.replaceChildren(...options(whs, 'id', (w) => `${w.code} ${w.name}`, whs.length > 1 ? whs[1].id : '', '— αποθήκη —'));
  const reason = el('select', { name: 'reason' }, Object.entries(REASONS).map(([k, v]) => el('option', { value: k }, v)));
  const fill = async () => {
    const t = types.find((x) => x.code === type.value);
    const transfer = t.side === 'T';
    const consumption = t.code === 'DAN';
    partnerBox.hidden = transfer;
    payBox.hidden = transfer;
    fromBox.hidden = !transfer;
    toBox.hidden = !transfer || consumption;
    reasonBox.hidden = !consumption;
    fromBox.firstChild.textContent = consumption ? 'Αποθήκη' : 'Από αποθήκη';
    if (transfer) return;
    try {
      const rows = await partnersOf(t.side === 'S' ? 'customers' : 'suppliers');
      partner.replaceChildren(...options(rows, 'id', (x) => x.name, partner.value, t.side === 'S' ? '— πελάτης —' : '— προμηθευτής —'));
    } catch (e) { fail(e); }
  };
  const partnerBox = el('label', { class: 'grow' }, 'Πελάτης / προμηθευτής', partner);
  const payBox = el('label', {}, 'Πληρωμή', pay);
  const fromBox = el('label', {}, 'Από αποθήκη', fromWh);
  const toBox = el('label', {}, 'Προς αποθήκη', toWh);
  const reasonBox = el('label', {}, 'Αιτία', reason);
  reasonBox.hidden = true;
  type.addEventListener('change', fill);
  const form = el('form', {
    class: 'panel row',
    onsubmit: async (ev) => {
      ev.preventDefault();
      const t = types.find((x) => x.code === type.value);
      const body = { doc_type: t.code, payment: pay.value, doc_date: date.value || null };
      if (t.code === 'DAN') {
        body.warehouse_id = Number(fromWh.value);
        body.reason = reason.value;
      } else if (t.side === 'T') {
        body.warehouse_id = Number(fromWh.value);
        body.to_warehouse_id = toWh.value ? Number(toWh.value) : null;
      } else if (partner.value) body[t.side === 'S' ? 'customer_id' : 'supplier_id'] = Number(partner.value);
      try {
        const d = await api('docs', body);
        location.hash = '#/doc/' + d.id;
      } catch (e) { fail(e); }
    },
  }, el('label', {}, 'Είδος', type), partnerBox, fromBox, toBox, reasonBox,
  payBox, el('label', {}, 'Ημερομηνία', date), el('button', { class: 'primary', type: 'submit' }, 'Νέο'));
  // the notes not in an invoice yet: an invoice of one of them
  const notes = el('div');
  api('docs/notes').then((r) => notes.replaceChildren(r.rows.length ? el('details', {},
    el('summary', {}, `Δελτία χωρίς τιμολόγιο (${r.rows.length})`),
    table([['Δελτίο'], ['Ημερομηνία'], ['Πελάτης / προμηθευτής'], ['Σύνολο', 'num'], ['']], r.rows.map((x) => el('tr', {},
      el('td', {}, el('a', { href: '#/doc/' + x.id }, docText(x))), el('td', {}, day(x.doc_date)), el('td', { class: 'wrap' }, x.partner),
      num(x.total), el('td', { class: 'num' }, el('button', {
        type: 'button',
        onclick: async () => {
          try { location.hash = '#/doc/' + (await api('docs', { from_note: x.id })).id; } catch (e) { fail(e); }
        },
      }, 'Τιμολόγιο')))))) : '')).catch(fail);
  // the list: by kind and state, a search, in pages
  const fType = el('select', { 'aria-label': 'Είδος' }, options(types, 'code', (t) => t.code + ' ' + t.name, params.get('ft') || '', 'Όλα τα είδη'));
  const fSt = el('select', { 'aria-label': 'Κατάσταση' }, options(Object.entries(DOC_ST).map(([k, v]) => ({ k, v })), 'k', (x) => x.v, '', 'Όλες'));
  const q = el('input', { type: 'search', placeholder: 'πελάτης, προμηθευτής ή αριθμός' });
  const out = el('div');
  const go = async (offset = 0) => {
    try {
      const r = await api(`docs?limit=${pageSize}&offset=${Math.max(0, offset)}&type=${fType.value}&status=${fSt.value}&q=` + encodeURIComponent(q.value.trim()));
      out.replaceChildren(pager(r.total, r.offset, r.limit, go), table([['Παραστατικό'], ['Ημερομηνία'], ['Πελάτης / προμηθευτής'], ['Κατάσταση', 'hide-phone'], ['Σύνολο', 'num'], ['Στο τιμολόγιο', 'hide-phone']],
        r.rows.map((x) => el('tr', { class: 'click', onclick: () => { location.hash = '#/doc/' + x.id; } },
          el('td', {}, docText(x)), el('td', {}, day(x.doc_date)), el('td', { class: 'wrap' }, x.partner || ''),
          el('td', { class: 'hide-phone' }, DOC_ST[x.status]), num(x.total), el('td', { class: 'hide-phone' }, x.invoice_text || '')))));
    } catch (e) { fail(e); }
  };
  [fType, fSt].forEach((e) => e.addEventListener('change', () => go(0)));
  let timer;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => go(0), 300); });
  show(el('h1', {}, 'Τιμολόγια και δελτία'), form, notes,
    el('div', { class: 'panel row' }, el('label', {}, 'Είδος', fType), el('label', {}, 'Κατάσταση', fSt), el('label', { class: 'grow' }, 'Αναζήτηση', q)), out);
  await fill();
  go(0);
}

async function docPage(id) {
  const title = el('h1', {}, 'Παραστατικό');
  const head = el('div', { class: 'panel' });
  const lines = el('div');
  const actions = el('div', { class: 'row' });
  const code = el('input', { name: 'code', autocomplete: 'off', placeholder: 'barcode, κωδικός ή περιγραφή' });
  const n = el('input', { name: 'qty', type: 'number', step: 'any', min: '0', value: '1', class: 'w6' });
  const price = el('input', { name: 'price', type: 'number', step: '0.0001', min: '0', placeholder: 'αυτόματη', class: 'w8' });
  const disc = el('input', { name: 'discount', type: 'number', step: '0.01', min: '0', max: '100', value: '0', class: 'w6' });
  const exp = el('input', { name: 'expires', type: 'date' });
  const priceBox = el('label', {}, 'Τιμή', price);
  const discBox = el('label', {}, 'Έκπτ. %', disc);
  const expBox = el('label', {}, 'Λήξη', exp);
  const lot = el('input', { name: 'lot', maxlength: 40, class: 'w8', autocomplete: 'off' });
  const lotBox = el('label', {}, 'Παρτίδα', lot);
  const found = el('div');
  const extra = el('div');
  let d = null;
  const run = async (path, body) => {
    try {
      d = path === '' ? await api('docs/' + id) : await api(`docs/${id}/${path}`, body);
      draw();
      return d;
    } catch (e) { fail(e); return null; }
  };
  const addLine = async (c) => {
    const body = { code: c, qty: Number(n.value || 1), discount: Number(disc.value || 0) };
    if (price.value !== '') body.price = Number(price.value);
    if (receiving() && exp.value) body.expires = exp.value;
    if (receiving() && lot.value.trim()) body.lot = lot.value.trim();
    if (await run('lines', body)) { code.value = ''; n.value = '1'; price.value = ''; disc.value = '0'; exp.value = ''; lot.value = ''; found.replaceChildren(); }
    code.focus();
  };
  // goods received from a supplier (DPA, TAD): each line its date of expiry
  const receiving = () => d && d.side === 'P' && d.stock_sign === 1;
  const reasonPick = () => el('select', {
    'aria-label': 'Αιτία',
    onchange: (ev) => run('reason', { reason: ev.target.value }),
  }, Object.entries(REASONS).map(([k, v]) => el('option', { value: k, selected: (d.reason || 'USE') === k }, v)));
  const draw = () => {
    const draft = d.status === 'D';
    title.textContent = `${d.type_name} ${d.doc_no || '(πρόχειρο)'}`;
    expBox.hidden = !receiving();
    lotBox.hidden = !receiving();
    head.replaceChildren(el('dl', { class: 'kv' }, [
      ['Είδος', `${d.doc_type} ${d.type_name}`], ['Ημερομηνία', day(d.doc_date)], ['Κατάσταση', DOC_ST[d.status]],
      ...(d.doc_type === 'DAN' ? [['Αποθήκη', `${d.warehouse} ${d.warehouse_name}`], ['Αιτία', d.status === 'D' ? reasonPick() : REASONS[d.reason || 'USE']]]
        : d.side === 'T' ? [['Από αποθήκη', `${d.warehouse} ${d.warehouse_name}`], ['Προς αποθήκη', `${d.to_warehouse} ${d.to_warehouse_name}`]]
        : [[d.side === 'S' ? 'Πελάτης' : 'Προμηθευτής', d.partner], ['Πληρωμή', { CREDIT: 'πίστωση', CASH: 'μετρητά', CARD: 'κάρτα' }[d.payment]]]),
      ['Από', d.ref_text], ['Στο τιμολόγιο', d.invoice_text],
      ['Δελτία του', d.notes_in.length ? d.notes_in.map(docText).join(', ') : null],
      ...(d.side === 'T' ? [['Αξία στο κόστος', money(d.total)]] : [['Καθαρό', money(d.net)], ['ΦΠΑ', money(d.vat)], ['Σύνολο', money(d.total)]]),
      ['myDATA', d.mydata_type && d.status !== 'D' ? MYDATA_ST[d.mydata_state || ''] + (d.mydata_mark ? ' · MARK ' + d.mydata_mark : '')
        + (d.mydata_cancel_mark ? ' · ακύρωση ' + d.mydata_cancel_mark : '') : null],
      ['Λάθος myDATA', d.mydata_state === 'E' || d.mydata_state === 'Q' ? d.mydata_error : null]]
      .filter(([, v]) => v !== null && v !== undefined && v !== '').flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])));
    addForm.hidden = !draft;
    const withExp = receiving() && (draft || d.lines.some((x) => x.expires || x.lot));
    priceBox.hidden = d.side === 'T';                 // (a transfer: at cost, by the layers)
    discBox.hidden = d.side === 'T';
    lines.replaceChildren(d.lines.length ? table([['#'], ['Είδος'], ['Ποσότητα', 'num'], [d.side === 'T' ? 'Κόστος' : 'Τιμή', 'num'], ['Έκπτ. %', 'num hide-phone'],
      ...(withExp ? [['Λήξη'], ['Παρτίδα']] : []), ['Σύνολο', 'num'], ['']],
      d.lines.map((x) => {
        const setQ = (q) => run(`lines/${x.id}`, { qty: q });
        const q = draft && x.serial_tracked !== 'Y'
          ? el('input', { type: 'number', step: 'any', min: '0', value: x.qty, class: 'w6', 'aria-label': 'Ποσότητα ' + x.code, onchange: (ev) => setQ(Number(ev.target.value)) })
          : qty(x.qty);
        return el('tr', {}, el('td', {}, x.line_no),
          el('td', { class: 'wrap' }, `${x.code} ${x.name}`, x.serials ? el('div', { class: 'muted' }, x.serials) : null, expiredNote(x)),
          el('td', { class: 'num' }, q), num(x.price, (v) => nf2.format(v)), num(x.discount, qty, 'num hide-phone'),
          withExp ? el('td', {}, draft
            ? el('input', { type: 'date', value: x.expires ? x.expires.slice(0, 10) : '', 'aria-label': 'Λήξη ' + x.code, onchange: (ev) => run(`lines/${x.id}`, { expires: ev.target.value }) })
            : day(x.expires)) : null,
          withExp ? el('td', {}, draft
            ? el('input', { type: 'text', maxlength: 40, class: 'w8', value: x.lot || '', 'aria-label': 'Παρτίδα ' + x.code, onchange: (ev) => run(`lines/${x.id}`, { lot: ev.target.value }) })
            : x.lot ? el('a', { href: '#/expiry?lot=' + encodeURIComponent(x.lot) }, x.lot) : '') : null,
          num(x.total),
          el('td', { class: 'num' }, draft ? el('button', { type: 'button', class: 'danger', 'aria-label': 'Σβήσε ' + x.code, onclick: () => setQ(0) }, '×') : null));
      })) : el('p', { class: 'muted' }, draft ? 'Καμία γραμμή ακόμα.' : ''));
    const btn = (text, fn, cls) => el('button', { type: 'button', class: cls || null, onclick: fn }, text);
    const ask = (text, fn) => () => { if (confirm(text)) fn(); };
    const isInvoice = !!d.ref_type;
    const canInvoice = d.status === 'P' && !d.invoice_id && docTypes && docTypes.some((t) => t.ref_type === d.doc_type);
    actions.replaceChildren(...[
      draft && act('DOCS', 'POST') ? btn('Καταχώριση', ask('Καταχώριση;', async () => { if (await run('post', {})) toast('Καταχωρήθηκε με αριθμό ' + d.doc_no); }), 'primary') : null,
      draft ? btn('Σβήσε πρόχειρο', ask('Σβήσιμο του πρόχειρου;', async () => {
        try { await api(`docs/${id}/delete`, {}); location.hash = '#/docs'; } catch (e) { fail(e); }
      }), 'danger') : null,
      canInvoice ? btn('Τιμολόγιο από αυτό', async () => {
        try { location.hash = '#/doc/' + (await api('docs', { from_note: d.id })).id; } catch (e) { fail(e); }
      }, 'primary') : null,
      d.status === 'P' && d.partner_sign === 1          // an invoice (TPY, TAG, TDA, TAD): goods back
        ? btn('Επιστροφή', ask('Πρόχειρο δελτίο επιστροφής με τις γραμμές του;', async () => {
          try { location.hash = '#/doc/' + (await api(`docs/${id}/credit`, {})).id; toast('Κράτησε ό,τι γύρισε και καταχώρισέ το· μετά «Τιμολόγιο από αυτό» για το πιστωτικό'); } catch (e) { fail(e); }
        })) : null,
      // myDATA (an invoice or a credit note of a sale): sent now; its XML; a sent one: cancelled there first
      d.status === 'P' && d.mydata_type && d.mydata_state !== 'S' && d.mydata_state !== 'X'
        ? btn('Διαβίβαση στο myDATA', ask('Διαβίβαση στην ΑΑΔΕ (myDATA);', async () => {
          if (await run('mydata', {})) toast(d.mydata_state === 'S' ? 'Διαβιβάστηκε: MARK ' + d.mydata_mark : (d.mydata_error || 'Δεν διαβιβάστηκε'), d.mydata_state !== 'S');
        }), 'primary') : null,
      d.status === 'P' && d.mydata_type ? btn('XML myDATA', async () => {
        try { mydataXml.replaceChildren(el('pre', { class: 'xml' }, (await api(`docs/${id}/mydata`)).xml)); } catch (e) { fail(e); }
      }) : null,
      d.status !== 'D' ? btn('Εκτύπωση', () => printDoc(d)) : null,
      draft && d.doc_type === 'DPA' && d.lines.length ? btn('Εκτύπωση παραγγελίας', () => printDoc(d)) : null,
      !act('DOCS', 'CANCEL') ? null : d.status === 'P' && d.mydata_state === 'S'
        ? btn('Ακύρωση (και στο myDATA)', ask('Ακύρωση στην ΑΑΔΕ (myDATA) και εδώ;', () => run('mydata/cancel', {})), 'danger')
        : d.status === 'P' ? btn('Ακύρωση', ask('Ακύρωση του παραστατικού;', () => run('cancel', {})), 'danger') : null,
    ].filter(Boolean));
    // a draft invoice: one more note of its partner, of its kind of note
    extra.replaceChildren();
    if (draft && isInvoice) {
      const who = d.customer_id ? 'customer_id=' + d.customer_id : 'supplier_id=' + d.supplier_id;
      api(`docs/notes?type=${d.ref_type}&${who}`).then((r) => extra.replaceChildren(r.rows.length ? el('div', { class: 'panel' },
        el('h2', {}, 'Από δελτίο'), table([['Δελτίο'], ['Ημερομηνία'], ['Σύνολο', 'num'], ['']], r.rows.map((x) => el('tr', {},
          el('td', {}, docText(x)), el('td', {}, day(x.doc_date)), num(x.total),
          el('td', { class: 'num' }, el('button', { type: 'button', onclick: () => run('notes', { note_id: x.id }) }, 'Βάλε')))))) : '')).catch(fail);
    }
  };
  const addForm = el('form', {
    class: 'panel row scan',
    onsubmit: async (ev) => {
      ev.preventDefault();
      const v = code.value.trim();
      if (!v) return;
      try {
        const r = await api('items?limit=10&q=' + encodeURIComponent(v));
        const one = r.rows.find((x) => x.code.toUpperCase() === v.toUpperCase() || x.barcode === v) || (r.total === 1 ? r.rows[0] : null);
        if (one) await addLine(one.code);
        else if (!r.rows.length) toast('Δεν βρέθηκε: ' + v, true);
        else {
          found.replaceChildren(table([['Κωδικός'], ['Περιγραφή'], ['Απόθεμα', 'num'], ['']], r.rows.map((x) => el('tr', {},
            el('td', {}, x.code), el('td', { class: 'wrap' }, x.name), num(x.stock, qty),
            el('td', { class: 'num' }, el('button', { type: 'button', onclick: () => addLine(x.code) }, '+'))))));
        }
      } catch (e) { fail(e); }
    },
  }, el('label', { class: 'grow' }, 'Είδος (Enter)', code), camera(code), el('label', {}, 'Ποσότητα', n), priceBox,
  discBox, expBox, lotBox, el('button', { class: 'primary', type: 'submit' }, 'Βάλε γραμμή'));
  try { await kinds(); } catch (e) { /* the buttons without it */ }
  const mydataXml = el('div');
  show(title, head, addForm, found, lines, extra, actions, mydataXml, el('p', {}, el('a', { href: '#/docs' }, 'Όλα τα παραστατικά')));
  await run('');
  if (d && d.status === 'D') code.focus();
}

async function paymentsPage() {
  const kind = el('select', { name: 'kind' }, el('option', { value: 'R' }, 'Είσπραξη από πελάτη'), el('option', { value: 'P' }, 'Πληρωμή σε προμηθευτή'));
  const partner = el('select', { name: 'partner_id', required: true });
  const amount = el('input', { name: 'amount', type: 'number', step: '0.01', min: '0.01', required: true, class: 'w8' });
  const method = el('select', { name: 'method' }, [['CASH', 'Μετρητά'], ['CARD', 'Κάρτα'], ['BANK', 'Έμβασμα']].map(([v, t]) => el('option', { value: v }, t)));
  const date = el('input', { name: 'pay_date', type: 'date', value: isoToday() });
  const notes = el('input', { name: 'notes', autocomplete: 'off' });
  const reg = el('select', { name: 'register' }, el('option', { value: '' }, '—'));
  // by bank: its account (else the default one)
  const bank = el('select', { name: 'bank_account' });
  const bankLabel = el('label', {}, 'Λογαριασμός', bank);
  const bankSync = () => { bankLabel.hidden = method.value !== 'BANK' || !bank.options.length; };
  method.addEventListener('change', bankSync);
  if (may('BANK')) {
    api('bank').then((r) => {
      bank.replaceChildren(...r.rows.filter((a) => a.active === 'Y').map((a) => el('option', { value: a.code, selected: a.code === r.default }, `${a.code} ${a.name}`)));
      bankSync();
    }).catch(fail);
  }
  api('pos').then((r) => r.rows.forEach((x) => reg.append(el('option', { value: x.code }, `${x.code} ${x.name}`)))).catch(fail);
  const balance = el('span', { class: 'muted' });
  const fill = async () => {
    try {
      const rows = await partnersOf(kind.value === 'R' ? 'customers' : 'suppliers');
      partner.replaceChildren(...options(rows, 'id', (x) => x.name, '', kind.value === 'R' ? '— πελάτης —' : '— προμηθευτής —'));
      method.value = kind.value === 'R' ? 'CASH' : 'BANK';
      bankSync();
      balance.textContent = '';
    } catch (e) { fail(e); }
  };
  kind.addEventListener('change', fill);
  partner.addEventListener('change', async () => {
    balance.textContent = '';
    if (!partner.value) return;
    try {
      const x = await api((kind.value === 'R' ? 'customers/' : 'suppliers/') + partner.value);
      balance.textContent = (kind.value === 'R' ? 'Χρωστάει: ' : 'Του χρωστάμε: ') + money(x.balance);
    } catch (e) { fail(e); }
  });
  const out = el('div');
  const go = async (offset = 0) => {
    try {
      const r = await api(`payments?limit=${pageSize}&offset=${Math.max(0, offset)}`);
      out.replaceChildren(pager(r.total, r.offset, r.limit, go), table([['Ημερομηνία'], ['Είδος'], ['Πελάτης / προμηθευτής'], ['Τρόπος', 'hide-phone'], ['Ποσό', 'num'], ['']],
        r.rows.map((x) => el('tr', { class: x.status === 'C' ? 'cancelled' : null }, el('td', {}, day(x.pay_date)),
          el('td', {}, x.kind === 'R' ? 'Είσπραξη' : 'Πληρωμή'), el('td', { class: 'wrap' }, x.partner + (x.notes ? ' · ' + x.notes : '')),
          el('td', { class: 'hide-phone' }, { CASH: 'μετρητά', CARD: 'κάρτα', BANK: 'έμβασμα' }[x.method] + (x.register ? ' (' + x.register + ')' : '') + (x.bank_account ? ' (' + x.bank_account + ')' : '')),
          num(x.amount), el('td', { class: 'num' }, x.status === 'C' ? 'ακυρώθηκε' : !act('PAYMENTS', 'CANCEL') ? '' : el('button', {
            type: 'button', class: 'danger',
            onclick: async () => {
              if (!confirm('Ακύρωση της κίνησης;')) return;
              try { await api(`payments/${x.id}/cancel`, {}); go(r.offset); } catch (e) { fail(e); }
            },
          }, 'Ακύρωση'))))));
    } catch (e) { fail(e); }
  };
  const form = el('form', {
    class: 'panel row',
    onsubmit: async (ev) => {
      ev.preventDefault();
      try {
        const p = await api('payments', {
          kind: kind.value, partner_id: Number(partner.value), amount: Number(amount.value), method: method.value,
          pay_date: date.value || null, notes: notes.value.trim() || null, register: reg.value || null,
          bank_account: method.value === 'BANK' && bank.value ? bank.value : null,
        });
        toast(`${p.kind === 'R' ? 'Είσπραξη' : 'Πληρωμή'} ${money(p.amount)}: καταχωρήθηκε`);
        amount.value = '';
        notes.value = '';
        partner.dispatchEvent(new Event('change'));
        go(0);
      } catch (e) { fail(e); }
    },
  }, el('label', {}, 'Κίνηση', kind), el('label', { class: 'grow' }, 'Πελάτης / προμηθευτής', partner, balance),
  el('label', {}, 'Ποσό', amount), el('label', {}, 'Τρόπος', method), bankLabel, el('label', {}, 'Ημερομηνία', date),
  el('label', {}, 'Ταμείο (μετρητά/κάρτα)', reg), el('label', { class: 'grow' }, 'Σημείωση', notes),
  el('button', { class: 'primary', type: 'submit' }, 'Καταχώριση'));
  show(el('h1', {}, 'Εισπράξεις και πληρωμές'), form, out);
  await fill();
  go(0);
}

// -- the bank accounts (MM_BANK): their balances; one: its ledger with the carry-over (no closing or opening of a
// year: «Από μεταφορά» is the moves before the period), the moves by hand; the change of the year beside them
const BANK_KIND = { OPEN: 'Αρχικό υπόλοιπο', PAYMENT: 'Είσπραξη/πληρωμή', DEPOSIT: 'Κατάθεση μετρητών', WITHDRAW: 'Ανάληψη μετρητών',
  TRANSFER: 'Μεταφορά', FEE: 'Έξοδα τράπεζας', INTEREST: 'Τόκοι', OTHER: 'Άλλη' };
async function bankPage() {
  const accounts = act('BANK', 'ACCOUNTS');
  const out = el('div');
  const figs = el('div', { class: 'figs' });
  const f = {
    code: el('input', { name: 'code', maxlength: 20, class: 'w8', placeholder: 'π.χ. BANK1', required: true }),
    name: el('input', { name: 'name', maxlength: 100, placeholder: 'π.χ. Λογαριασμός όψεως', required: true }),
    bank: el('input', { name: 'bank', maxlength: 100, placeholder: 'η τράπεζα' }),
    iban: el('input', { name: 'iban', maxlength: 42, class: 'w20', placeholder: 'GR.. .... .... ....', autocomplete: 'off' }),
    sort_no: el('input', { name: 'sort_no', type: 'number', min: 0, max: 9999, class: 'w6', value: 100 }),
    active: el('input', { name: 'active', type: 'checkbox', checked: true }),
  };
  const fill = (a) => {
    ['code', 'name', 'bank', 'iban', 'sort_no'].forEach((k) => { f[k].value = a ? (a[k] ?? '') : (k === 'sort_no' ? 100 : ''); });
    f.active.checked = !a || a.active === 'Y';
    f.code.focus();
  };
  const iban = (s) => (s ? s.replace(/(.{4})/g, '$1 ').trim() : '');
  const load = async (r) => {
    try {
      r = r || await api('bank');
      const act_ = r.rows.filter((a) => a.active === 'Y');
      figs.replaceChildren(
        el('div', { class: 'fig' }, el('div', { class: 'fig-label' }, 'Σύνολο στις τράπεζες σήμερα'),
          el('div', { class: 'fig-value' }, money(act_.reduce((x, a) => x + a.balance, 0)) + ' €')),
        el('div', { class: 'fig' }, el('div', { class: 'fig-label' }, 'Λογαριασμοί'), el('div', { class: 'fig-value' }, String(act_.length)),
          r.default ? el('div', { class: 'fig-note' }, 'τα εμβάσματα χωρίς λογαριασμό πάνε στον ' + r.default) : null),
        r.unattached.n ? el('div', { class: 'fig fig-bad' }, el('div', { class: 'fig-label' }, 'Εμβάσματα χωρίς λογαριασμό'),
          el('div', { class: 'fig-value' }, String(r.unattached.n)), el('div', { class: 'fig-note' }, money(r.unattached.amount) + ' € (πριν από τους λογαριασμούς)')) : null);
      out.replaceChildren(r.rows.length ? table([['Λογαριασμός'], ['Τράπεζα', 'hide-phone'], ['IBAN', 'hide-phone'], ['Υπόλοιπο', 'num'], ['Τελευταία κίνηση', 'hide-phone'], accounts ? [''] : null].filter(Boolean),
        r.rows.map((a) => el('tr', { class: a.active === 'Y' ? null : 'cancelled', 'data-code': a.code },
          el('td', {}, el('a', { href: '#/bank/' + encodeURIComponent(a.code) }, a.name), el('div', { class: 'muted' }, a.code + (a.active === 'Y' ? '' : ' · ανενεργός'))),
          el('td', { class: 'hide-phone' }, a.bank || ''), el('td', { class: 'hide-phone mono' }, iban(a.iban)),
          num(a.balance), el('td', { class: 'hide-phone' }, day(a.last_move)),
          accounts ? el('td', {}, el('button', { type: 'button', onclick: () => fill(a) }, 'Αλλαγή')) : null)))
        : el('p', { class: 'muted' }, 'Κανένας λογαριασμός ακόμα.'));
    } catch (e) { fail(e); }
  };
  show(el('h1', {}, 'Τράπεζες'), el('p', { class: 'muted' }, 'Χωρίς κλείσιμο και άνοιγμα χρήσης: το υπόλοιπο της 1/1 είναι οι κινήσεις πριν από αυτήν («Από μεταφορά»). ',
    may('YEAR_END') ? el('a', { href: '#/reports/year-end' }, 'Αλλαγή χρόνου') : null), figs, out,
  accounts ? el('section', { class: 'panel' }, el('h2', {}, 'Νέος λογαριασμός ή αλλαγή (ίδιος κωδικός: αλλαγή)'), el('form', {
    class: 'row',
    onsubmit: async (ev) => {
      ev.preventDefault();
      try {
        await load(await api('bank', { code: f.code.value.trim(), name: f.name.value.trim(), bank: f.bank.value.trim() || null,
          iban: f.iban.value.trim() || null, sort_no: Number(f.sort_no.value || 100), active: f.active.checked ? 'Y' : 'N' }));
        toast('Ο λογαριασμός αποθηκεύτηκε');
        fill(null);
      } catch (e) { fail(e); }
    },
  }, el('label', {}, 'Κωδικός', f.code), el('label', {}, 'Όνομα', f.name), el('label', {}, 'Τράπεζα', f.bank), el('label', {}, 'IBAN', f.iban),
  el('label', {}, 'Σειρά', f.sort_no), el('label', { class: 'check' }, f.active, 'Ενεργός'),
  el('button', { class: 'primary', type: 'submit' }, 'Αποθήκευση'))) : null);
  await load();
}

async function bankAccountPage(code, params) {
  const from = el('input', { type: 'date', name: 'from', value: params.get('from') || isoYearStart() });
  const to = el('input', { type: 'date', name: 'to', value: params.get('to') || isoToday() });
  const title = el('h1', {}, 'Λογαριασμός ' + code);
  const head = el('p', { class: 'muted' });
  const out = el('div');
  const moves = act('BANK', 'MOVE');
  let regs = [];
  let others = [];
  const go = async () => {
    try {
      const r = await api(`bank/${encodeURIComponent(code)}?from=${from.value}&to=${to.value}`);
      title.textContent = r.name;
      head.textContent = [r.code, r.bank, r.iban ? r.iban.replace(/(.{4})/g, '$1 ').trim() : null].filter(Boolean).join(' · ');
      const line = (label, v, cls) => el('tr', { class: cls }, el('td', {}), el('td', {}, el('strong', {}, label)), el('td', { class: 'hide-phone' }),
        el('td', { class: 'num' }), el('td', { class: 'num' }), num(v), el('td', {}));
      out.replaceChildren(table([['Ημερομηνία'], ['Κίνηση'], ['Από', 'hide-phone'], ['Μπήκαν', 'num'], ['Βγήκαν', 'num'], ['Υπόλοιπο', 'num'], ['']], [
        line('Από μεταφορά', r.open, 'carry'),
        ...r.rows.map((m) => el('tr', { class: m.status === 'C' ? 'cancelled' : null, 'data-id': m.id },
          el('td', {}, day(m.move_date), m.matched ? el('span', { class: 'ok', title: 'Στο αντίγραφο της τράπεζας' }, ' ✓') : null),
          el('td', { class: 'wrap' }, m.partner || BANK_KIND[m.kind] || m.kind, m.note || m.payment_notes ? el('div', { class: 'muted' }, m.note || m.payment_notes) : null),
          el('td', { class: 'hide-phone' }, m.register ? 'ταμείο ' + m.register : m.created_by || ''),
          num(m.amount > 0 ? m.amount : null), num(m.amount < 0 ? -m.amount : null), m.status === 'C' ? el('td', { class: 'num' }, 'ακυρώθηκε') : num(m.balance),
          el('td', {}, m.status === 'P' && moves && !m.payment_id ? el('button', {
            type: 'button', class: 'danger',
            onclick: async () => {
              if (!confirm('Ακύρωση της κίνησης;')) return;
              try { await api(`bank-moves/${m.id}/cancel`, {}); go(); } catch (e) { fail(e); }
            },
          }, 'Ακύρωση') : m.payment_id ? el('a', { href: '#/payments' }, 'εισπράξεις') : null))),
        line('Σύνολα', null, 'carry'),
        line('Σε μεταφορά', r.close, 'carry'),
      ]));
      // the totals in the line of «Σύνολα»
      const tot = out.querySelectorAll('tr.carry')[1].children;
      tot[3].textContent = money(r.in);
      tot[4].textContent = money(r.out);
      tot[5].textContent = '';
    } catch (e) { fail(e); }
  };
  const amount = el('input', { name: 'amount', type: 'number', step: '0.01', min: '0.01', required: true, class: 'w8' });
  const kind = el('select', { name: 'kind' }, [['DEPOSIT', 'Κατάθεση μετρητών'], ['WITHDRAW', 'Ανάληψη μετρητών'], ['TRANSFER', 'Μεταφορά σε άλλο λογαριασμό'],
    ['FEE', 'Έξοδα τράπεζας'], ['INTEREST', 'Τόκοι'], ['OTHER_IN', 'Άλλη: μπήκαν'], ['OTHER_OUT', 'Άλλη: βγήκαν'], ['OPEN', 'Αρχικό υπόλοιπο']]
    .filter(([k]) => k !== 'OPEN' || act('BANK', 'ACCOUNTS')).map(([k, t]) => el('option', { value: k }, t)));
  const date = el('input', { name: 'date', type: 'date', value: isoToday() });
  const reg = el('select', { name: 'register' }, el('option', { value: '' }, '— όχι από ταμείο —'));
  const toAcc = el('select', { name: 'to' });
  const note = el('input', { name: 'note', maxlength: 200, autocomplete: 'off' });
  const regLabel = el('label', {}, 'Ταμείο (ανοιχτό Ζ)', reg);
  const toLabel = el('label', {}, 'Προς', toAcc);
  const sync = () => {
    regLabel.hidden = !['DEPOSIT', 'WITHDRAW'].includes(kind.value);
    toLabel.hidden = kind.value !== 'TRANSFER';
  };
  kind.addEventListener('change', sync);
  const form = moves ? el('section', { class: 'panel' }, el('h2', {}, 'Νέα κίνηση'), el('form', {
    class: 'row',
    onsubmit: async (ev) => {
      ev.preventDefault();
      const k = kind.value;
      const a = Number(amount.value);
      const body = { amount: k === 'OTHER_OUT' ? -a : a, date: date.value || null, note: note.value.trim() || null };
      const path = { DEPOSIT: 'deposit', WITHDRAW: 'withdraw', TRANSFER: 'transfer', OPEN: 'open' }[k] || 'moves';
      if (path === 'moves') body.kind = k.startsWith('OTHER') ? 'OTHER' : k;
      if (path === 'deposit' || path === 'withdraw') body.register = reg.value || null;
      if (path === 'transfer') body.to = toAcc.value;
      try {
        await api(`bank/${encodeURIComponent(code)}/${path}`, body);
        toast('Η κίνηση καταχωρήθηκε');
        amount.value = '';
        note.value = '';
        go();
      } catch (e) { fail(e); }
    },
  }, el('label', {}, 'Κίνηση', kind), el('label', {}, 'Ποσό', amount), el('label', {}, 'Ημερομηνία', date), regLabel, toLabel,
  el('label', { class: 'grow' }, 'Σημείωση', note), el('button', { class: 'primary', type: 'submit' }, 'Καταχώριση'))) : null;
  show(title, head, el('form', { class: 'panel row', onsubmit: (ev) => { ev.preventDefault(); go(); } },
    el('label', {}, 'Από', from), el('label', {}, 'Έως', to), el('button', { class: 'primary', type: 'submit' }, 'Εμφάνιση'),
    el('a', { href: `#/bank/${encodeURIComponent(code)}/reconcile` }, 'Συμφωνία με την τράπεζα'),
    el('a', { href: '#/bank' }, '← Τράπεζες')), out, form);
  sync();
  if (moves) {
    try {
      regs = (await api('pos')).rows;
      regs.forEach((x) => reg.append(el('option', { value: x.code }, `${x.code} ${x.name}`)));
      others = (await api('bank')).rows.filter((a) => a.code !== code.toUpperCase() && a.active === 'Y');
      toAcc.replaceChildren(...others.map((a) => el('option', { value: a.code }, `${a.code} ${a.name}`)));
      if (!others.length) kind.querySelector('option[value=TRANSFER]').remove();
    } catch (e) { fail(e); }
  }
  await go();
}

// the reconciliation with the bank: a statement of it (a CSV of its site), its lines matched to the moves
// here (by themselves: the same amount, the closest day), the rest by hand: matched, a new move (charges,
// interest), a receipt or payment, ignored; and the moves here not in it
const STMT_STATUS = { N: 'χωρίς ταίριασμα', M: 'ταιριασμένη', I: 'αγνοήθηκε' };
async function readText(file) {           // UTF-8, else the Greek of Windows (1253) of many banks
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return new TextDecoder('windows-1253').decode(buf); }
}
async function bankReconcilePage(code, params) {
  const back = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const from = el('input', { type: 'date', name: 'from', value: params.get('from') || back });
  const to = el('input', { type: 'date', name: 'to', value: params.get('to') || isoToday() });
  const title = el('h1', {}, 'Συμφωνία ' + code);
  const head = el('p', { class: 'muted' });
  const result = el('div');
  const out = el('div');
  const can = act('BANK', 'RECONCILE');
  const pays = act('PAYMENTS', 'CREATE');
  const enc = encodeURIComponent(code);
  const post = async (path, body, msg) => {
    try { await api(path, body || {}); if (msg) toast(msg); await go(); } catch (e) { fail(e); }
  };
  const moveText = (m) => m.partner || BANK_KIND[m.kind || m.move_kind] || m.kind || m.move_kind;
  // a line not matched: its actions (a move of the same amount; a new move; a receipt/payment; ignore)
  const actions = (l, moves) => {
    if (!can) return el('td', {});
    const same = moves.filter((m) => Math.abs(m.amount - l.amount) < 0.005);
    const box = el('div', { class: 'row' });
    if (same.length) {
      const pick = el('select', { 'aria-label': 'Κίνηση' }, same.map((m) => el('option', { value: m.id }, `${day(m.move_date)} ${moveText(m)}`)));
      box.append(pick, el('button', { type: 'button', class: 'primary', onclick: () => post(`bank-stmt/${l.id}/match`, { move: Number(pick.value) }, 'Ταίριαξε') }, 'Ταίριασμα'));
    }
    const kinds = l.amount < 0 ? [['FEE', 'Έξοδα τράπεζας'], ['OTHER', 'Άλλη κίνηση']] : [['INTEREST', 'Τόκοι'], ['OTHER', 'Άλλη κίνηση']];
    kinds.forEach(([k, t]) => box.append(el('button', { type: 'button', onclick: () => post(`bank-stmt/${l.id}/move`, { kind: k }, 'Η κίνηση καταχωρήθηκε') }, t)));
    if (pays) {
      const kind = l.amount > 0 ? 'customers' : 'suppliers';
      box.append(el('button', {
        type: 'button',
        onclick: async (ev) => {
          const b = ev.target;
          try {
            const list = await partnersOf(kind);
            const sel = el('select', { 'aria-label': l.amount > 0 ? 'Πελάτης' : 'Προμηθευτής' }, ...options(list, 'id', (x) => x.name, null, l.amount > 0 ? '— πελάτης —' : '— προμηθευτής —'));
            const ok = el('button', { type: 'button', class: 'primary', onclick: () => sel.value && post(`bank-stmt/${l.id}/payment`, { partner_id: Number(sel.value) }, l.amount > 0 ? 'Η είσπραξη καταχωρήθηκε' : 'Η πληρωμή καταχωρήθηκε') }, 'OK');
            b.replaceWith(sel, ok);
            sel.focus();
          } catch (e) { fail(e); }
        },
      }, l.amount > 0 ? 'Είσπραξη από πελάτη' : 'Πληρωμή σε προμηθευτή'));
    }
    box.append(el('button', { type: 'button', onclick: () => post(`bank-stmt/${l.id}/ignore`, {}, 'Αγνοήθηκε') }, 'Αγνόηση'));
    return el('td', { class: 'wrap' }, box);
  };
  const text = (l) => [l.descr, l.ref].filter(Boolean).join(' · ');
  const go = async () => {
    try {
      const r = await api(`bank/${enc}/reconcile?from=${from.value}&to=${to.value}`);
      title.textContent = 'Συμφωνία: ' + r.name;
      head.textContent = [r.code, r.bank, r.iban ? r.iban.replace(/(.{4})/g, '$1 ').trim() : null].filter(Boolean).join(' · ');
      const open = r.lines.filter((l) => l.status === 'N');
      const done = r.lines.filter((l) => l.status !== 'N');
      const sum = (rows) => rows.reduce((a, x) => a + Number(x.amount), 0);
      out.replaceChildren(
        el('section', { class: 'panel', id: 'stmt-open' }, el('h2', {}, `Γραμμές της τράπεζας χωρίς ταίριασμα (${open.length})`),
          open.length ? table([['Ημερομηνία'], ['Περιγραφή'], ['Ποσό', 'num'], ['']], open.map((l) => el('tr', { 'data-id': l.id },
            el('td', {}, day(l.line_date)), el('td', { class: 'wrap' }, text(l)), num(l.amount), actions(l, r.moves))))
            : el('p', { class: 'muted' }, r.lines.length ? 'Όλες οι γραμμές της περιόδου ταίριαξαν ✓' : 'Καμία γραμμή αντιγράφου στην περίοδο: εισαγωγή αρχείου πιο πάνω.')),
        el('section', { class: 'panel', id: 'stmt-moves' }, el('h2', {}, `Κινήσεις εδώ που δεν είναι στην τράπεζα (${r.moves.length})`),
          r.moves.length ? table([['Ημερομηνία'], ['Κίνηση'], ['Ποσό', 'num']], [
            ...r.moves.map((m) => el('tr', { 'data-id': m.id }, el('td', {}, day(m.move_date)),
              el('td', { class: 'wrap' }, moveText(m), m.note && m.note !== moveText(m) ? el('div', { class: 'muted' }, m.note) : null), num(m.amount))),
            el('tr', { class: 'carry' }, el('td', {}), el('td', {}, el('strong', {}, 'Σύνολο')), num(sum(r.moves)))])
            : el('p', { class: 'muted' }, 'Καμία: ό,τι καταχωρήθηκε εδώ είναι και στην τράπεζα.')),
        el('section', { class: 'panel', id: 'stmt-done' }, el('h2', {}, `Ταιριασμένες και αγνοημένες (${done.length})`),
          done.length ? table([['Ημερομηνία'], ['Περιγραφή'], ['Ποσό', 'num'], ['Εδώ'], ['']], done.map((l) => el('tr', { 'data-id': l.id, class: l.status === 'I' ? 'cancelled' : null },
            el('td', {}, day(l.line_date)), el('td', { class: 'wrap' }, text(l)), num(l.amount),
            el('td', { class: 'wrap' }, l.status === 'M' ? [day(l.move_date) + ' ', moveText(l), el('div', { class: 'muted' }, l.matched_by === 'auto' ? 'αυτόματα' : l.matched_by || '')] : STMT_STATUS.I),
            el('td', {}, can ? el('button', { type: 'button', onclick: () => post(`bank-stmt/${l.id}/${l.status === 'M' ? 'unmatch' : 'restore'}`) },
              l.status === 'M' ? 'Ξεταίριασμα' : 'Επαναφορά') : null))))
            : el('p', { class: 'muted' }, 'Καμία.')),
        r.imports.length ? el('section', { class: 'panel' }, el('h2', {}, 'Τελευταίες εισαγωγές'),
          table([['Πότε'], ['Αρχείο'], ['Γραμμές', 'num'], ['Από'], ['Έως'], ['Από ποιον', 'hide-phone']], r.imports.map((i) => el('tr', {},
            el('td', {}, day(i.imported_at)), el('td', { class: 'wrap' }, i.file_name || ''), num(i.lines, String),
            el('td', {}, day(i.first_date)), el('td', {}, day(i.last_date)), el('td', { class: 'hide-phone' }, i.imported_by || ''))))) : null);
    } catch (e) { fail(e); }
  };
  const file = el('input', { type: 'file', name: 'csv', accept: '.csv,.txt,text/csv,text/plain', required: true });
  const days = el('input', { type: 'number', name: 'days', min: 0, max: 31, value: 3, class: 'w6' });
  const upload = can ? el('section', { class: 'panel' }, el('h2', {}, 'Αντίγραφο κίνησης (CSV από την τράπεζα)'),
    el('form', {
      class: 'row',
      onsubmit: async (ev) => {
        ev.preventDefault();
        const f = file.files[0];
        if (!f) return;
        try {
          const r = await api(`bank/${enc}/import`, { csv: await readText(f), file_name: f.name });
          result.replaceChildren(el('p', {}, `Νέες γραμμές: ${r.added}` + (r.already ? `, ήδη από άλλη εισαγωγή: ${r.already}` : '')
            + `, ταίριαξαν αυτόματα: ${r.matched} (${day(r.from)} – ${day(r.to)}).`),
          ...(r.bad_count ? [el('p', { class: 'neg' }, `Λάθος γραμμές: ${r.bad_count}: ` + r.bad.map((b) => `γρ. ${b.line}: ${b.error}`).join('; '))] : []));
          file.value = '';
          if (r.from < from.value) from.value = r.from;
          if (r.to > to.value) to.value = r.to;
          await go();
        } catch (e) { fail(e); }
      },
    }, el('label', { class: 'grow' }, 'Αρχείο', file), el('button', { class: 'primary', type: 'submit' }, 'Εισαγωγή')),
    el('p', { class: 'muted' }, 'Στήλες: Ημερομηνία, Ποσό (ή Χρέωση και Πίστωση), Περιγραφή, Αναφορά· με ; ή , ή tab. Γραμμή που υπάρχει ήδη από παλιότερη εισαγωγή δεν μπαίνει δεύτερη φορά.'),
    result) : null;
  show(title, head, upload, el('form', { class: 'panel row', onsubmit: (ev) => { ev.preventDefault(); go(); } },
    el('label', {}, 'Από', from), el('label', {}, 'Έως', to), el('button', { class: 'primary', type: 'submit' }, 'Εμφάνιση'),
    can ? el('label', {}, 'Ημέρες απόκλισης', days) : null,
    can ? el('button', { type: 'button', onclick: async () => {
      try { const r = await api(`bank/${enc}/auto-match`, { days: Number(days.value) }); toast(`Ταίριαξαν: ${r.matched}`); await go(); } catch (e) { fail(e); }
    } }, 'Αυτόματο ταίριασμα') : null,
    el('a', { href: `#/bank/${enc}` }, '← Λογαριασμός')), out);
  await go();
}

// the change of a year: each balance at the end of 31/12 and from the carry-over of 1/1, side by side (equal:
// nothing to close or open), with what came in and went out in the year
async function yearEndPage(params) {
  const now = new Date();
  const year = el('input', { name: 'year', type: 'number', min: 2000, max: 2999, class: 'w6',
    value: params.get('year') || (now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear()) });
  const out = el('div');
  const ok = (a, b) => (Math.abs(a - b) < 0.005 ? el('td', { class: 'ok' }, '✓') : el('td', { class: 'neg' }, '✕ ' + money(b - a)));
  const go = async () => {
    try {
      const r = await api('reports/year-end?year=' + year.value);
      const y = r.year;
      const head = (what, inn, outt) => [[what], ['1/1/' + y, 'num'], [inn, 'num'], [outt, 'num'], ['31/12/' + y, 'num'], ['1/1/' + (y + 1), 'num'], ['']];
      out.replaceChildren(
        el('section', { class: 'panel' }, el('h2', {}, 'Τράπεζες'), r.bank.length ? table(head('Λογαριασμός', 'Μπήκαν', 'Βγήκαν'),
          r.bank.map((a) => el('tr', {}, el('td', {}, el('a', { href: `#/bank/${encodeURIComponent(a.code)}?from=${y}-01-01&to=${y}-12-31` }, a.name)),
            num(a.open_year), num(a.in_year), num(a.out_year), num(a.close_year), num(a.open_next), ok(a.close_year, a.open_next))))
          : el('p', { class: 'muted' }, 'Κανένας λογαριασμός.')),
        el('section', { class: 'panel' }, el('h2', {}, 'Πελάτες και προμηθευτές'), table(head('', 'Χρέωση', 'Πίστωση'),
          r.partners.map((x) => el('tr', {}, el('td', {}, x.kind === 'C' ? `Πελάτες (${x.partners}): μας χρωστούν` : `Προμηθευτές (${x.partners}): τους χρωστάμε`),
            num(x.open_year), num(x.debit_year), num(x.credit_year), num(x.close_year), num(x.open_next), ok(x.close_year, x.open_next))))),
        el('p', { class: 'muted' }, 'Τίποτα δεν κλείνει και τίποτα δεν ανοίγει: το υπόλοιπο της 1/1 είναι οι κινήσεις πριν από αυτήν, όπως στις καρτέλες. '
          + 'Μια κίνηση με ημερομηνία του παλιού χρόνου, γραμμένη αργότερα, αλλάζει και τα δύο μαζί.'));
    } catch (e) { fail(e); }
  };
  show(el('h1', {}, 'Αλλαγή χρόνου'), el('form', { class: 'panel row', onsubmit: (ev) => { ev.preventDefault(); go(); } },
    el('label', {}, 'Χρόνος', year), el('button', { class: 'primary', type: 'submit' }, 'Εμφάνιση')), out);
  await go();
}

// -- the pages, by the address (#/...) -------------------------------------------------------------
// -- the self-checkouts (MM_SCO): the screen of the attendant. Each kiosk a card: free, a customer that
// scans (its basket), closed, or an alert that waits (red, with how long: the attendant clears it there);
// the totals of the day of the kiosks, what happened last. Asked again every 2 seconds while on the page;
// a new alert: the sound of the bell. The simulation (customers and receipts of the lab): on or off for
// all, and each kiosk moved by it or by people (the kiosk itself: /web/sco.html?r=CODE)
const SCO_STATUS = { IDLE: 'Ελεύθερο', BUSY: 'Σε χρήση', OFF: 'Κλειστό' };
const SCO_ALERT = { HELP: 'Βοήθεια', AGE: 'Έλεγχος ηλικίας', WEIGHT: 'Έλεγχος βάρους', REMOVE: 'Αφαίρεση είδους' };
const SCO_EVENT = { START: 'Νέος πελάτης', SCAN: 'Σάρωση', REMOVE: 'Αφαίρεση', ALERT: 'Ειδοποίηση', CLEAR: 'Έγκριση', PAY: 'Πληρωμή',
  CANCEL: 'Ακύρωση', OFF: 'Κλείσιμο', ON: 'Άνοιγμα', ERROR: 'Σφάλμα', CARD: 'Κάρτα πελάτη', POINTS: 'Πόντοι' };
let scoTimer = null;
async function scoPage() {
  const seen = new Set();               // the alerts already heard (kiosk + when)
  let first = true;
  let busy = false;
  const post = async (path, body) => {
    try { draw(await api('sco/' + path, body || {})); } catch (e) { fail(e); }
  };
  const fig = (label, value, note) => el('div', { class: 'fig' }, el('div', { class: 'fig-label' }, label),
    el('div', { class: 'fig-value' }, value), note ? el('div', { class: 'fig-note' }, note) : null);
  const secs = (s) => (s < 60 ? `${s}″` : `${Math.floor(s / 60)}′ ${s % 60}″`);
  function card(k) {
    const state = k.alert ? 'alert' : k.status.toLowerCase();
    return el('section', { class: 'sco-card sco-' + state, 'data-code': k.code },
      el('div', { class: 'sco-head' }, el('strong', {}, k.code), el('span', { class: 'muted' }, k.name),
        el('span', { class: 'sco-state' }, k.alert ? '⚠ ' + SCO_ALERT[k.alert] : SCO_STATUS[k.status])),
      k.alert ? el('div', { class: 'sco-alert' }, el('div', {}, k.alert_text || SCO_ALERT[k.alert]),
        el('div', { class: 'muted' }, 'περιμένει ' + secs(k.alert_secs || 0))) : null,
      k.status === 'BUSY' ? el('div', { class: 'sco-basket' },
        el('div', {}, k.customer || 'Πελάτης'),
        el('div', { class: 'sco-total' }, `${k.basket_lines} είδη · ${money(k.basket_total)} €`),
        el('ul', { class: 'sco-lines' }, k.lines.map((x) => el('li', {}, el('span', {}, `${qty(x.qty)} × ${x.name}`),
          el('span', {}, money(x.total)))))) : null,
      el('div', { class: 'sco-day muted' }, `Σήμερα: ${k.today_receipts} αποδείξεις · ${money(k.today_total)} €`
        + (k.z_no ? ` · Ζ ${k.z_no}` : ' · χωρίς ανοιχτό Ζ') + (k.sim === 'Y' ? ' · προσομοίωση' : '')),
      el('div', { class: 'sco-actions' },
        k.alert && act('SCO_MONITOR', 'CLEAR') ? el('button', { type: 'button', class: 'primary', onclick: () => post(k.code + '/clear', {}) }, 'Έγκριση') : null,
        k.status === 'BUSY' && act('SCO_MONITOR', 'CLEAR') ? el('button', { type: 'button', class: 'danger',
          onclick: () => { if (confirm(`Ακύρωση του καλαθιού στο ${k.code};`)) post(k.code + '/void'); } }, 'Ακύρωση καλαθιού') : null,
        act('SCO_MONITOR', 'POWER') && k.status !== 'BUSY' ? el('button', { type: 'button',
          onclick: () => post(k.code + '/power', { on: k.status === 'OFF' ? 'Y' : 'N' }) }, k.status === 'OFF' ? 'Άνοιγμα' : 'Κλείσιμο') : null,
        act('SCO_MONITOR', 'SIM') ? el('button', { type: 'button', 'aria-pressed': String(k.sim === 'Y'),
          onclick: () => post(k.code + '/sim', { sim: k.sim === 'Y' ? 'N' : 'Y' }) }, k.sim === 'Y' ? 'Προσομοίωση: ναι' : 'Προσομοίωση: όχι') : null,
        k.z_no && k.status !== 'BUSY' && act('POS', 'CLOSE_Z') ? el('button', { type: 'button',
          onclick: () => { if (confirm(`Κλείσιμο του Ζ ${k.z_no} στο ${k.code};`)) post(k.code + '/close-z'); } }, 'Κλείσιμο Ζ') : null,
        k.sim !== 'Y' ? el('a', { class: 'button', href: `sco.html?r=${encodeURIComponent(k.code)}`, target: '_blank', rel: 'noopener' }, 'Οθόνη') : null));
  }
  function draw(r) {
    const alerts = r.kiosks.filter((k) => k.alert);
    const fresh = alerts.filter((k) => !seen.has(k.code + k.alert_at));
    alerts.forEach((k) => seen.add(k.code + k.alert_at));
    if (fresh.length && !first && soundOn()) bellSound();
    first = false;
    const d = r.day;
    show(el('h1', {}, 'Αυτόματα ταμεία'),
      el('div', { class: 'panel row' },
        el('span', { class: 'grow' }, alerts.length ? el('strong', { class: 'neg' }, `${alerts.length} περιμένουν υπάλληλο`)
          : el('span', { class: 'muted' }, 'Καμία ειδοποίηση')),
        act('SCO_MONITOR', 'SIM') ? el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: r.sim === 'Y',
          onchange: (ev) => post('sim', { on: ev.target.checked ? 'Y' : 'N' }) }), 'Προσομοίωση πελατών')
          : el('span', { class: 'muted' }, r.sim === 'Y' ? 'Προσομοίωση: ναι' : '')),
      el('div', { class: 'figs' }, fig('Αποδείξεις σήμερα', String(d.receipts)), fig('Πωλήσεις', money(d.total) + ' €',
        `κάρτα ${money(d.card)} · μετρητά ${money(d.cash)}`), fig('Μέσο καλάθι', d.avg_basket === null ? '–' : money(d.avg_basket) + ' €'),
      fig('Ειδοποιήσεις σήμερα', String(d.alerts))),
      r.kiosks.length ? el('div', { class: 'sco-grid' }, r.kiosks.map(card))
        : el('p', { class: 'muted' }, 'Κανένα αυτόματο ταμείο στο κατάστημά σου.'),
      el('h2', {}, 'Τελευταίες κινήσεις'),
      r.events.length ? table([['Ώρα'], ['Ταμείο'], ['Κίνηση'], ['Λεπτομέρειες'], ['Από']], r.events.map((e) => el('tr', { class: e.kind === 'ALERT' || e.kind === 'ERROR' ? 'neg' : null },
        el('td', {}, String(e.at).slice(11, 19)), el('td', {}, e.code), el('td', {}, SCO_EVENT[e.kind] || e.kind),
        el('td', { class: 'wrap' }, e.detail || '', e.kind === 'PAY' && e.doc_id ? [' ', el('button', { type: 'button', class: 'link',
          onclick: () => printReceipt(e.code, e.doc_id, { base: 'sco' }) }, 'απόδειξη')] : null),
        el('td', {}, e.by_user || ''))))
        : el('p', { class: 'muted' }, 'Τίποτα ακόμα σήμερα.'));
  }
  async function load() {
    if (busy) return;
    busy = true;
    try { draw(await api('sco')); } catch (e) { fail(e); } finally { busy = false; }
  }
  clearInterval(scoTimer);
  scoTimer = setInterval(() => {
    if (!location.hash.startsWith('#/sco') || !session) { clearInterval(scoTimer); scoTimer = null; return; }
    if (document.querySelector('dialog[open]') || document.body.classList.contains('printing-receipt')) return;
    load();
  }, 2000);
  await load();
}

// the pages of a page: where its group is (an item is of the items, a ledger of its own list ...)
const SECTION = { menu: '#/roles', item: '#/items', partner: '#/partners/', ledger: '#/partners/', count: '#/counts', order: '#/orders', doc: '#/docs' };
function navBar() {
  $('#top').hidden = false;
  $('#who').textContent = `${session.username} (${session.role})` + (session.warehouse ? ` · ${session.warehouse_name || session.warehouse}` : '');
  const hash = location.hash || '#/items';
  const first = hash.slice(2).split(/[/?]/)[0];
  const here = (h) => hash.startsWith(h) || (SECTION[first] && h.startsWith(SECTION[first]));
  let open = null;
  try { open = sessionStorage.getItem('mm.menu'); } catch (e) { open = null; }
  const known = new Set(MENU.flatMap(([, ps]) => ps.map(([h]) => h)));
  const groups = (session.menu || []).map((g) => [g.name, g.screens.filter((x) => known.has(x.route)).map((x) => [x.route, x.name])]);
  $('#nav').replaceChildren(...groups.map(([group, mine]) => {
    if (!mine.length) return null;
    const current = mine.some(([h]) => here(h));
    const d = el('details', { name: 'menu', open: current || (!groups.some(([, ps]) => ps.some(([h]) => here(h))) && open === group) },
      el('summary', {}, group),
      mine.map(([h, t]) => el('a', { href: h, class: here(h) ? 'on' : null, 'aria-current': here(h) ? 'page' : null }, t)));
    d.addEventListener('toggle', () => { if (d.open) { try { sessionStorage.setItem('mm.menu', group); } catch (e) { /* */ } } });
    return d;
  }).filter(Boolean));
  document.body.classList.remove('menu-open');
  $('#menu').setAttribute('aria-expanded', 'false');
  bellBadge();
}
$('#menu').addEventListener('click', () => {
  const on = document.body.classList.toggle('menu-open');
  $('#menu').setAttribute('aria-expanded', String(on));
});
$('#nav').addEventListener('click', (ev) => {        // a page chosen (the same one too): the drawer closed
  if (ev.target.closest('a')) {
    document.body.classList.remove('menu-open');
    $('#menu').setAttribute('aria-expanded', 'false');
  }
});
function render() {
  if (APP && !server) {
    serverPage();
    return;
  }
  if (!session) {
    loginPage();
    return;
  }
  if (!session.rights) {
    loadRights().then(render, (e) => { fail(e); logoutLocal(); });
    return;
  }
  navBar();
  bellStart();
  backupStart();
  const [path, query] = (location.hash.slice(1) || '/items').split('?');
  const params = new URLSearchParams(query || '');
  const p = path.split('/').filter(Boolean).map(decodeURIComponent);
  // a page: its screen (MM_RIGHTS), at least read
  const need = (screen, fn) => (may(screen) ? fn() : show(el('h1', {}, 'Δεν επιτρέπεται'),
    el('p', { class: 'muted' }, 'Δεν έχεις δικαίωμα σε αυτή τη σελίδα.')));
  const partner = (k) => (k === 'customers' || k === 'customer' ? 'CUSTOMERS' : 'SUPPLIERS');
  const REPORT = { consumption: 'REP_CONSUMPTION', sco: 'REP_SCO', 'sales-by': 'REP_SALES_BY', sales: 'REP_SALES', vat: 'REP_VAT', 'min-stock': 'REP_MIN_STOCK', 'trial-items': 'TRIAL_ITEMS',
    'trial-customers': 'TRIAL_CUSTOMERS', 'trial-suppliers': 'TRIAL_SUPPLIERS', profit: 'PROFIT', 'stock-value': 'STOCK_VALUE' };
  switch (p[0]) {
    case 'pos': return need('POS', () => posPage(params));
    case 'sco': return need('SCO_MONITOR', () => scoPage());
    case 'tiles': return need('TILES', () => tilesPage());
    case 'orders': return need('ORDERS', () => ordersPage(params));
    case 'poster': return need('ORDERS', () => posterPage());
    case 'docs': return need('DOCS', () => docsPage(params));
    case 'doc': return need('DOCS', () => docPage(p[1]));
    case 'payments': return need('PAYMENTS', () => paymentsPage());
    case 'order': return need('ORDERS', () => orderPage(p[1]));
    case 'deliveries': return need('DELIVERIES', () => deliveriesPage(params));
    case 'driver': return need('DRIVER', () => driverPage());
    case 'standing': return need('STANDING', () => (p[1] ? standingEditPage(p[1]) : standingPage()));
    case 'labels': return need('LABELS', () => labelsPage());
    case 'parts': return need('PARTS', () => partsPage(params));
    case 'fuel': return need('FUEL', () => fuelPage(params));
    case 'pumps': return need('PUMPS', () => pumpsPage());
    case 'item': return need('ITEMS', () => itemPage(p[1]));
    case 'partners': return need(partner(p[1]), () => partnersPage(p[1], params));
    case 'partner': return need(partner(p[1]), () => partnerPage(p[1], p[2]));
    case 'ledger': return need('LEDGERS', () => ledgerPage(p[1], p[2], params));
    case 'reports': return p[1] === 'year-end' ? need('YEAR_END', () => yearEndPage(params)) : p[1] === 'shifts' ? need('REP_SHIFTS', () => shiftsReportPage(params)) : need(REPORT[p[1]] || 'NONE', () => reportPage(p[1], params));
    case 'bank': return need('BANK', () => (p[2] === 'reconcile' ? bankReconcilePage(p[1], params) : p[1] ? bankAccountPage(p[1], params) : bankPage()));
    case 'counts': return need('COUNTS', () => countsPage());
    case 'order-suggest': return need('ORDER_SUGGEST', () => suggestPage(params));
    case 'shifts': return need('SHIFTS', () => shiftsPage());
    case 'scratch': return need('SCRATCH', () => scratchPage());
    case 'dash': return need('DASH', () => dashPage());
    case 'day': return need('DAY', () => dayPage(params));
    case 'chart': return need('CHART', () => chartPage(params));
    case 'expiry': return need('EXPIRY', () => expiryPage(params));
    case 'gl': return need('GL', () => glPage());
    case 'py': return need('PY', () => pyPage());
    case 'warehouses': return need('WAREHOUSES', () => warehousesPage());
    case 'warehouse': return need('WAREHOUSES', () => warehousePage(p[1]));
    case 'users': return need('USERS', () => usersPage());
    case 'roles': return need('ROLES', () => rolesPage(p[1]));
    case 'menu': return need('ROLES', () => menuPage());
    case 'audit': return need('AUDIT', () => auditPage(params));
    case 'monitor': return need('MONITOR', () => monitorPage());
    case 'count': return need('COUNTS', () => countPage(p[1]));
    default: {
      // the items, else the first page of the menu
      if (may('ITEMS')) return itemsPage(params);
      const first = (session.menu || []).flatMap((g) => g.screens).find((x) => x.route);
      if (first && first.route !== '#/items') { location.hash = first.route; return null; }
      return show(el('h1', {}, 'Καμία σελίδα'), el('p', { class: 'muted' }, 'Δεν έχεις δικαίωμα σε καμία σελίδα.'));
    }
  }
}

$('#logout').addEventListener('click', async () => {
  try { await api('auth/logout', {}); } catch (e) { /* out all the same */ }
  logoutLocal();
});
window.addEventListener('hashchange', render);
render();
