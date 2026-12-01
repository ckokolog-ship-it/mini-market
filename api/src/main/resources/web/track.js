// track.js -- where a delivery is, for its customer (/track/#<token>: the link the shop sent; no login): its state
// in words, how many stops before it, its time, and the map -- the vehicle while it is on the road, the point of
// the address; "coming to you now" when it is the next stop. Asks again every 10 seconds. Every value as text.

const $ = (sel) => document.querySelector(sel);
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) {
    if (k === null || k === undefined || k === false) continue;
    e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return e;
}
const hhmi = (iso) => (iso && String(iso).includes('T') ? String(iso).split('T')[1].slice(0, 5) : '');
const token = location.hash.replace(/^#\/?/, '');
const L = window.L;
let map = null;
let car = null;
let home = null;
let fitted = false;
const box = el('div', { class: 'panel track-state' });
const mapDiv = el('div', { class: 'map' });

function words(d) {
  const at = d.eta ? ` Άφιξη περίπου στις ${hhmi(d.eta)}.` : '';
  const win = d.window_from ? ` (Ζητήσατε ${d.window_from}–${d.window_to}.)` : '';
  switch (d.state) {
    case 'next': return ['Έρχεται τώρα σε εσάς!', 'Είστε η επόμενη στάση του αυτοκινήτου.' + at, 'next'];
    case 'on_the_way': return ['Στον δρόμο', `Το αυτοκίνητο έχει ξεκινήσει· πριν από εσάς: ${d.before} ${d.before === 1 ? 'στάση' : 'στάσεις'}.${at}`, 'road'];
    case 'delivered': return ['Παραδόθηκε', `Η παραγγελία σας παραδόθηκε${d.done_at ? ' στις ' + hhmi(d.done_at) : ''}. Ευχαριστούμε!`, 'done'];
    case 'failed': return ['Δεν σας βρήκαμε', 'Ο οδηγός δεν μπόρεσε να την παραδώσει. Θα σας τηλεφωνήσουμε.', 'bad'];
    case 'cancelled': return ['Ακυρώθηκε', 'Η παραγγελία ακυρώθηκε.', 'bad'];
    default: return ['Ετοιμάζεται', 'Η παραγγελία σας ετοιμάζεται για παράδοση.' + at + win, 'wait'];
  }
}

async function draw() {
  let d;
  try {
    const r = await fetch('/api/track/' + encodeURIComponent(token), { cache: 'no-store' });
    if (r.status === 404) {
      $('#main').replaceChildren(el('p', { class: 'panel' }, 'Δεν βρέθηκε αυτή η παράδοση: ελέγξτε τον σύνδεσμο.'));
      return;
    }
    d = await r.json();
  } catch (e) { return; }                       // (the network: the next time)
  $('#shopname').textContent = d.shop;
  document.title = 'Η παράδοσή σας · ' + d.shop;
  const [title, text, kind] = words(d);
  box.className = 'panel track-state ' + kind;
  box.replaceChildren(el('p', { class: 'muted' }, `Γεια σας ${d.name},`), el('h1', {}, title), el('p', {}, text));
  if (!box.isConnected) $('#main').replaceChildren(box, mapDiv);
  if (!L) return;
  const dest = [Number(d.dest.lat), Number(d.dest.lon)];
  if (!map) {
    map = L.map(mapDiv).setView(dest, 15);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin', attribution: '© OpenStreetMap',
    }).addTo(map);
    home = L.marker(dest, { icon: L.divIcon({ className: 'pin', iconSize: [18, 18] }) }).bindTooltip('Εσείς').addTo(map);
  }
  if (d.vehicle) {
    const at = [Number(d.vehicle.lat), Number(d.vehicle.lon)];
    if (!car) car = L.marker(at, { icon: L.divIcon({ className: 'car', html: '', iconSize: [22, 22] }) }).bindTooltip('Το αυτοκίνητο').addTo(map);
    else car.setLatLng(at);
    if (!fitted) { map.fitBounds([at, dest], { padding: [40, 40], maxZoom: 16 }); fitted = true; }
  } else if (car) { car.remove(); car = null; }
}

if (!token) $('#main').replaceChildren(el('p', { class: 'panel' }, 'Ο σύνδεσμος δεν είναι πλήρης.'));
else {
  draw();
  setInterval(draw, 10000);
}
