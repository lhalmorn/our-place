(function () {
'use strict';
const DATA = window.DATA, styles = DATA.styles, images = DATA.images, vocab = DATA.vocab || {};
// every card is a restyled photo of OUR flat: style x room x variant (classic / light / bold)
const ROOMS = ['lounge', 'kitchen', 'bed1', 'sunroom', 'bed2', 'bathroom'];
const ROOMNAME = { lounge: 'Lounge', kitchen: 'Kitchen & dining', bed1: 'Main bedroom', sunroom: 'Sunroom / study', bed2: 'Second bedroom', bathroom: 'Bathroom' };
const VARS = ['classic', 'light', 'bold'];
const VARNAME = { classic: 'Classic', light: 'Light & airy', bold: 'Bold & rich' };
const NAMES = ['Lochie', 'Eleanor'];
const SID = styles.map(s => s.id).sort();            // stable order (pool bitmask)
const S = {}; styles.forEach(s => S[s.id] = s);
const IMGS = images;                                  // sorted by id in data.js
const IDX = {}; IMGS.forEach((im, i) => IDX[im.id] = i);
const byStyle = {}; IMGS.forEach(im => (byStyle[im.style] = byStyle[im.style] || []).push(im));
const KEY = 'ourplace.v1';
const EXPLORE = 0.2;           // share of swipes that deliberately explore under-seen styles
const MARGIN = 0.06;           // lead needed for a single-style recommendation (single-person views)
const MARGIN_BOTH = 0.25;      // same, for the combined view (lead as a share of the top shared score)
const SHRINK_K = 4;            // a style needs ~4 swipes before its score counts at half strength
const GOAL = 70;               // suggested swipes for solid results
const MIN_DONE = 40;           // swipes before "I'm done" unlocks
const SUPERLIKES = 3;          // super likes each person gets (undo refunds one; a full set can be swapped)
const lovesUsed = () => Object.values(st.votes).filter(v => v === 2).length;
const lovesLeft = () => Math.max(0, SUPERLIKES - lovesUsed());

// ---------- attributes (tagged once, offline): colours, materials, mood, shapes, light, fullness, pattern, tone ----------
const ATTR = [], AIDX = {}, ALABEL = {}, AFACET = {};
IMGS.forEach(im => (im.a || []).forEach(a => { if (!(a in AIDX)) { AIDX[a] = ATTR.length; ATTR.push(a); const p = a.split(':'); AFACET[a] = p[0]; ALABEL[a] = (vocab[p[0]] && vocab[p[0]].values[p[1]]) || p[1]; } }));
const nS = SID.length, nR = ROOMS.length, nV = VARS.length, nA = ATTR.length, AOFF = nS + nR + nV, DIM = AOFF + nA;
const SIDX = {}; SID.forEach((s, i) => SIDX[s] = i);
const FEAT = IMGS.map(im => [SIDX[im.style], nS + ROOMS.indexOf(im.room), nS + nR + VARS.indexOf(im.variant)].concat((im.a || []).map(a => AOFF + AIDX[a])));
const SUPPORT = new Array(nA).fill(0); IMGS.forEach(im => (im.a || []).forEach(a => SUPPORT[AIDX[a]]++));

// styles that sit well together (used for the "one style, or a blend?" call)
const COMPAT = [['art-deco', 'hollywood-regency'], ['mid-century', 'mid-century-modern'], ['mid-century', 'scandinavian'], ['scandinavian', 'japandi'],
  ['japandi', 'organic-modern'], ['organic-modern', 'minimalist'], ['minimalist', 'contemporary'], ['contemporary', 'organic-modern'],
  ['hamptons', 'australian-coastal'], ['hamptons', 'modern-farmhouse'], ['traditional', 'parisian-apartment'], ['parisian-apartment', 'french-country'],
  ['victorian-terrace', 'federation'], ['federation', 'californian-bungalow'], ['bohemian', 'maximalist-eclectic'], ['mediterranean', 'french-country'],
  ['retro-70s', 'mid-century'], ['retro-70s', 'bohemian'], ['tropical-resort', 'australian-coastal'], ['industrial', 'brutalist'],
  ['contemporary', 'mid-century-modern'], ['traditional', 'victorian-terrace'], ['mediterranean', 'australian-coastal'], ['art-deco', 'parisian-apartment']];
const compat = (a, b) => COMPAT.some(p => (p[0] === a && p[1] === b) || (p[0] === b && p[1] === a));

let st = load() || { me: null, screen: 'welcome', pool: SID.slice(), votes: {}, order: [], why: {}, done: false, partner: null };
if (!st.why) st.why = {};
if (!st.r2) st.r2 = {}; if (!st.r2order) st.r2order = [];
// the image set changed (8 styles dropped): forget any saved swipes/choices that point at images or styles that no longer exist
(function () {
  const ok = id => IDX[id] !== undefined;
  ['votes', 'why'].forEach(k => { const o = st[k] || {}; Object.keys(o).forEach(id => { if (!ok(id)) delete o[id]; }); st[k] = o; });
  st.order = (st.order || []).filter(ok);
  if (st.log) st.log = st.log.filter(e => !e.img || ok(e.img));
  st.pool = (st.pool || []).filter(s => s in S); if (!st.pool.length) st.pool = SID.slice();
})();
let sheet = null, cardLock = false, queue = null, curImg = null, resView = 'both', resTouched = false;

function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } }

// ---------- shared database sync (Firestore, via sync.js). Everything still works offline: each phone keeps its own copy. ----------
function sync() { return window.SYNC && window.SYNC.ready ? window.SYNC : null; }
function localSave() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} }
let pushT = null;
function schedulePush() { clearTimeout(pushT); pushT = setTimeout(syncPlayer, 500); }
const pulled = {};   // 'sid|name[|r2]' -> true once this phone has MERGED that person's saved copy. Nothing is pushed before that, so a phone with fewer answers can never overwrite more.
function syncPlayer() {
  const s = sync(); if (!s || !st.sid || !st.me) return;
  const k = st.sid + '|' + st.me;
  if (pulled[k]) s.pushPlayer(st.sid, st.me, st.votes, st.pool, st.why, st.done).catch(() => {});
  if (st.screen === 'pool') s.pushPool(st.sid, st.pool).catch(() => {});
  if (pulled[k + '|r2'] && s.pushRound2 && (Object.keys(st.r2 || {}).length || st.r2done)) s.pushRound2(st.sid, st.me, st.r2, st.r2styles || [], st.r2done).catch(() => {});
}
function syncEvent(ev) { const s = sync(); if (s && st.sid && st.me) s.pushSwipe(st.sid, st.me, ev).catch(() => {}); }
const randomSid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => (b % 36).toString(36)).join('') + Date.now().toString(36).slice(-4);
let unsubs = [];
function startSync() {
  const s = sync(); if (!s || !st.sid || !st.me) return;
  unsubs.forEach(u => { try { u(); } catch (e) {} }); unsubs = [];
  const key = st.sid + '|' + st.me;
  s.getPlayer(st.sid, st.me).then(d => {                       // same person on a new/other phone: MERGE the saved copy in (never replace, never shrink)
    let ch = false;
    if (d && d.votes) {
      Object.keys(d.votes).forEach(id => { if (IDX[id] !== undefined && !(id in st.votes)) { st.votes[id] = d.votes[id]; st.order.push(id); ch = true; } });
      Object.keys(d.why || {}).forEach(id => { if (!(id in st.why) && id in st.votes) { st.why[id] = d.why[id]; ch = true; } });
      if (d.done && !st.done) { st.done = true; ch = true; }
    }
    pulled[key] = true;
    if (ch) { curImg = null; queue = null; localSave(); render(); }
    syncPlayer();
  }).catch(() => {});
  if (s.getRound2) s.getRound2(st.sid, st.me).then(d => {
    let ch = false;
    if (d && d.picks) {
      Object.keys(d.picks).forEach(k => { if (!(k in st.r2)) { st.r2[k] = d.picks[k]; st.r2order.push(k); ch = true; } });
      if ((!st.r2styles || !st.r2styles.length) && d.styles && d.styles.length) { st.r2styles = d.styles; ch = true; }
      if (d.done && !st.r2done) { st.r2done = true; ch = true; }
    }
    pulled[key + '|r2'] = true;
    if (ch) { localSave(); render(); }
    syncPlayer();
  }).catch(() => {});
  unsubs.push(s.watchSession(st.sid, d => { if (d && d.pool && !Object.keys(st.votes).length) { st.pool = d.pool.filter(x => S[x]); localSave(); } }));
  if (s.watchRound2) NAMES.filter(n => n !== st.me).forEach(n => unsubs.push(s.watchRound2(st.sid, n, d => {
    st.partnerR2 = d ? { name: n, picks: d.picks || {}, styles: d.styles || [], done: !!d.done } : null; localSave(); if (st.screen === 'results' || st.screen === 'r2res') render();
  })));
  NAMES.filter(n => n !== st.me).forEach(n => unsubs.push(s.watchPlayer(st.sid, n, d => {
    if (d && d.votes) { st.partner = { name: n, pool: d.pool || SID, votes: d.votes, why: d.why || {}, done: !!d.done, synced: true }; localSave(); if (st.screen === 'results') render(); }
  })));
}
window.addEventListener('sync-ready', startSync);
function save() { localSave(); schedulePush(); }

// ---------- the taste model: tiny logistic regression over style + room + attributes, trained only on YOUR OWN swipes (blind) ----------
const sigmoid = z => 1 / (1 + Math.exp(-z));
function fit(samples) {
  const w = new Float64Array(DIM + 1), g = new Float64Array(DIM + 1);
  let N = 0; samples.forEach(s => N += s.w); N = Math.max(1, N);
  const lam = 0.04, lr = 1.5;
  for (let it = 0; it < 80; it++) {
    g.fill(0);
    for (const s of samples) { let z = w[DIM]; for (const i of s.x) z += w[i]; const e = (sigmoid(z) - s.y) * s.w; for (const i of s.x) g[i] += e; g[DIM] += e; }
    for (let j = 0; j < DIM; j++) w[j] -= lr * (g[j] / N + lam * w[j]);
    w[DIM] -= lr * g[DIM] / N;
  }
  return w;
}
function samplesFor(votes, why) {
  const out = [];
  for (const id in votes) { const v = votes[id], i = IDX[id]; if (i === undefined) continue; out.push({ x: FEAT[i], y: v === 0 ? 0 : 1, w: v === 2 ? 2 : 1 }); }
  for (const id in (why || {})) (why[id] || []).forEach(a => { if (a in AIDX) out.push({ x: [AOFF + AIDX[a]], y: 1, w: 1.5 }); });   // "what drew you in" chips
  return out;
}
const predict = (w, i) => { let z = w[DIM]; for (const k of FEAT[i]) z += w[k]; return sigmoid(z); };
function ensemble(votes, why, K) {
  const base = samplesFor(votes, why), models = [];
  for (let k = 0; k < (K || 5); k++) models.push(fit(base.map(() => base[Math.floor(Math.random() * base.length)])));
  return models;
}
const pick = arr => arr[Math.floor(Math.random() * arr.length)];

// ---------- choosing the next image ----------
function seededShuffle(arr, seed) {
  const a = arr.slice(); let s = seed;
  const rnd = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function calibration() {   // warm-up: one classic image per style (rooms rotated), the same for both of you
  const list = [];
  SID.forEach((sid, i) => {
    for (let k = 0; k < nR; k++) { const id = sid + '_' + ROOMS[(i + k) % nR] + '_classic'; if (id in IDX) { list.push(id); break; } }
  });
  return seededShuffle(list, 20261206);
}
function nextImage() {
  for (const id of calibration()) if (!(id in st.votes)) return IMGS[IDX[id]];            // warm-up: identical for both of you
  const un = IMGS.filter(im => !(im.id in st.votes) && st.pool.includes(im.style));
  if (!un.length) return null;
  const recentR = st.order.slice(-3).map(id => IMGS[IDX[id]].room), recentS = st.order.slice(-2).map(id => IMGS[IDX[id]].style);
  const models = ensemble(st.votes, st.why, 5);
  const sc = un.map(im => {
    const ps = models.map(w => predict(w, IDX[im.id])), m = ps.reduce((a, b) => a + b, 0) / ps.length;
    const sd = Math.sqrt(ps.reduce((a, b) => a + (b - m) * (b - m), 0) / ps.length);
    return { im, m, sd, pen: (recentR.includes(im.room) ? 0.08 : 0) + (recentS.includes(im.style) ? 0.06 : 0) };
  });
  const r = Math.random();
  if (r < EXPLORE) {                                                                       // explore: the least-seen style
    const cnt = {}; Object.keys(st.votes).forEach(id => { const s = IMGS[IDX[id]].style; cnt[s] = (cnt[s] || 0) + 1; });
    const minC = Math.min(...sc.map(s => cnt[s.im.style] || 0));
    return pick(sc.filter(s => (cnt[s.im.style] || 0) === minC)).im;
  }
  const best = (f) => sc.reduce((b, s) => f(s) > f(b) ? s : b);
  return (r < 0.65 ? best(s => s.m + 0.5 * s.sd - s.pen) : best(s => s.sd - 0.5 * s.pen)).im;   // mostly likely-loved, sometimes most-uncertain
}

// ---------- scoring: per-style, per-person, combined; attribute insights ----------
function imageScore(w, votes, id) { const v = votes[id]; if (v === 0) return 0; if (v === 1) return 0.85; if (v === 2) return 1; return predict(w, IDX[id]); }
function personProfile(votes, why) {
  const w = fit(samplesFor(votes, why)), scores = {};
  SID.forEach(sid => { const a = byStyle[sid]; scores[sid] = a.reduce((t, im) => t + imageScore(w, votes, im.id), 0) / a.length; });
  // Fair comparison between people: judge each style against THAT person's own average (a harsh marker and a generous one
  // become comparable), and pull styles with few swipes toward that average (shrinkage / empirical Bayes).
  const all = IMGS.reduce((t, im) => t + imageScore(w, votes, im.id), 0) / IMGS.length;
  const gain = {};
  SID.forEach(sid => {
    const nObs = byStyle[sid].filter(im => im.id in votes).length;
    gain[sid] = (scores[sid] - all) * nObs / (nObs + SHRINK_K);
  });
  return { w, scores, gain, base: all, n: Object.keys(votes).length };
}
function attrRows(w) { return ATTR.map((a, i) => ({ a, n: SUPPORT[i], v: w[AOFF + i] })).filter(r => r.n >= 4); }
// which version of the styles someone leans to (classic / light / bold): the learned weight per variant, centred
function lean(p) {
  const v = VARS.map((_, k) => p.w[nS + nR + k]), m = v.reduce((a, b) => a + b, 0) / v.length, c = v.map(x => x - m);
  const k = c.indexOf(Math.max(...c));
  return c[k] > 0.12 ? VARS[k] : null;
}
function insights(pa, pb) {
  const A = attrRows(pa.w), B = pb ? attrRows(pb.w) : null;
  if (!B) return { loves: A.filter(r => r.v > 0.04).sort((p, q) => q.v - p.v).slice(0, 7), avoids: A.filter(r => r.v < -0.04).sort((p, q) => p.v - q.v).slice(0, 5) };
  const rows = A.map((r, i) => ({ a: r.a, x: r.v, y: B[i].v }));
  return {
    both: rows.filter(r => r.x > 0.04 && r.y > 0.04).sort((p, q) => Math.min(q.x, q.y) - Math.min(p.x, p.y)).slice(0, 7),
    avoid: rows.filter(r => r.x < -0.04 && r.y < -0.04).sort((p, q) => Math.max(p.x, p.y) - Math.max(q.x, q.y)).slice(0, 5),
    aOnly: rows.filter(r => r.x > 0.06 && r.y < 0).sort((p, q) => (q.x - q.y) - (p.x - p.y)).slice(0, 4),
    bOnly: rows.filter(r => r.y > 0.06 && r.x < 0).sort((p, q) => (q.y - q.x) - (p.y - p.x)).slice(0, 4),
  };
}
const calibDone = () => calibration().every(id => id in st.votes);

// ---------- sharing fallback (no database): swap a link ----------
function enc() {
  const v = IMGS.map(im => im.id in st.votes ? String(st.votes[im.id]) : '-').join('');
  const pool = SID.map(s => st.pool.includes(s) ? '1' : '0').join('');
  return ['v1', st.me || 'Me', pool, v].join('.');
}
function dec(code) {
  const [ver, name, pool, v] = code.trim().split('.');
  if (ver !== 'v1' || !v || v.length !== IMGS.length || pool.length !== SID.length) throw new Error('bad code');
  const votes = {}; for (let i = 0; i < v.length; i++) if (v[i] !== '-') votes[IMGS[i].id] = +v[i];
  return { name: String(name).replace(/[^\w ]/g, '').slice(0, 20) || 'Partner', pool: SID.filter((s, i) => pool[i] === '1'), votes, why: {}, done: true };
}
const base = () => location.origin + location.pathname;
const myLink = () => base() + '#partner=' + encodeURIComponent(enc());
const inviteLink = () => base() + '?s=' + st.sid;           // same session: the partner joins your swipes and your style pool
function parseHash() {
  const h = location.hash || '';
  try {
    if (h.startsWith('#partner=')) { st.partner = dec(decodeURIComponent(h.slice(9))); if (st.me) st.screen = 'results'; }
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
const SW = [['black and white', 'linear-gradient(90deg,#111 50%,#f5f2ea 50%)'], ['avocado', '#7d8a2e'], ['brick', '#a0432f'], ['hot pink', '#e8458b'], ['bright pink', '#ee5c9a'], ['aubergine', '#4a1f44'], ['burnt orange', '#c75b25'],
  ['buttery', '#f1d37a'], ['charcoal', '#3a3a3d'], ['clay', '#b86b4b'], ['corrugated', '#8a8f93'], ['cream', '#f1e8d2'], ['crisp white', '#fbfaf6'], ['pure white', '#ffffff'], ['off-white', '#f4f0e6'], ['warm white', '#f6efe0'],
  ['white', '#f7f5f0'], ['black', '#161616'], ['dark green', '#1f4a36'], ['deep green', '#16483a'], ['emerald', '#0f6b4c'], ['forest', '#254d32'], ['olive', '#707a35'], ['sage', '#9bab8b'], ['seafoam', '#a9d6c3'],
  ['pale green', '#c9dcc4'], ['soft green', '#b7cdb0'], ['dark teak', '#4d2f1c'], ['teak', '#8a5a34'], ['walnut', '#5b3d28'], ['inky', '#3a2a22'], ['deep brown', '#4a3226'], ['mushroom', '#8d7b6c'], ['brown', '#7a5236'],
  ['tan', '#c4a06f'], ['driftwood', '#a39b90'], ['weathered', '#9a9a95'], ['warm grey', '#a49d94'], ['light grey', '#c9c9c6'], ['pale grey', '#d8d8d4'], ['soft grey', '#bdbdb9'], ['raw concrete', '#8c8c88'], ['grey', '#8f8f8f'], ['greige', '#b3a99b'],
  ['taupe', '#a39485'], ['stone', '#b8ae9f'], ['sand', '#d8c8a6'], ['oatmeal', '#d9ccb4'], ['natural', '#c9ac7c'], ['pale birch', '#e4d3b0'], ['pale oak', '#d9c29a'], ['pale timber', '#dcc59f'], ['polished timber', '#8d5b32'], ['timber', '#9a6b3f'],
  ['natural wood', '#b88955'], ['burgundy', '#6e1f2e'], ['deep red', '#7d1d22'], ['rust', '#a8512b'], ['terracotta', '#b9593a'], ['coral', '#ee7a63'], ['mustard', '#c9962c'], ['ochre', '#c08a2a'], ['yellow', '#e6c43a'],
  ['gold', '#c8a24a'], ['silver', '#c0c3c6'], ['nickel', '#a9adb0'], ['navy', '#1b2a49'], ['deep navy', '#172340'], ['deep blue', '#1d3f78'], ['royal blue', '#2a4fa3'], ['sky blue', '#8fbfe0'], ['pale blue', '#c3d9ea'],
  ['soft blue', '#a9c4de'], ['dusty blue', '#8da7c0'], ['teal', '#1f7a7a'], ['lavender', '#b9a7d4'], ['blush', '#e9c4c0'], ['jewel', '#5a2d6e']];
function swatch(name) { const n = name.toLowerCase(); for (const [k, c] of SW) if (n.includes(k)) return c; return '#9a8f84'; }
const chip = c => `<span class="chip"><i class="sw" style="background:${swatch(c)}"></i>${c}</span>`;

// ---------- rendering ----------
const app = document.getElementById('app');
const el = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
function go(screen) { st.screen = screen; queue = null; curImg = null; save(); render(); }
function render() {
  app.innerHTML = '';
  if (st.screen === 'pool') st.screen = 'swipe';      // the style picker is gone: everything we have is in
  const fn = { welcome: rWelcome, swipe: rSwipe, results: rResults, r2pick: rR2Pick, r2: rR2, r2res: rR2Res }[st.screen] || rWelcome;
  fn();
  if (sheet) app.appendChild(sheet);
}

// each person's swipes are kept separately on the phone, so one phone can switch between you without losing anything
function stash() { if (st.me) { st.profiles = st.profiles || {}; st.profiles[st.me] = { votes: st.votes, order: st.order, log: st.log || [], why: st.why || {}, done: !!st.done, r2: st.r2 || {}, r2order: st.r2order || [], r2done: !!st.r2done, r2styles: st.r2styles || null }; } }
function switchTo(name) {
  if (name !== st.me) {
    stash(); const p = (st.profiles || {})[name];
    st.me = name; st.votes = p ? p.votes : {}; st.order = p ? p.order : []; st.log = p ? p.log : []; st.why = p ? (p.why || {}) : {}; st.done = p ? !!p.done : false;
    st.r2 = p ? (p.r2 || {}) : {}; st.r2order = p ? (p.r2order || []) : []; st.r2done = p ? !!p.r2done : false; st.r2styles = p ? (p.r2styles || null) : null; st.partnerR2 = null;
    if (st.partner && st.partner.name === name) st.partner = null;
  }
}
function rWelcome() {
  const w = el(`<div class="welcome"><h1>Our Place</h1>
    <p class="muted">Swipe through our own flat, restyled in lots of design styles. We'll find the style you both love.</p>
    <h3>Who's swiping on this phone?</h3><div class="who">${NAMES.map(n => `<button data-n="${n}" style="${n === st.me ? 'border-color:var(--accent)' : ''}">${n}${n === st.me ? '<br><span class="small muted">current</span>' : ''}</button>`).join('')}</div>
    <p class="small muted">Swipe on your own. You won't see each other's answers until you've both finished. Your swipes save as you go. Right = like, left = not for me, up = super like.</p>
    ${st.me ? '<button class="btn ghost" id="back">← Back to swiping</button><button class="btn ghost" id="r2w">🎨 Round 2: pick palettes</button>' : ''}</div>`);
  w.querySelectorAll('[data-n]').forEach(b => b.onclick = () => {
    switchTo(b.dataset.n);
    if (!st.sid) { st.sid = randomSid(); history.replaceState(null, '', location.pathname + '?s=' + st.sid); }   // new private session
    st.screen = 'swipe'; queue = null; curImg = null; save(); render(); startSync();
  });
  const back = w.querySelector('#back'); if (back) back.onclick = () => go('swipe');
  const r2w = w.querySelector('#r2w'); if (r2w) r2w.onclick = openR2;
  app.appendChild(w);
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
  const calib = calibration().filter(id => !(id in st.votes)).slice(0, 8).map(id => IMGS[IDX[id]].src);
  calib.forEach(warm);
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
      <div class="prog"><div class="bar"><i style="width:${pct}%"></i></div><div class="small muted" style="margin-top:3px">${done} swiped${done < calib ? ' · warm-up ' + done + '/' + calib : done >= GOAL ? ' · enough for solid results' : ' · ' + (GOAL - done) + ' to go for solid results'}</div></div>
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
  const card = el(`<div class="card" style="background-image:url('${cur.src}')"><span class="badge like">LIKE</span><span class="badge nope">NOPE</span><span class="badge love">SUPER ★</span><div class="tag">${ROOMNAME[cur.room]}</div></div>`);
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
    const old = b.dataset.id; st.votes[old] = 1; delete st.why[old];
    (st.log = st.log || []).push({ i: old, v: 1, t: Date.now(), swap: true }); syncEvent({ img: old, v: 1, swap: true, t: Date.now() });
    save(); sheet = null; const m = document.querySelector('.modal'); if (m) m.remove();
    fly(card, im, 2);
  });
  app.appendChild(sheet);
}
// After a SUPER like (only): what drew you in? The chips are this image's own attributes, so the answers become clean labels.
function openWhy(im) {
  const facets = ['colours', 'materials', 'mood', 'form', 'light', 'pattern'];
  const opts = (im.a || []).filter(a => facets.includes(AFACET[a]));
  const chosen = new Set();
  sheet = el(`<div class="modal"><div class="sheet"><h3 style="margin-top:0">★ What drew you in?</h3>
    <p class="muted small">Tap anything that made you love it. This is how it learns your taste. Or skip.</p>
    <div class="chips big">${opts.map(a => `<button class="chip pick" data-a="${a}">${ALABEL[a]}</button>`).join('')}<button class="chip pick" data-a="feel">the whole feel</button></div>
    <button class="btn" id="ws">Save</button><button class="btn ghost" id="wk">Skip</button></div></div>`);
  sheet.querySelectorAll('.pick').forEach(b => b.onclick = () => { const a = b.dataset.a; if (chosen.has(a)) { chosen.delete(a); b.classList.remove('on'); } else { chosen.add(a); b.classList.add('on'); } });
  const finish = save_ => { if (save_ && chosen.size) { st.why[im.id] = Array.from(chosen); syncEvent({ img: im.id, why: Array.from(chosen), t: Date.now() }); } sheet = null; save(); render(); };
  sheet.querySelector('#ws').onclick = () => finish(true);
  sheet.querySelector('#wk').onclick = () => finish(false);
  sheet.onclick = e => { if (e.target === sheet) finish(false); };
}
function vote(im, v) {
  st.votes[im.id] = v; st.order.push(im.id); (st.log = st.log || []).push({ i: im.id, v, t: Date.now() }); syncEvent({ img: im.id, v, t: Date.now() });
  if (v === 2) openWhy(im);      // only super likes get the follow-up question
  save(); render();
}
function undo() {
  const id = st.order.pop(); if (!id) return;
  delete st.votes[id]; delete st.why[id];
  (st.log = st.log || []).push({ i: id, v: 'undo', t: Date.now() }); syncEvent({ img: id, v: 'undo', t: Date.now() });
  curImg = null; queue = IMGS[IDX[id]]; save(); render();
}
document.addEventListener('keydown', e => {
  if (st.screen !== 'swipe' || sheet || cardLock) return;
  const card = document.querySelector('.card:not(.next)'); if (!card) return;
  const m = card.style.backgroundImage.match(/flat\/[^"')]+\.jpg/); const im = m && IMGS.find(x => x.src === m[0]);
  if (!im) return;
  if (e.key === 'ArrowRight') fly(card, im, 1); else if (e.key === 'ArrowLeft') fly(card, im, 0); else if (e.key === 'ArrowUp') fly(card, im, 2); else if (e.key === 'Backspace') undo();
});

function openMenu() {
  sheet = el(`<div class="modal"><div class="sheet"><h3 style="margin-top:0">Menu · ${st.me}</h3>
    <button class="btn ghost" id="m1">📊 My results so far</button><button class="btn ghost" id="m7">🎨 Round 2: pick palettes</button>${sync() && st.sid ? '<button class="btn ghost" id="m2">🔗 Copy invite link for your partner</button>' : ''}
    <button class="btn ghost" id="m6">👤 Switch person (now ${st.me})</button><button class="btn ghost" id="m4">🗑 Reset my swipes</button>
    <button class="btn ghost" id="m5">Close</button></div></div>`);
  const close = () => { sheet = null; render(); };
  sheet.onclick = e => { if (e.target === sheet) close(); };
  sheet.querySelector('#m1').onclick = () => { sheet = null; go('results'); };
  sheet.querySelector('#m7').onclick = () => { sheet = null; openR2(); };
  const m2 = sheet.querySelector('#m2'); if (m2) m2.onclick = () => { copy(inviteLink(), 'Invite link copied. Send it to your partner.'); };
  sheet.querySelector('#m4').onclick = () => { if (confirm('Delete all of your swipes on this phone?')) { st.votes = {}; st.order = []; st.why = {}; st.done = false; st.r2 = {}; st.r2order = []; st.r2done = false; st.r2styles = null; sheet = null; go('swipe'); } };
  sheet.querySelector('#m6').onclick = () => { sheet = null; go('welcome'); };
  sheet.querySelector('#m5').onclick = close;
  app.appendChild(sheet);
}

// ---------- results ----------
const pct = x => Math.round(x * 100);
const sg = g => (g >= 0 ? '+' : '') + Math.round(g * 100);       // signed points above/below that person's own average
const attrChips = (rows, cls) => rows.length ? `<div class="chips">${rows.map(r => `<span class="chip ${cls || ''}">${ALABEL[r.a]}</span>`).join('')}</div>` : '<p class="muted small">Not enough yet.</p>';
function lightbox(src) {
  const m = el(`<div class="modal" style="align-items:center"><img src="${src}" style="max-width:96vw;max-height:92vh;border-radius:14px" alt=""></div>`);
  m.onclick = () => m.remove(); document.body.appendChild(m);
}
// ---------- our own flat, restyled: variants (classic / light / bold) x 6 rooms ----------
const FLAT = (DATA && DATA.flat) || {};
const FROOM = { lounge: 'Lounge', kitchen: 'Kitchen & dining', bed1: 'Main bedroom', sunroom: 'Sunroom / study', bed2: 'Second bedroom', bathroom: 'Bathroom' };
const FVNAME = { classic: 'Classic', light: 'Light', bold: 'Bold' };
const flatVar = {};   // remembered variant per style while the page is open
function flatStrip(sid, v) {
  const rooms = (FLAT[sid] && FLAT[sid][v]) || [];
  return rooms.map(r => `<figure><img data-big="flat/${sid}/${r}__${v}.jpg" src="flat/${sid}/${r}__${v}.jpg" loading="lazy" alt=""><figcaption>${FROOM[r]}</figcaption></figure>`).join('');
}
function flatBlock(sid) {
  const f = FLAT[sid];
  if (!f) return '<p class="muted small">No images of our flat in this style yet. We can make them if it ranks high.</p>';
  const vs = ['classic', 'light', 'bold'].filter(v => f[v]);
  const cur = flatVar[sid] && f[flatVar[sid]] ? flatVar[sid] : vs[0];
  return `<div class="tabs vt">${vs.map(v => `<button data-fv="${sid}|${v}" class="${v === cur ? 'on' : ''}">${FVNAME[v]}</button>`).join('')}</div><div class="strip flat">${flatStrip(sid, cur)}</div>`;
}
function leanLine(view, me, pp, names) {
  const one = (p, n) => { const l = lean(p); return l ? `${n} leans ${VARNAME[l].toLowerCase()}` : `${n} has no strong lean between classic, light and bold`; };
  const txt = view === 'both' && pp ? one(me, names.me) + '; ' + one(pp, names.pt) : one(view === 'pt' && pp ? pp : me, view === 'pt' ? names.pt : names.me);
  return `<p class="small muted" style="margin:6px 0 0">${txt}.</p>`;
}
function rResults() {
  const pt = st.partner, done = Object.keys(st.votes).length;
  const me = personProfile(st.votes, st.why);
  const ptDone = pt && pt.done !== false;
  const unlocked = !!(pt && st.done && ptDone);                       // blind until BOTH have tapped "I'm done"
  const pp = pt && unlocked ? personProfile(pt.votes, pt.why) : null;
  const names = { me: st.me, pt: pt ? pt.name : 'Partner' };
  const view = !unlocked ? 'me' : (resTouched ? resView : 'both');    // 'both' | 'me' | 'pt'  (combined view only once both are done)
  // Combined = Nash product of each person's gain over their OWN average; only styles both are above-average on count as shared.
  const sc = {}, shown = {}, agreed = {}, key = {};
  const solo = view === 'pt' ? pp : me;
  if (view === 'both') {
    let topN = 0;
    SID.forEach(sid => { const a = me.gain[sid], b = pp.gain[sid]; agreed[sid] = a > 0 && b > 0; key[sid] = agreed[sid] ? 1 + Math.sqrt(a * b) : Math.min(a, b); if (agreed[sid]) topN = Math.max(topN, Math.sqrt(a * b)); });
    SID.forEach(sid => { sc[sid] = agreed[sid] && topN ? Math.sqrt(me.gain[sid] * pp.gain[sid]) / topN : 0; shown[sid] = agreed[sid] ? '+' + Math.round(Math.sqrt(me.gain[sid] * pp.gain[sid]) * 100) : 'not shared'; });
  } else {
    SID.forEach(sid => { key[sid] = solo.gain[sid]; sc[sid] = solo.base + solo.gain[sid]; shown[sid] = pct(sc[sid]) + '%'; });
  }
  const ranked = SID.slice().sort((a, b) => key[b] - key[a]);
  const top = ranked[0], second = ranked[1];
  const MG = view === 'both' ? MARGIN_BOTH : MARGIN;
  let verdict = '';
  if (sc[top] - sc[second] >= MG) verdict = `Go all-in on ${S[top].name}. It leads clearly, so one pure style beats a mix.`;
  else if (compat(top, second)) verdict = `${S[top].name}, with touches of ${S[second].name}. They're close and sit well together.`;
  else verdict = `It's close between ${S[top].name} and ${S[second].name}, and they don't blend well. Pick one, or design both.`;
  const ins = view === 'both' ? insights(me, pp) : insights(view === 'pt' ? pp : me, null);
  const heroImg = (byStyle[top].slice().sort((a, b) => ((st.votes[b.id] || 0) + (pt && unlocked ? (pt.votes[b.id] || 0) : 0)) - ((st.votes[a.id] || 0) + (pt && unlocked ? (pt.votes[a.id] || 0) : 0))))[0];
  const canFinish = calibDone() && done >= MIN_DONE;
  const r2avail = SID.some(x => DIRS[x]);
  const r2n = Object.keys(st.r2 || {}).length;
  const r2Panel = r2avail ? `<div class="panel"><b>Round 2: pick your palette</b><p class="small muted">Now the details. For your top styles you'll see the same room in two different colour and furnishing directions, and just tap the one you'd rather live in. You can do it any time, even before round 1 is finished. It stays blind again until you've both finished.</p><button class="btn" id="r2go">${st.r2done ? 'See round 2 results' : r2n ? 'Continue round 2' : 'Start round 2'}</button></div>` : '';

  const tabs = unlocked ? `<div class="tabs"><button data-v="both" class="${view === 'both' ? 'on' : ''}">Both</button><button data-v="me" class="${view === 'me' ? 'on' : ''}">${names.me}</button><button data-v="pt" class="${view === 'pt' ? 'on' : ''}">${names.pt}</button></div>` : '';
  const status = unlocked ? `<p class="muted small">Ranked by ${view === 'both' ? 'how far each style sits above each of your own averages, so it is fair if one of you marks harder; a style only counts if you are both above average' : (view === 'me' ? names.me : names.pt) + "'s taste alone"} · ${done} swiped by ${names.me}${pt ? ' · ' + Object.keys(pt.votes).length + ' by ' + names.pt : ''}</p>`
    : `<div class="panel"><b>${st.done ? (pt ? `Waiting for ${names.pt} to finish` : 'Waiting for your partner') : 'This is just you so far'}</b><p class="small muted">${st.done ? "You're done. The combined ranking appears as soon as your partner taps \"I'm done\" too." : (pt ? "To keep it blind, your partner's answers stay hidden until you've both finished." : 'Your partner joins with the invite link. Swipe on your own: the combined ranking appears once you have both tapped "I\'m done".')}</p>${sync() && st.sid ? '<button class="btn small" id="inv">Copy invite link</button>' : ''}</div>`;

  // Only OUR flat is shown (restyled photos of the actual rooms). Styles without flat images yet get a note instead.
  const hasFlat = sid => !!FLAT[sid];
  const thumbOf = sid => hasFlat(sid) ? `flat/${sid}/thumb.jpg` : `thumb/${sid}.jpg`;
  const list = ranked.map((sid, i) => `<details ${i === 0 ? 'open' : ''}><summary><span class="rk">${i + 1}</span><img class="th" src="${thumbOf(sid)}" loading="lazy" alt=""><span class="nm">${S[sid].name}</span>
      <span class="sc">${view === 'both' && pp ? `<small>${names.me[0]} ${sg(me.gain[sid])} · ${names.pt[0]} ${sg(pp.gain[sid])}</small> ` : ''}<b>${shown[sid]}</b></span></summary>
      <div class="house" data-sid="${sid}"><p class="muted small">${S[sid].essence}</p><div class="chips">${S[sid].palette.map(chip).join('')}</div>
      <h3>Our flat in ${S[sid].name}</h3>${flatBlock(sid)}</div></details>`).join('');

  const insHtml = view === 'both' ? `<h3>What you both love</h3>${attrChips(ins.both, 'good')}<h3>What you both avoid</h3>${attrChips(ins.avoid, 'bad')}
      ${ins.aOnly.length || ins.bOnly.length ? `<h3>Where you differ</h3><p class="small muted">${names.me} likes, ${names.pt} doesn't:</p>${attrChips(ins.aOnly)}<p class="small muted">${names.pt} likes, ${names.me} doesn't:</p>${attrChips(ins.bOnly)}` : ''}`
    : `<h3>${view === 'pt' ? names.pt : names.me} loves</h3>${attrChips(ins.loves, 'good')}<h3>…and avoids</h3>${attrChips(ins.avoids, 'bad')}`;

  const rank3 = ranked.slice(0, 3).map((s, i) => `${i + 1}. ${S[s].name} (${shown[s]})`).join('; ');
  const brief = [
    `DESIGN BRIEF (${names.me}${unlocked ? ' + ' + names.pt : ''})`,
    `Style ranking: ${rank3}`,
    `Lead style: ${S[top].name}. ${S[top].essence}`,
    compat(top, second) && sc[top] - sc[second] < MG ? `Blend in lightly: ${S[second].name}.` : 'Stay within one style; do not mix in other styles.',
    `Palette: ${S[top].palette.join(', ')}`,
    view === 'both' ? `Both love: ${ins.both.map(r => ALABEL[r.a]).join(', ') || 'n/a'}` : `Loves: ${(ins.loves || []).map(r => ALABEL[r.a]).join(', ')}`,
    view === 'both' ? `Both avoid: ${ins.avoid.map(r => ALABEL[r.a]).join(', ') || 'n/a'}` : `Avoids: ${(ins.avoids || []).map(r => ALABEL[r.a]).join(', ')}`,
    `Design the whole flat for each of the top 3 styles: lounge, kitchen and dining, main bedroom, sunroom/study, second bedroom, bathroom. Keep the architecture as is: windows, doors, ceiling rose and cornice, fireplace, original timber floors and the terrazzo bathroom floor.`
  ].join('\n');

  const r = el(`<div><div class="top"><button class="icon" id="back">←</button><h2 style="margin:0;flex:1">${unlocked ? 'Your shared taste' : 'Your taste so far'}</h2></div>
    ${tabs}${status}
    <div class="hero"><img src="${heroImg.src}" alt=""><div><div class="muted small">#1 ${view === 'both' ? 'for you both' : 'pick'} · ${shown[top]}</div><h2 style="margin:2px 0 4px">${S[top].name}</h2><div class="muted small">${S[top].essence}</div></div></div>
    <div class="panel"><b>${verdict}</b>${leanLine(view, me, pp, names)}</div>
    ${r2Panel}
    ${insHtml}
    <h3>All styles, ranked</h3><p class="muted small">Tap a style to see our own flat in it, in classic, light and bold versions.</p>
    <div class="ranklist">${list}</div>
    <h3>Design brief</h3><textarea id="brief" readonly>${brief}</textarea><button class="btn small ghost" id="cb">Copy brief</button>
    <div class="sticky"><button class="btn" id="more">Keep swiping</button>
      ${st.done ? '' : `<button class="btn ghost" id="fin" ${canFinish ? '' : 'disabled'}>${canFinish ? "I'm done swiping" : 'Swipe ' + Math.max(0, MIN_DONE - done) + ' more to finish'}</button>`}</div></div>`);
  app.appendChild(r);
  r.querySelector('#back').onclick = () => go('swipe');
  r.querySelector('#more').onclick = () => go('swipe');
  r.querySelector('#cb').onclick = () => copy(brief, 'Brief copied');
  const fin = r.querySelector('#fin'); if (fin) fin.onclick = () => { st.done = true; save(); render(); toast("Marked done. Waiting for your partner."); };
  const r2go = r.querySelector('#r2go'); if (r2go) r2go.onclick = openR2;
  const inv = r.querySelector('#inv'); if (inv) inv.onclick = () => copy(inviteLink(), 'Invite link copied');
  r.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { resView = b.dataset.v; resTouched = true; render(); });
  const wire = root => root.querySelectorAll('[data-big]').forEach(i => i.onclick = () => lightbox(i.dataset.big));
  wire(r);
  r.querySelectorAll('[data-fv]').forEach(b => b.onclick = () => {          // switch classic / light / bold inside one style
    const [sid, v] = b.dataset.fv.split('|'); flatVar[sid] = v;
    const box = b.closest('.house');
    box.querySelectorAll('[data-fv]').forEach(x => x.classList.toggle('on', x === b));
    const strip = box.querySelector('.strip'); strip.innerHTML = flatStrip(sid, v); strip.scrollLeft = 0; wire(strip);
  });
}

// ---------- round 2: A-or-B palette choices inside the styles you both like (separate from the round 1 swipes and model) ----------
const DIRS = DATA.dirs || {};
const R2DIRS = ['dir-sage-timber', 'dir-sand-linen', 'dir-calm-white', 'dir-walnut-cream', 'dir-green-brass', 'dir-blue-grey'];
const DIRNAME = { 'dir-sage-timber': 'Sage & timber', 'dir-sand-linen': 'Sand & linen', 'dir-calm-white': 'Calm white', 'dir-walnut-cream': 'Walnut & cream', 'dir-green-brass': 'Deep green & brass', 'dir-blue-grey': 'Soft blue-grey' };
const R2PRIOR = 2;      // shrinkage: a palette shown 3 times counts at 60% strength
const dsrc = (sid, room, d) => `flat/${sid}/${room}__${d}.jpg`;
// Which styles go to round 2: the ones with palette photos where you are both above your own average; at least the top two.
function r2PickStyles(me, pp) {
  const have = SID.filter(x => DIRS[x]);
  const key = x => { const a = me.gain[x], b = pp.gain[x]; return a > 0 && b > 0 ? 1 + Math.sqrt(a * b) : Math.min(a, b); };
  const sorted = have.slice().sort((x, y) => key(y) - key(x));
  const agreed = sorted.filter(x => me.gain[x] > 0 && pp.gain[x] > 0);
  return (agreed.length >= 2 ? agreed : sorted.slice(0, Math.min(2, sorted.length)));
}
// Round 2 does not wait for round 1. Default = every style with palette photos; if both have finished round 1, pre-tick only the shared ones.
function r2Suggest() {
  const all = SID.filter(x => DIRS[x]), pt = st.partner;
  if (st.done && pt && pt.done !== false && Object.keys(st.votes).length && Object.keys(pt.votes).length) {
    const picked = r2PickStyles(personProfile(st.votes, st.why), personProfile(pt.votes, pt.why));
    if (picked.length) return picked;
  }
  return all;
}
function openR2() { go(st.r2done ? 'r2res' : (st.r2styles && st.r2styles.length) ? 'r2' : 'r2pick'); }
let r2sel = null;
function rR2Pick() {
  const have = SID.filter(x => DIRS[x]);
  if (!r2sel) r2sel = new Set(r2Suggest());
  const per = 9;
  const r = el(`<div><div class="top"><button class="icon" id="back">←</button><h2 style="margin:0;flex:1">Round 2: palettes</h2></div>
    <p class="muted small">Pick the styles you want to compare. For each one you'll choose between two colour directions, ${per} times, in different rooms. You don't need to have finished round 1. Your picks stay hidden from each other until you've both finished.</p>
    <div class="grid">${have.map(x => `<button class="tile ${r2sel.has(x) ? 'on' : ''}" data-s="${x}"><img src="flat/${x}/thumb.jpg" alt=""><span>${S[x].name}</span></button>`).join('')}</div>
    <div class="sticky"><button class="btn" id="go"></button></div></div>`);
  app.appendChild(r);
  const upd = () => { const n = r2sel.size, b = r.querySelector('#go'); b.disabled = !n; b.textContent = n ? `Start: ${n} style${n > 1 ? 's' : ''}, ${n * per} comparisons` : 'Pick at least one style'; };
  r.querySelectorAll('.tile').forEach(b => b.onclick = () => { const x = b.dataset.s; r2sel.has(x) ? r2sel.delete(x) : r2sel.add(x); b.classList.toggle('on'); upd(); });
  r.querySelector('#go').onclick = () => { st.r2styles = have.filter(x => r2sel.has(x)); r2sel = null; go('r2'); };
  r.querySelector('#back').onclick = () => go('swipe');
  upd();
}
// Same plan for both of you: 9 comparisons per style, every palette shown 3 times, rooms rotated, sides pre-mixed.
function r2Plan() {
  const plan = [];
  const withDirs = SID.filter(x => DIRS[x]);
  (st.r2styles || []).forEach(sid => {
    const si = withDirs.indexOf(sid);
    const dirs = seededShuffle(R2DIRS.filter(d => DIRS[sid] && ROOMS.some(r => (DIRS[sid][r] || []).includes(d))), 7001 + si * 13);
    if (dirs.length < 3) return;
    const E = dirs.length === 6 ? [[0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3], [0, 3], [1, 4], [2, 5]]
      : dirs.flatMap((d, i) => dirs.slice(i + 1).map(e => [i, dirs.indexOf(e)])).slice(0, 9);
    E.forEach((e, k) => {
      const a = dirs[e[0]], b = dirs[e[1]];
      let room = null;
      for (let j = 0; j < nR; j++) { const r = ROOMS[(k + si + j) % nR], L = DIRS[sid][r] || []; if (L.includes(a) && L.includes(b)) { room = r; break; } }
      if (!room) return;
      const flip = ((si + 1) * 131 + (k + 1) * 97) % 2 === 1;
      const lo = a < b ? a : b, hi = a < b ? b : a;
      plan.push({ sid, room, key: [sid, room, lo, hi].join('|'), top: flip ? b : a, bot: flip ? a : b });
    });
  });
  return plan;
}
function r2Gains(picks, sid) {
  const w = {}, n = {};
  Object.keys(picks || {}).forEach(k => {
    const [s, , a, b] = k.split('|'); if (s !== sid) return; const v = picks[k];
    n[a] = (n[a] || 0) + 1; n[b] = (n[b] || 0) + 1;
    if (v === 'tie') { w[a] = (w[a] || 0) + 0.5; w[b] = (w[b] || 0) + 0.5; } else w[v] = (w[v] || 0) + 1;
  });
  const g = {}; R2DIRS.forEach(d => { if (n[d]) g[d] = ((w[d] || 0) / n[d] - 0.5) * n[d] / (n[d] + R2PRIOR); });
  return g;
}
function rR2() {
  const plan = r2Plan(), total = plan.length;
  if (!total) { go('results'); return; }
  const idx = plan.findIndex(p => !(p.key in st.r2));
  if (idx < 0) { if (!st.r2done) { st.r2done = true; save(); } go('r2res'); return; }
  const p = plan[idx];
  [plan[idx + 1], plan[idx + 2]].forEach(q => { if (q) { warm(dsrc(q.sid, q.room, q.top)); warm(dsrc(q.sid, q.room, q.bot)); } });
  const s = el(`<div style="display:flex;flex-direction:column;flex:1">
    <div class="top"><button class="icon" id="back">←</button><div class="prog"><div class="bar"><i style="width:${Math.round(idx / total * 100)}%"></i></div><div class="small muted" style="margin-top:3px">Round 2 · ${S[p.sid].name} · ${idx + 1} of ${total}</div></div></div>
    <p style="margin:2px 0 8px"><b>${ROOMNAME[p.room]}</b>: which would you rather live in?</p>
    <div class="abwrap">${[p.top, p.bot].map(d => `<button class="ab" data-d="${d}" style="background-image:url('${dsrc(p.sid, p.room, d)}')"></button>`).join('')}</div>
    <div class="controls" style="align-items:center"><button class="round undo" id="undo2" ${st.r2order.length ? '' : 'disabled'}>↶</button><button class="btn ghost small" id="tie" style="margin:0">About the same</button></div>
    <div class="hint">tap the one you prefer</div></div>`);
  app.appendChild(s);
  const choose = v => { st.r2[p.key] = v; st.r2order.push(p.key); save(); render(); };
  s.querySelectorAll('.ab').forEach(b => b.onclick = () => choose(b.dataset.d));
  s.querySelector('#tie').onclick = () => choose('tie');
  s.querySelector('#undo2').onclick = () => { const k = st.r2order.pop(); if (k) { delete st.r2[k]; st.r2done = false; save(); render(); } };
  s.querySelector('#back').onclick = () => go('results');
}
function rR2Res() {
  const pt = st.partnerR2, names = { me: st.me, pt: (pt && pt.name) || (st.partner && st.partner.name) || NAMES.find(n => n !== st.me) || 'Partner' };
  if (!(st.r2styles && st.r2styles.length)) { go('r2pick'); return; }
  const total = r2Plan().length, mine = Object.keys(st.r2 || {}).length;
  if (!st.r2done && mine < total) { go('r2'); return; }
  const ok = st.r2done && pt && pt.done;
  if (!ok) {
    const r = el(`<div><div class="top"><button class="icon" id="back">←</button><h2 style="margin:0;flex:1">Round 2</h2></div>
      <div class="panel"><b>${st.r2done ? `Waiting for ${names.pt} to finish round 2` : 'Almost there'}</b><p class="small muted">${st.r2done ? "You're done. The shared palette results appear as soon as your partner has answered all of theirs." : ''} Your picks stay hidden until you've both finished.</p>${sync() && st.sid ? '<button class="btn small" id="inv">Copy invite link</button>' : ''}</div></div>`);
    app.appendChild(r);
    r.querySelector('#back').onclick = () => go('results');
    const inv = r.querySelector('#inv'); if (inv) inv.onclick = () => copy(inviteLink(), 'Invite link copied');
    return;
  }
  const rows = (st.r2styles || []).map(sid => {
    const a = r2Gains(st.r2, sid), b = r2Gains(pt.picks, sid);
    const ds = R2DIRS.filter(d => d in a && d in b);
    const info = ds.map(d => { const ag = a[d] > 0 && b[d] > 0; return { d, a: a[d], b: b[d], ag, key: ag ? 1 + Math.sqrt(a[d] * b[d]) : Math.min(a[d], b[d]) }; }).sort((x, y) => y.key - x.key);
    return { sid, info };
  }).filter(x => x.info.length);
  const sgn = g => (g >= 0 ? '+' : '') + Math.round(g * 100);
  const cards = rows.map(({ sid, info }) => {
    const w = info[0], rooms = ROOMS.filter(r => (DIRS[sid][r] || []).includes(w.d));
    return `<div class="panel"><h3 style="margin-top:0">${S[sid].name}</h3>
      <div class="muted small">${w.ag ? 'You both like most:' : 'No palette you both rate above average here. Closest:'}</div>
      <h2 style="margin:2px 0 8px">${DIRNAME[w.d]}</h2>
      <div class="strip flat">${rooms.map(r => `<figure><img data-big="${dsrc(sid, r, w.d)}" src="${dsrc(sid, r, w.d)}" loading="lazy" alt=""><figcaption>${ROOMNAME[r]}</figcaption></figure>`).join('')}</div>
      <div class="muted small" style="margin-top:8px">All palettes (${names.me[0]} · ${names.pt[0]} · shared):</div>
      ${info.map(x => `<div class="row" style="grid-template-columns:1fr auto"><span>${DIRNAME[x.d]}</span><span class="small muted">${names.me[0]} ${sgn(x.a)} · ${names.pt[0]} ${sgn(x.b)} · <b>${x.ag ? '+' + Math.round(Math.sqrt(x.a * x.b) * 100) : 'not shared'}</b></span></div>`).join('')}</div>`;
  }).join('');
  const brief = 'PALETTE CHOICE (round 2)\n' + rows.map(({ sid, info }) => `${S[sid].name}: ${DIRNAME[info[0].d]}${info[0].ag ? ' (both like it)' : ' (no shared favourite)'}`).join('\n');
  const r = el(`<div><div class="top"><button class="icon" id="back">←</button><h2 style="margin:0;flex:1">Your shared palettes</h2></div>
    <p class="muted small">Each of you picked between two colour directions ${total} times in a blind round. Scores are points above your own average, so a harder marker is still fair; a palette only counts as shared when you are both above average.</p>
    ${cards}<textarea id="brief2" readonly>${brief}</textarea><button class="btn small ghost" id="cb2">Copy</button>
    <div class="sticky"><button class="btn" id="back2">Back to style results</button></div></div>`);
  app.appendChild(r);
  r.querySelector('#back').onclick = r.querySelector('#back2').onclick = () => go('results');
  r.querySelector('#cb2').onclick = () => copy(brief, 'Copied');
  r.querySelectorAll('[data-big]').forEach(i => i.onclick = () => lightbox(i.dataset.big));
}

(function () { const p = new URLSearchParams(location.search).get('s'); if (p && p.length >= 12 && p.length <= 40) st.sid = p; })();   // invite link: join that session
parseHash();
render();
startSync();
warmAhead(); warmBackground();
window.addEventListener('hashchange', () => { parseHash(); render(); });
window.__ourplace = { get st() { return st; }, r2Plan, r2Gains, r2PickStyles, personProfile, insights, nextImage, IMGS, SID, S, calibration };   // handy for testing
})();
