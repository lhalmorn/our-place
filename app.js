(function () {
'use strict';
const { styles, images } = window.DATA;
const ROOMS = ['living', 'bedroom', 'dining', 'kitchen', 'bathroom'];
const ROOMNAME = { living: 'Living room', bedroom: 'Bedroom', dining: 'Dining room', kitchen: 'Kitchen', bathroom: 'Bathroom' };
const NAMES = ['Lochie', 'Eleanor'];
const SID = styles.map(s => s.id).sort();            // stable order (pool bitmask)
const S = {}; styles.forEach(s => S[s.id] = s);
const IMGS = images;                                  // sorted by id in data.js
const IDX = {}; IMGS.forEach((im, i) => IDX[im.id] = i);
const byStyle = {}; IMGS.forEach(im => (byStyle[im.style] = byStyle[im.style] || []).push(im));
const KEY = 'ourplace.v1';
const EXPLORE = 0.2;           // share of swipes that deliberately explore under-seen styles
const MARGIN = 0.07;           // lead needed for a single-style recommendation
const GOAL = 70;               // suggested swipes before looking at results
const SUPERLIKES = 3;          // "love it" swipes each person gets (undo refunds one)
const lovesUsed = () => Object.values(st.votes).filter(v => v === 2).length;
const lovesLeft = () => Math.max(0, SUPERLIKES - lovesUsed());

// styles that sit well together (used for the "one style, or a blend?" call)
const COMPAT = [['art-deco', 'hollywood-regency'], ['mid-century', 'mid-century-modern'], ['mid-century', 'scandinavian'], ['scandinavian', 'japandi'],
  ['japandi', 'organic-modern'], ['organic-modern', 'minimalist'], ['minimalist', 'contemporary'], ['contemporary', 'organic-modern'],
  ['hamptons', 'australian-coastal'], ['hamptons', 'modern-farmhouse'], ['traditional', 'parisian-apartment'], ['parisian-apartment', 'french-country'],
  ['victorian-terrace', 'federation'], ['federation', 'californian-bungalow'], ['bohemian', 'maximalist-eclectic'], ['mediterranean', 'french-country'],
  ['retro-70s', 'mid-century'], ['retro-70s', 'bohemian'], ['tropical-resort', 'australian-coastal'], ['industrial', 'brutalist'],
  ['contemporary', 'mid-century-modern'], ['traditional', 'victorian-terrace'], ['mediterranean', 'australian-coastal'], ['art-deco', 'parisian-apartment']];
const compat = (a, b) => COMPAT.some(p => (p[0] === a && p[1] === b) || (p[0] === b && p[1] === a));

let st = load() || { me: null, screen: 'welcome', pool: SID.slice(), votes: {}, order: [], partner: null };
let sheet = null, cardLock = false, queue = null, curImg = null;   // queue = the planned next image (so the preview card matches what appears)

function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } }
// ---------- shared database sync (Firestore, via sync.js). Everything still works offline: each phone keeps its own copy. ----------
function sync() { return window.SYNC && window.SYNC.ready ? window.SYNC : null; }
function localSave() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} }
let pushT = null;
function schedulePush() { clearTimeout(pushT); pushT = setTimeout(syncPlayer, 500); }
function syncPlayer() {
  const s = sync(); if (!s || !st.sid || !st.me) return;
  s.pushPlayer(st.sid, st.me, st.votes, st.pool).catch(() => {});
  if (st.screen === 'pool') s.pushPool(st.sid, st.pool).catch(() => {});
}
function syncEvent(ev) { const s = sync(); if (s && st.sid && st.me) s.pushSwipe(st.sid, st.me, ev).catch(() => {}); }
const randomSid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => (b % 36).toString(36)).join('') + Date.now().toString(36).slice(-4);
let unsubs = [];
function startSync() {
  const s = sync(); if (!s || !st.sid || !st.me) return;
  unsubs.forEach(u => { try { u(); } catch (e) {} }); unsubs = [];
  s.getPlayer(st.sid, st.me).then(d => {                       // new phone, same person: get your swipes back
    if (d && d.votes && Object.keys(d.votes).length > Object.keys(st.votes).length) { st.votes = d.votes; st.order = Object.keys(d.votes); curImg = null; queue = null; localSave(); render(); }
    else syncPlayer();
  }).catch(() => {});
  unsubs.push(s.watchSession(st.sid, d => { if (d && d.pool && !Object.keys(st.votes).length) { st.pool = d.pool.filter(x => S[x]); localSave(); } }));
  NAMES.filter(n => n !== st.me).forEach(n => unsubs.push(s.watchPlayer(st.sid, n, d => {
    if (d && d.votes) { st.partner = { name: n, pool: d.pool || SID, votes: d.votes }; localSave(); if (st.screen === 'results') render(); }
  })));
}
window.addEventListener('sync-ready', startSync);
function save() { localSave(); schedulePush(); }

// ---------- maths ----------
function seededShuffle(arr, seed) {
  const a = arr.slice(); let s = seed;
  const rnd = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function calibration() {
  const pool = st.pool.slice().sort(), m = pool.length;
  const rounds = Math.min(5, m >= 20 ? 1 : Math.ceil(20 / m));
  const list = [];
  for (let r = 0; r < rounds; r++) pool.forEach((sid, i) => list.push(sid + '_' + ROOMS[(i + r * 2) % 5]));
  return seededShuffle(Array.from(new Set(list)), 20261206);
}
function posterior(sid, votes) {
  let a = 1, b = 1, n = 0, likes = 0, loves = 0, nopes = 0;
  (byStyle[sid] || []).forEach(im => {
    const v = votes[im.id]; if (v === undefined) return; n++;
    if (v === 0) { b += 1; nopes++; } else if (v === 1) { a += 1; likes++; } else { a += 2; loves++; }
  });
  return { a, b, n, likes, loves, nopes, mean: a / (a + b) };
}
const randn = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
function nextImage() {
  for (const id of calibration()) if (!(id in st.votes)) return IMGS[IDX[id]];
  const pool = st.pool.filter(sid => byStyle[sid].some(im => !(im.id in st.votes)));
  if (!pool.length) return null;
  const post = {}; pool.forEach(s => post[s] = posterior(s, st.votes));
  let sid;
  if (Math.random() < EXPLORE) {
    const minN = Math.min(...pool.map(s => post[s].n));
    sid = pick(pool.filter(s => post[s].n === minN));
  } else {
    let best = -Infinity;
    pool.forEach(s => {
      const p = post[s], t = p.a + p.b, sd = Math.sqrt(p.a * p.b / (t * t * (t + 1)));
      const sample = p.mean + sd * randn();
      if (sample > best) { best = sample; sid = s; }
    });
  }
  const un = byStyle[sid].filter(im => !(im.id in st.votes));
  const recent = st.order.slice(-3).map(id => IMGS[IDX[id]].room);
  const fresh = un.filter(im => !recent.includes(im.room));
  return pick(fresh.length ? fresh : un);
}
const calibDone = () => calibration().every(id => id in st.votes);

// ---------- sharing (no-database mode) ----------
function enc() {
  const v = IMGS.map(im => im.id in st.votes ? String(st.votes[im.id]) : '-').join('');
  const pool = SID.map(s => st.pool.includes(s) ? '1' : '0').join('');
  return ['v1', st.me || 'Me', pool, v].join('.');
}
function dec(code) {
  const [ver, name, pool, v] = code.trim().split('.');
  if (ver !== 'v1' || !v || v.length !== IMGS.length || pool.length !== SID.length) throw new Error('bad code');
  const votes = {}; for (let i = 0; i < v.length; i++) if (v[i] !== '-') votes[IMGS[i].id] = +v[i];
  return { name: String(name).replace(/[^\w ]/g, '').slice(0, 20) || 'Partner', pool: SID.filter((s, i) => pool[i] === '1'), votes };
}
const base = () => location.origin + location.pathname;
const myLink = () => base() + '#partner=' + encodeURIComponent(enc());
const inviteLink = () => base() + '?s=' + st.sid;           // same session: the partner joins your swipes and your style pool
const poolLink = () => st.sid ? inviteLink() : base() + '#pool=' + SID.map(s => st.pool.includes(s) ? '1' : '0').join('');
function parseHash() {
  const h = location.hash || '';
  try {
    if (h.startsWith('#partner=')) { st.partner = dec(decodeURIComponent(h.slice(9))); if (st.me) st.screen = 'results'; }
    else if (h.startsWith('#pool=')) { const bits = h.slice(6); if (bits.length === SID.length) st.pool = SID.filter((s, i) => bits[i] === '1'); if (st.me && Object.keys(st.votes).length === 0) st.screen = 'pool'; }
  } catch (e) { /* ignore bad links */ }
  if (h) history.replaceState(null, '', location.pathname + location.search);
  save();
}
async function copy(text, label) {
  try { await navigator.clipboard.writeText(text); toast(label || 'Copied'); }
  catch (e) { window.prompt('Copy this:', text); }
}
async function shareMine() {
  const link = myLink();
  if (navigator.share) { try { await navigator.share({ title: 'My swipes', text: 'My taste results', url: link }); return; } catch (e) {} }
  copy(link, 'Link copied. Send it to your partner.');
}
function toast(msg) {
  const t = document.createElement('div');
  t.textContent = msg; t.style.cssText = 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:#000d;color:#fff;padding:10px 16px;border-radius:12px;z-index:20;font-size:14px';
  document.body.appendChild(t); setTimeout(() => t.remove(), 2200);
}

// ---------- rendering ----------
const app = document.getElementById('app');
const el = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
function go(screen) { st.screen = screen; queue = null; curImg = null; save(); render(); }
function render() {
  app.innerHTML = '';
  const fn = { welcome: rWelcome, pool: rPool, swipe: rSwipe, results: rResults }[st.screen] || rWelcome;
  fn();
  if (sheet) app.appendChild(sheet);
}

// each person's swipes are kept separately on the phone, so one phone can switch between you without losing anything
function stash() { if (st.me) { st.profiles = st.profiles || {}; st.profiles[st.me] = { votes: st.votes, order: st.order, log: st.log || [] }; } }
function switchTo(name) {
  if (name !== st.me) {
    stash(); const p = (st.profiles || {})[name];
    st.me = name; st.votes = p ? p.votes : {}; st.order = p ? p.order : []; st.log = p ? p.log : [];
    if (st.partner && st.partner.name === name) st.partner = null;
  }
}
function rWelcome() {
  const w = el(`<div class="welcome"><h1>Our Place</h1>
    <p class="muted">Swipe through rooms in lots of design styles. We'll find the style you both love.</p>
    <h3>Who's swiping on this phone?</h3><div class="who">${NAMES.map(n => `<button data-n="${n}" style="${n === st.me ? 'border-color:var(--accent)' : ''}">${n}${n === st.me ? '<br><span class="small muted">current</span>' : ''}</button>`).join('')}</div>
    <p class="small muted">Your swipes are saved on this phone as you go, separately for each person. Right = like, left = not for me, up = super like.</p>
    ${st.me ? '<button class="btn ghost" id="back">← Back to swiping</button>' : ''}</div>`);
  w.querySelectorAll('[data-n]').forEach(b => b.onclick = () => {
    switchTo(b.dataset.n);
    if (!st.sid) { st.sid = randomSid(); history.replaceState(null, '', location.pathname + '?s=' + st.sid); }   // new private session
    st.screen = Object.keys(st.votes).length ? 'swipe' : 'pool'; queue = null; curImg = null; save(); render(); startSync();
  });
  const back = w.querySelector('#back'); if (back) back.onclick = () => go('swipe');
  app.appendChild(w);
}

function rPool() {
  const all = st.pool.length === SID.length;
  const p = el(`<div><h2>Which styles are in?</h2>
    <p class="muted small">Tap to include or leave out. You can change this any time. Both of you should use the same pool (see the setup link below).</p>
    <div style="margin:8px 0"><button class="btn small ghost" id="all">Select all</button><button class="btn small ghost" id="none">Clear</button></div>
    <div class="grid" id="g"></div>
    <div class="panel small"><b>Invite your partner</b><br>Send them this private link. They'll join your session with the same styles, and your results update live as you both swipe.<br><button class="btn small ghost" id="cp">Copy invite link</button></div>
    <div class="sticky"><button class="btn" id="go">Start swiping (<span id="cnt"></span> styles)</button></div></div>`);
  const g = p.querySelector('#g');
  styles.slice().sort((a, b) => a.name.localeCompare(b.name)).forEach(s => {
    const t = el(`<button class="tile ${st.pool.includes(s.id) ? 'on' : ''}" data-id="${s.id}"><img loading="lazy" src="thumb/${s.id}.jpg" alt=""><span>${s.name}</span></button>`);
    t.onclick = () => { st.pool = st.pool.includes(s.id) ? st.pool.filter(x => x !== s.id) : st.pool.concat(s.id); save(); t.classList.toggle('on'); upd(); };
    g.appendChild(t);
  });
  const upd = () => { p.querySelector('#cnt').textContent = st.pool.length; p.querySelector('#go').disabled = st.pool.length < 3; };
  p.querySelector('#all').onclick = () => { st.pool = SID.slice(); save(); render(); };
  p.querySelector('#none').onclick = () => { st.pool = []; save(); render(); };
  p.querySelector('#cp').onclick = () => copy(poolLink(), 'Setup link copied');
  p.querySelector('#go').onclick = () => go('swipe');
  upd(); app.appendChild(p);
}

// ---- image preloading: keep references so the browser keeps them decoded; warm the next cards well ahead of the swipe ----
const PRE = new Map();
function warm(src) { if (!src || PRE.has(src)) return; const i = new Image(); i.decoding = 'async'; i.src = src; PRE.set(src, i); }
function preload(im) { if (im) warm(im.src); }
function warmList(srcs, conc) {
  let k = 0;
  const run = () => { while (k < srcs.length && PRE.has(srcs[k])) k++; if (k >= srcs.length) return; const s = srcs[k++]; const i = new Image(); i.decoding = 'async'; i.onload = i.onerror = run; i.src = s; PRE.set(s, i); };
  for (let c = 0; c < (conc || 3); c++) run();
}
function warmAhead() {
  const unseen = id => !(id in st.votes);
  const calib = calibration().filter(unseen).slice(0, 8).map(id => IMGS[IDX[id]].src);
  calib.forEach(warm);
  if (!calib.length) {                                           // adaptive phase: warm the unseen images of your best styles
    const ranked = st.pool.map(sid => ({ sid, m: posterior(sid, st.votes).mean })).sort((a, b) => b.m - a.m).slice(0, 4);
    ranked.forEach(r => byStyle[r.sid].filter(im => unseen(im.id)).forEach(im => warm(im.src)));
  }
}
function warmBackground() {
  const c = navigator.connection || {};
  if (c.saveData || /(^|-)2g|3g/.test(c.effectiveType || '')) return;   // don't burn mobile data on slow connections
  setTimeout(() => warmList(calibration().map(id => IMGS[IDX[id]].src).concat(IMGS.map(i => i.src)), 3), 2500);
}
function rSwipe() {
  const done = Object.keys(st.votes).length, calib = calibration().length;
  const ok = im => im && !(im.id in st.votes) && st.pool.includes(im.style);
  const cur = ok(curImg) ? curImg : ok(queue) ? queue : nextImage();   // re-renders (menu etc.) keep the same card
  curImg = cur; queue = null;
  if (!cur) { go('results'); return; }
  const pct = Math.min(100, Math.round(done / GOAL * 100));
  const s = el(`<div style="display:flex;flex-direction:column;flex:1">
    <div class="top"><button class="icon" id="menu">☰</button>
      <div class="prog"><div class="bar"><i style="width:${pct}%"></i></div><div class="small muted" style="margin-top:3px">${done} swiped${done < calib ? ' · warm-up ' + done + '/' + calib : done >= GOAL ? ' · results are solid' : ' · ' + (GOAL - done) + ' to go for solid results'}</div></div>
      <button class="icon" id="res" ${done < calib ? 'disabled' : ''}>📊</button></div>
    <div class="stage" id="stage"></div>
    <div class="controls"><button class="round undo" id="undo" ${st.order.length ? '' : 'disabled'}>↶</button>
      <button class="round nope" id="nope">✕</button><button class="round love" id="love">★<span class="cnt">${lovesLeft()}</span></button><button class="round like" id="like">♥</button></div>
    <div class="hint">swipe right = like · left = no · up = super like (${lovesLeft()} of ${SUPERLIKES} left)</div></div>`);
  app.appendChild(s);
  const stage = s.querySelector('#stage');
  const peekNext = () => { const keep = st.votes[cur.id]; st.votes[cur.id] = 1; const n = nextImage(); if (keep === undefined) delete st.votes[cur.id]; return n; };
  const nxt = peekNext();
  queue = nxt;
  warmAhead();
  if (nxt) { const c2 = el(`<div class="card next" style="background-image:url('${nxt.src}')"></div>`); stage.appendChild(c2); preload(nxt); }
  const card = el(`<div class="card" style="background-image:url('${cur.src}')"><span class="badge like">LIKE</span><span class="badge nope">NOPE</span><span class="badge love">LOVE ★</span><div class="tag">${ROOMNAME[cur.room]}</div></div>`);
  stage.appendChild(card);
  attach(card, cur);
  const fire = v => fly(card, cur, v);
  s.querySelector('#nope').onclick = () => fire(0);
  s.querySelector('#like').onclick = () => fire(1);
  s.querySelector('#love').onclick = () => fire(2);
  s.querySelector('#undo').onclick = undo;
  s.querySelector('#menu').onclick = openMenu;
  s.querySelector('#res').onclick = () => go('results');
}
function attach(card, im) {
  let sx = 0, sy = 0, dx = 0, dy = 0, drag = false;
  const badges = () => {
    card.querySelector('.like').style.opacity = Math.max(0, Math.min(1, dx / 90));
    card.querySelector('.nope').style.opacity = Math.max(0, Math.min(1, -dx / 90));
    card.querySelector('.love').style.opacity = Math.abs(dx) < 70 ? Math.max(0, Math.min(1, -dy / 100)) : 0;
  };
  card.onpointerdown = e => { if (cardLock) return; drag = true; sx = e.clientX; sy = e.clientY; dx = dy = 0; card.setPointerCapture(e.pointerId); card.style.transition = 'none'; };
  card.onpointermove = e => { if (!drag) return; dx = e.clientX - sx; dy = e.clientY - sy; card.style.transform = `translate(${dx}px,${dy}px) rotate(${dx / 18}deg)`; badges(); };
  card.onpointerup = card.onpointercancel = () => {
    if (!drag) return; drag = false; card.style.transition = 'transform .25s';
    if (dx > 90) fly(card, im, 1); else if (dx < -90) fly(card, im, 0); else if (dy < -100 && Math.abs(dx) < 90) fly(card, im, 2);
    else { card.style.transform = ''; badges(); }
  };
}
function fly(card, im, v) {
  if (cardLock) return;
  if (v === 2 && !lovesLeft()) { openSwap(card, im); return; }
  cardLock = true;
  card.style.transition = 'transform .28s ease-out, opacity .28s';
  card.style.transform = v === 1 ? 'translate(130vw,0) rotate(24deg)' : v === 0 ? 'translate(-130vw,0) rotate(-24deg)' : 'translate(0,-110vh)';
  card.style.opacity = '0.2';
  setTimeout(() => { cardLock = false; vote(im, v); }, 230);
}
// All super likes used: show them, tap one to swap it out for this image (it becomes a normal like), or cancel.
function openSwap(card, im) {
  const mine = IMGS.filter(x => st.votes[x.id] === 2);
  const reset = () => { card.style.transition = 'transform .25s'; card.style.transform = ''; card.querySelectorAll('.badge').forEach(b => b.style.opacity = 0); };
  sheet = el(`<div class="modal"><div class="sheet"><h3 style="margin-top:0">You've used all ${SUPERLIKES} super likes</h3>
    <p class="muted small">Tap one to swap it out. It stays as a normal like, and this image gets the super like instead. Or cancel.</p>
    <div class="swap">${mine.map(x => `<button data-id="${x.id}"><img src="${x.src}" alt=""><span>${ROOMNAME[x.room]}<br><b>Replace</b></span></button>`).join('')}</div>
    <button class="btn ghost" id="sc">Cancel</button></div></div>`);
  const close = () => { sheet = null; const m = document.querySelector('.modal'); if (m) m.remove(); reset(); };
  sheet.onclick = e => { if (e.target === sheet) close(); };
  sheet.querySelector('#sc').onclick = close;
  sheet.querySelectorAll('[data-id]').forEach(b => b.onclick = () => {
    const old = b.dataset.id; st.votes[old] = 1;
    (st.log = st.log || []).push({ i: old, v: 1, t: Date.now(), swap: true }); syncEvent({ img: old, v: 1, swap: true, t: Date.now() });
    save(); sheet = null; const m = document.querySelector('.modal'); if (m) m.remove();
    fly(card, im, 2);
  });
  app.appendChild(sheet);
}
function vote(im, v) { st.votes[im.id] = v; st.order.push(im.id); (st.log = st.log || []).push({ i: im.id, v, t: Date.now() }); syncEvent({ img: im.id, v, t: Date.now() }); save(); render(); }
function undo() { const id = st.order.pop(); if (!id) return; delete st.votes[id]; (st.log = st.log || []).push({ i: id, v: 'undo', t: Date.now() }); syncEvent({ img: id, v: 'undo', t: Date.now() }); curImg = null; queue = IMGS[IDX[id]]; save(); render(); }
document.addEventListener('keydown', e => {
  if (st.screen !== 'swipe' || sheet || cardLock) return;
  const card = document.querySelector('.card:not(.next)'); if (!card) return;
  const id = (card.style.backgroundImage.match(/img\/[^/]+\/([^.]+)\.jpg/) || [])[1]; const im = id && IMGS[IDX[id]];
  if (!im) return;
  if (e.key === 'ArrowRight') fly(card, im, 1); else if (e.key === 'ArrowLeft') fly(card, im, 0); else if (e.key === 'ArrowUp') fly(card, im, 2); else if (e.key === 'Backspace') undo();
});

function openMenu() {
  sheet = el(`<div class="modal"><div class="sheet"><h3 style="margin-top:0">Menu · ${st.me}</h3>
    <button class="btn ghost" id="m1">📊 See results</button><button class="btn ghost" id="m2">🎛 Change style pool</button>
    <button class="btn ghost" id="m3">🔁 Send my swipes to partner</button><button class="btn ghost" id="m6">👤 Switch person (now ${st.me})</button><button class="btn ghost" id="m4">🗑 Reset my swipes</button>
    <button class="btn ghost" id="m5">Close</button></div></div>`);
  const close = () => { sheet = null; render(); };
  sheet.onclick = e => { if (e.target === sheet) close(); };
  sheet.querySelector('#m1').onclick = () => { sheet = null; go('results'); };
  sheet.querySelector('#m2').onclick = () => { sheet = null; go('pool'); };
  sheet.querySelector('#m3').onclick = () => { shareMine(); };
  sheet.querySelector('#m4').onclick = () => { if (confirm('Delete all of your swipes on this phone?')) { st.votes = {}; st.order = []; sheet = null; go('swipe'); } };
  sheet.querySelector('#m6').onclick = () => { sheet = null; go('welcome'); };
  sheet.querySelector('#m5').onclick = close;
  app.appendChild(sheet);
}

// ---------- results ----------
function rResults() {
  const mine = st.votes, pt = st.partner, done = Object.keys(mine).length;
  const rows = SID.map(sid => ({ sid, me: posterior(sid, mine), pt: pt ? posterior(sid, pt.votes) : null }));
  rows.forEach(r => { r.co = r.pt && r.me.n && r.pt.n ? Math.sqrt(r.me.mean * r.pt.mean) : null; });
  const ranked = (pt ? rows.filter(r => r.co !== null).sort((a, b) => b.co - a.co) : rows.filter(r => r.me.n).sort((a, b) => b.me.mean - a.me.mean));
  const key = r => pt ? r.co : r.me.mean;
  const top = ranked[0], second = ranked[1];
  let verdict = '';
  if (top) {
    if (!second) verdict = `${S[top.sid].name} is the one so far.`;
    else if (key(top) - key(second) >= MARGIN) verdict = `Go all-in on ${S[top.sid].name}. It leads clearly, so one pure style beats a mix.`;
    else if (compat(top.sid, second.sid)) verdict = `${S[top.sid].name}, with touches of ${S[second.sid].name}. They're close and sit well together.`;
    else verdict = `You're split between ${S[top.sid].name} and ${S[second.sid].name}, and they don't blend well. Pick one, or we design both.`;
  }
  const both = pt ? IMGS.filter(im => (mine[im.id] || 0) >= 1 && (pt.votes[im.id] || 0) >= 1).sort((a, b) => (mine[b.id] + pt.votes[b.id]) - (mine[a.id] + pt.votes[a.id])) : IMGS.filter(im => (mine[im.id] || 0) >= 1).sort((a, b) => mine[b.id] - mine[a.id]);
  const heroImg = top ? (both.find(im => im.style === top.sid) || byStyle[top.sid].find(im => (mine[im.id] || 0) >= 1) || byStyle[top.sid][0]) : null;
  const dislikes = (pt ? ranked.slice().reverse() : ranked.slice().reverse()).slice(0, 3).map(r => S[r.sid].name);
  const brief = top ? [
    `DESIGN BRIEF (${st.me}${pt ? ' + ' + pt.name : ''})`,
    `Lead style: ${S[top.sid].name}. ${S[top.sid].essence}`,
    second && key(top) - key(second) < MARGIN && compat(top.sid, second.sid) ? `Blend in lightly: ${S[second.sid].name}.` : 'Stay within one style; do not mix in other styles.',
    `Palette: ${S[top.sid].palette.join(', ')}`,
    `Loved by ${pt ? 'both' : 'me'}: ${both.slice(0, 8).map(im => im.id).join(', ') || 'n/a'}`,
    `Avoid: ${dislikes.join(', ')}`,
    `Rooms to design: living room, bedroom, dining room, kitchen, bathroom`
  ].join('\n') : '';

  const maxShow = ranked.slice(0, 12);
  const r = el(`<div><div class="top"><button class="icon" id="back">←</button><h2 style="margin:0;flex:1">${pt ? 'Your shared taste' : 'Your taste so far'}</h2></div>
    <p class="muted small">${done} swiped by ${st.me}${pt ? ' · ' + Object.keys(pt.votes).length + ' by ' + pt.name : ' · waiting for your partner'}</p>
    ${top ? `<div class="hero"><img src="${heroImg.src}" alt=""><div><h2 style="margin:0 0 4px">${S[top.sid].name}</h2><div class="muted small">${S[top.sid].essence}</div>
      <div class="chips">${S[top.sid].palette.map(c => `<span class="chip">${c}</span>`).join('')}</div></div></div>
      <div class="panel"><b>${verdict}</b></div>` : '<div class="panel">Swipe a few more first.</div>'}
    ${!pt && sync() && st.sid ? `<div class="panel"><b>Waiting for your partner</b><p class="small muted">As soon as they start swiping, their results appear here automatically. Send them your invite link:</p><button class="btn small" id="inv">Copy invite link</button></div>` : ''}
    ${!pt && !(sync() && st.sid) ? `<div class="panel"><b>Add your partner</b><p class="small muted">Ask them to tap ☰ → "Send my swipes", then open the link they send you, or paste their code here.</p>
      <textarea id="code" placeholder="Paste partner link or code"></textarea><button class="btn small" id="add">Add partner</button></div>` : ''}
    ${maxShow.length ? `<h3>Style scores</h3><div class="legend small"><span><b class="b-me"></b>${st.me}</span>${pt ? `<span><b class="b-pt"></b>${pt.name}</span><span><b class="b-co"></b>Both</span>` : ''}</div>
      ${maxShow.map(x => `<div class="row"><div>${S[x.sid].name}</div><div class="bars"><i class="b-me" style="width:${Math.round(x.me.mean * 100)}%"></i>${pt ? `<i class="b-pt" style="width:${Math.round(x.pt.mean * 100)}%"></i><i class="b-co" style="width:${Math.round(x.co * 100)}%"></i>` : ''}</div></div>`).join('')}` : ''}
    ${both.length ? `<h3>${pt ? 'Rooms you both liked' : 'Rooms you liked'}</h3><div class="thumbs">${both.slice(0, 16).map(im => `<img src="${im.src}" alt="">`).join('')}</div>` : ''}
    ${brief ? `<h3>Design brief</h3><textarea id="brief" readonly>${brief}</textarea><button class="btn small ghost" id="cb">Copy brief</button>` : ''}
    <div class="sticky"><button class="btn" id="more">Keep swiping</button><button class="btn ghost" id="send">Send my swipes to partner</button></div></div>`);
  app.appendChild(r);
  r.querySelector('#back').onclick = () => go('swipe');
  r.querySelector('#more').onclick = () => go('swipe');
  r.querySelector('#send').onclick = shareMine;
  const cb = r.querySelector('#cb'); if (cb) cb.onclick = () => copy(brief, 'Brief copied');
  const inv = r.querySelector('#inv'); if (inv) inv.onclick = () => copy(inviteLink(), 'Invite link copied');
  const add = r.querySelector('#add');
  if (add) add.onclick = () => {
    const raw = r.querySelector('#code').value.trim();
    const m = raw.match(/partner=([^&\s]+)/); const code = m ? decodeURIComponent(m[1]) : raw;
    try { st.partner = dec(code); save(); render(); } catch (e) { toast('That code did not work'); }
  };
}

(function () { const p = new URLSearchParams(location.search).get('s'); if (p && p.length >= 12 && p.length <= 40) st.sid = p; })();   // invite link: join that session
parseHash();
render();
startSync();
warmAhead(); warmBackground();
window.addEventListener('hashchange', () => { parseHash(); render(); });
})();
