// sco.js -- the self-checkout (αυτόματο ταμείο): the customer scans the items (the scanner of the kiosk
// types the code and Enter; or the camera), sees the basket, pays by card or cash, takes the receipt. The
// kiosk logs in once (a user of the shop that may work on the register: POS); then it stays so on this
// browser. What waits for the attendant (help, the age of a drink, the weight, an item taken out) covers
// the screen until it is cleared at «Αυτόματα ταμεία» of the pages. A kiosk of the simulation: only shown.
// The scales: an item by the kilo is weighed (the scale of the kiosk: here the kilos typed, the lab); the
// bagging area weighs the basket after each item (here: the weight it should be, or one typed: the lab).
// The card of a customer: scanned as an item; its points shown, used as a discount, earned when paid.
//
//   /web/sco.html?r=SCO4
import { canScan, codeOf, scanOnce } from './scan.js';

const $ = (sel) => document.querySelector(sel);
const main = () => $('#main');
const nf2 = new Intl.NumberFormat('el-GR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf3 = new Intl.NumberFormat('el-GR', { maximumFractionDigits: 3 });
const money = (v) => (v === null || v === undefined ? '' : nf2.format(v));
const ALERT = { HELP: 'Έρχεται ο υπάλληλος για βοήθεια', AGE: 'Χρειάζεται έλεγχος ηλικίας', WEIGHT: 'Χρειάζεται έλεγχος βάρους',
  REMOVE: 'Ο υπάλληλος ελέγχει την αφαίρεση' };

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
function show(...kids) {
  main().replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
}
function toast(text, bad) {
  const t = $('#toast');
  t.textContent = text;
  t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.className = ''; }, bad ? 5000 : 2500);
}

// the kiosk: its register and the token of its login, kept on this browser
let kiosk = null;
try { kiosk = JSON.parse(localStorage.getItem('mm.sco') || 'null'); } catch (e) { kiosk = null; }
const asked = new URLSearchParams(location.search).get('r');
if (kiosk && asked && kiosk.reg !== asked.toUpperCase()) kiosk = { ...kiosk, reg: asked.toUpperCase() };
function keep() {
  try {
    if (kiosk) localStorage.setItem('mm.sco', JSON.stringify(kiosk));
    else localStorage.removeItem('mm.sco');
  } catch (e) { /* this time only */ }
}

async function api(path, body) {
  const opts = { headers: {} };
  if (kiosk && kiosk.token) opts.headers.Authorization = 'Bearer ' + kiosk.token;
  if (body !== undefined) {
    opts.method = 'POST';
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let r;
  try { r = await fetch('/api/' + path, opts); } catch (e) { throw new Error('Δεν απαντά ο server'); }
  let data = null;
  try { data = await r.json(); } catch (e) { data = { error: 'http_' + r.status, message: r.statusText }; }
  if (r.status === 401 && path !== 'auth/login') {
    kiosk = kiosk ? { reg: kiosk.reg } : null;
    keep();
    loginPage();
    throw new Error('auth');
  }
  if (!r.ok) {
    const e = new Error(data && data.message ? data.message : 'σφάλμα ' + r.status);
    e.code = data && data.error;
    throw e;
  }
  return data;
}
const sco = (what) => `sco/${encodeURIComponent(kiosk.reg)}${what ? '/' + what : ''}`;
function fail(e) {
  if (e && e.message !== 'auth') toast(e.message, true);
}

// -- the login of the kiosk (once) --------------------------------------------------------------------
function loginPage() {
  $('#help').hidden = true;
  const user = el('input', { name: 'username', autocomplete: 'username', required: true });
  const pw = el('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const reg = el('input', { name: 'register', required: true, value: (kiosk && kiosk.reg) || asked || '' });
  const msg = el('p', { class: 'neg', role: 'alert' });
  show(el('div', { class: 'panel login' }, el('h1', {}, 'Αυτόματο ταμείο'),
    el('p', { class: 'muted' }, 'Σύνδεση του υπαλλήλου, μία φορά για αυτή τη συσκευή.'),
    el('form', {
      onsubmit: async (ev) => {
        ev.preventDefault();
        msg.textContent = '';
        try {
          const r = await api('auth/login', { username: user.value, password: pw.value });
          kiosk = { token: r.token, reg: reg.value.trim().toUpperCase() };
          pw.value = '';
          await api(sco());                     // its register: a self-checkout of the user
          keep();
          start();
        } catch (e) {
          pw.value = '';
          msg.textContent = e.message;
        }
      },
    }, el('label', {}, 'Αυτόματο ταμείο (κωδικός)', reg), el('label', {}, 'Όνομα χρήστη', user), el('label', {}, 'Κωδικός', pw),
    el('button', { class: 'primary', type: 'submit' }, 'Σύνδεση'), msg)));
  (reg.value ? user : reg).focus();
}

// -- the kiosk -----------------------------------------------------------------------------------------
let state = null;
let step = 'shop';               // shop (scan), pay (card or cash), paying, done (the receipt)
let paid = null;
let timer = null;
let back = null;
let weighing = null;            // an item by the kilo on the scale: {code, name}
let autoBag = true;             // the lab: the bagging scale reads what the basket should weigh
try { autoBag = localStorage.getItem('mm.sco.bag') !== 'manual'; } catch (e) { /* the default */ }

// the bagging scale reads (the lab: what the basket should weigh, a few grams off)
async function bag(grams) {
  if (!state || !state.lines.length) return;
  const g = grams ?? Math.max(0, (state.expected_g || 0) + (state.unknown_n || 0) * 300 + Math.round(Math.random() * 10 - 5));
  try { state = await api(sco('weigh'), { grams: g }); } catch (e) { fail(e); }
}

async function add(c, qty) {
  try {
    state = await api(sco('scan'), qty === undefined ? { code: c } : { code: c, qty });
    weighing = null;
    if (autoBag) await bag();
  } catch (e) {
    if (e.code === 'MM-314') weighing = { code: c, name: e.message.replace(/^Ζυγίστε:\s*/, '') };
    else fail(e);
  }
  draw();
}

// the card of the customer: its points, used or not
function memberBox() {
  const m = state.member;
  if (!m) return el('p', { class: 'muted k-member' }, 'Έχετε κάρτα πελάτη; Σαρώστε τη για πόντους.');
  const used = state.points_used || 0;
  const can = Math.min(m.points, Math.floor((state.total + used * m.value) / m.value + 1e-9));
  const set = (n) => async () => {
    try { state = await api(sco('points'), { points: n }); draw(); } catch (e) { fail(e); }
  };
  return el('div', { class: 'k-member' },
    el('div', {}, `⭐ Γεια σας, ${m.name} · ${m.points} πόντοι`),
    el('div', { class: 'muted' }, `Με αυτή την αγορά: +${m.earn} πόντοι`),
    used ? [el('div', {}, `Πόντοι ${used}: −${money(used * m.value)} €`),
      el('button', { type: 'button', onclick: set(0) }, 'Χωρίς πόντους')]
      : can >= m.min ? el('button', { type: 'button', class: 'primary', onclick: set(can) },
        `Χρήση ${can} πόντων (−${money(can * m.value)} €)`) : null);
}

// the scale of the kiosk: the item by the kilo on it
function weighBox() {
  const kg = el('input', { name: 'kg', type: 'number', step: '0.005', min: '0.005', max: '30', inputmode: 'decimal',
    value: (0.2 + Math.random() * 1.3).toFixed(3), 'aria-label': 'Βάρος σε κιλά' });
  setTimeout(() => kg.focus(), 0);
  return el('div', { class: 'panel k-weigh' }, el('h2', {}, 'Βάλτε στη ζυγαριά: ' + weighing.name),
    el('form', { class: 'k-scan', onsubmit: (ev) => { ev.preventDefault(); add(weighing.code, Number(kg.value)); } },
      el('label', {}, 'Η ζυγαριά (κιλά)', kg), el('button', { type: 'submit', class: 'primary' }, 'Προσθήκη'),
      el('button', { type: 'button', onclick: () => { weighing = null; draw(); } }, 'Άκυρο')));
}

// the bagging scale of the lab: what it reads, what the basket should weigh; a weight typed (a mistake on purpose)
function bagBox() {
  const g = el('input', { name: 'grams', type: 'number', step: '1', min: '0', class: 'w6', 'aria-label': 'Γραμμάρια',
    value: state.scale_g ?? '' });
  const auto = el('input', { type: 'checkbox', checked: autoBag, onchange: () => {
    autoBag = auto.checked;
    try { localStorage.setItem('mm.sco.bag', autoBag ? 'auto' : 'manual'); } catch (e) { /* this time only */ }
  } });
  return el('details', { class: 'k-bag' }, el('summary', {}, `Ζυγαριά σακούλας: ${state.scale_g ?? '–'} g · το καλάθι ${Math.round(state.expected_g || 0)} g`
      + (state.unknown_n ? ` (+${nf3.format(state.unknown_n)} χωρίς βάρος)` : '')),
    el('form', { class: 'row', onsubmit: async (ev) => { ev.preventDefault(); await bag(Number(g.value)); draw(); } },
      el('label', {}, 'Η ζυγαριά (g)', g), el('button', { type: 'submit' }, 'Ζύγισε'),
      el('label', { class: 'check' }, auto, 'Σωστό βάρος αυτόματα (lab)')));
}

function scanBox() {
  const code = el('input', { name: 'code', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'Κωδικός είδους',
    placeholder: 'Σαρώστε ή πληκτρολογήστε τον κωδικό' });
  const go = async (text) => {
    const c = codeOf(text);
    if (c) await add(c);
  };
  const form = el('form', { class: 'k-scan', onsubmit: (ev) => { ev.preventDefault(); const v = code.value; code.value = ''; go(v); } },
    code, el('button', { type: 'submit', class: 'primary' }, 'Προσθήκη'),
    canScan() ? el('button', { type: 'button', onclick: async () => {
      try { const t = await scanOnce(); if (t) go(t); } catch (e) { fail(e); }
    } }, '📷') : null);
  setTimeout(() => code.focus(), 0);
  return form;
}

function overlay() {
  if (!state || !state.alert) return null;
  return el('div', { class: 'k-overlay', role: 'alertdialog', 'aria-live': 'assertive' },
    el('div', { class: 'panel' }, el('h2', {}, 'Περιμένετε τον υπάλληλο'), el('p', { class: 'k-msg' }, ALERT[state.alert] || ''),
      el('p', { class: 'muted' }, state.alert_text || '')));
}

function linesList(editable) {
  return el('ul', { class: 'k-lines' }, state.lines.map((x) => el('li', {},
    el('span', { class: 'k-name' }, `${nf3.format(x.qty)} × ${x.name}`),
    el('span', { class: 'k-sum' }, money(x.total) + ' €'),
    editable ? el('button', { type: 'button', 'aria-label': 'Αφαίρεση ' + x.name, onclick: async () => {
      if (!confirm(`Αφαίρεση: ${x.name};`)) return;
      try { state = await api(sco('remove'), { line_id: x.id }); if (autoBag) await bag(); draw(); } catch (e) { fail(e); }
    } }, 'Αφαίρεση') : el('span', {}))));
}

function draw() {
  if (!state) return;
  $('#kname').textContent = `${state.name} · ${state.code}`;
  const sim = state.sim === 'Y';
  $('#help').hidden = sim || state.status === 'OFF' || !!state.alert;
  if (state.status === 'OFF') {
    show(el('div', { class: 'k-welcome' }, el('h1', {}, 'Κλειστό'), el('p', {}, 'Παρακαλούμε εξυπηρετηθείτε σε άλλο ταμείο.')));
    return;
  }
  if (sim) {                      // the simulation moves it: only what happens
    show(el('p', { class: 'k-sim' }, 'Προσομοίωση: ' + (state.customer || 'αναμονή πελάτη')),
      state.lines.length ? el('div', { class: 'k-body' }, linesList(false),
        el('div', { class: 'k-side' }, el('div', { class: 'k-total' }, el('div', { class: 'fig-label' }, 'Σύνολο'),
          el('div', { class: 'fig-value' }, money(state.total) + ' €'))))
        : el('div', { class: 'k-welcome' }, el('h1', {}, 'Καλώς ήρθατε')),
      overlay());
    return;
  }
  if (step === 'done' && paid) {
    show(el('div', { class: 'k-welcome' }, el('h1', {}, 'Ευχαριστούμε!'),
      el('p', {}, `Απόδειξη ΑΛΠ ${paid.doc_no} · ${money(paid.total)} € · ${paid.payment === 'CARD' ? 'κάρτα' : 'μετρητά'}`),
      paid.points_now !== null && paid.points_now !== undefined
        ? el('p', {}, `⭐ +${paid.points_earned} πόντοι · έχετε τώρα ${paid.points_now}`) : null,
      el('div', { class: 'row' }, el('button', { type: 'button', class: 'primary k-big', onclick: () => printReceipt(paid.id) }, 'Εκτύπωση απόδειξης'),
        el('button', { type: 'button', class: 'k-big', onclick: () => { step = 'shop'; paid = null; draw(); } }, 'Νέα αγορά'))));
    return;
  }
  if (!state.lines.length) {
    step = 'shop';
    show(el('div', { class: 'k-welcome' }, el('h1', {}, 'Καλώς ήρθατε'),
      state.member ? el('p', { class: 'k-hello' }, `⭐ Γεια σας, ${state.member.name} · ${state.member.points} πόντοι`) : null,
      el('p', {}, 'Σαρώστε το πρώτο σας είδος'), weighing ? weighBox() : scanBox()), overlay());
    return;
  }
  if (step === 'pay' || step === 'paying') {
    const pay = (how) => async () => {
      step = 'paying';
      draw();
      // the terminal of the cards or the acceptor of the notes: here a moment (the lab)
      await new Promise((ok) => { setTimeout(ok, 1200); });
      try {
        const r = await api(sco('pay'), { payment: how });
        state = r;
        paid = r.paid;
        step = 'done';
        clearTimeout(back);
        back = setTimeout(() => { if (step === 'done') { step = 'shop'; paid = null; draw(); } }, 20000);
      } catch (e) {
        step = 'pay';
        fail(e);
        refresh();
      }
      draw();
    };
    show(el('div', { class: 'k-total' }, el('div', { class: 'fig-label' }, 'Πληρωτέο'), el('div', { class: 'fig-value' }, money(state.total) + ' €')),
      step === 'paying' ? el('p', { class: 'k-msg' }, 'Επεξεργασία πληρωμής…')
        : [el('div', { class: 'k-pay' },
          el('button', { type: 'button', class: 'primary', onclick: pay('CARD') }, '💳 Κάρτα'),
          el('button', { type: 'button', onclick: pay('CASH') }, '💶 Μετρητά')),
        el('button', { type: 'button', class: 'k-big', onclick: () => { step = 'shop'; draw(); } }, '← Πίσω στο καλάθι')],
      overlay());
    return;
  }
  show(weighing ? weighBox() : scanBox(),
    el('div', { class: 'k-body' }, linesList(true),
      el('div', { class: 'k-side' },
        el('div', { class: 'k-total' }, el('div', { class: 'fig-label' }, `Σύνολο (${state.lines.length} είδη)`),
          el('div', { class: 'fig-value' }, money(state.total) + ' €')),
        memberBox(),
        el('button', { type: 'button', class: 'primary k-big', onclick: () => { step = 'pay'; draw(); } }, 'Πληρωμή'),
        el('button', { type: 'button', class: 'danger k-big', onclick: async () => {
          if (!confirm('Ακύρωση όλης της αγοράς;')) return;
          try { state = await api(sco('cancel'), {}); draw(); } catch (e) { fail(e); }
        } }, 'Ακύρωση αγοράς'))),
    bagBox(),
    overlay());
}

// what the kiosk is now: again every 2 seconds (an alert cleared, the simulation)
async function refresh() {
  try {
    const s = await api(sco());
    const changed = JSON.stringify(s) !== JSON.stringify(state);
    state = s;
    // (the line being typed not lost: drawn again only when something changed)
    if (changed && step !== 'paying') draw();
  } catch (e) { fail(e); }
}

function start() {
  clearInterval(timer);
  state = null;
  step = 'shop';
  refresh();
  timer = setInterval(() => { if (kiosk && kiosk.token) refresh(); }, 2000);
}

$('#help').addEventListener('click', async () => {
  try { state = await api(sco('help'), {}); draw(); } catch (e) { fail(e); }
});

// -- the receipt (80 mm), as the till prints it ------------------------------------------------------
async function printReceipt(id) {
  let r;
  try { r = await api(sco(`receipt/${id}`)); } catch (e) { fail(e); return; }
  const lines = (text) => String(text || '').split('\n').filter((x) => x.trim()).map((x) => el('div', {}, x));
  const pair = (a, b, cls) => el('div', { class: 'rc-pair' + (cls ? ' ' + cls : '') }, el('span', {}, a), el('span', {}, b));
  const box = el('div', { class: 'receipt', id: 'receipt' },
    el('div', { class: 'rc-head' }, lines(r.header)),
    el('div', { class: 'rc-title' }, 'ΑΠΟΔΕΙΞΗ ΛΙΑΝΙΚΗΣ ΠΩΛΗΣΗΣ'),
    pair('ΑΛΠ ' + r.doc_no, String(r.created_at || '').replace('T', ' ').slice(0, 16)), pair('Ταμείο ' + r.register, r.z_no ? 'Ζ ' + r.z_no : ''),
    el('hr'),
    r.lines.map((x) => el('div', { class: 'rc-line' }, el('div', {}, x.name),
      pair(`${nf3.format(x.qty)} x ${money(x.price)}`, money(x.total) + ' ' + x.vat_code))),
    el('hr'),
    pair('ΣΥΝΟΛΟ', money(r.total) + ' €', 'rc-total'),
    pair(r.payment === 'CARD' ? 'Κάρτα' : 'Μετρητά', money(r.due)),
    el('hr'),
    r.vat_rows.map((v) => pair(`ΦΠΑ ${v.vat_code} ${nf3.format(v.vat_rate)}%`, `${money(v.net)} + ${money(v.vat)}`)),
    el('div', { class: 'rc-foot' }, lines(r.footer)));
  const old = $('#receipt');
  if (old) old.remove();
  document.body.append(box);
  document.body.classList.add('printing-receipt');
  const done = () => { document.body.classList.remove('printing-receipt'); box.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

if (kiosk && kiosk.token && kiosk.reg) start();
else loginPage();
