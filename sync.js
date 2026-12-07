// Live sync via Cloud Firestore (project our-place-swipe, Sydney). Loaded as a module; exposes window.SYNC for app.js.
// Data layout:  sessions/{sid}                      { pool: [...styleIds], updatedAt }
//               sessions/{sid}/players/{name}       { votes: { imageId: 0|1|2 }, pool, updatedAt }
//               sessions/{sid}/round2/{name}        { picks: { 'style|room|dirA|dirB': winnerDir|'tie' }, styles, done }  (round 2 A-or-B)
//               sessions/{sid}/swipes/{autoId}      { who, img, v, t }   <- full event log for the backend generator
// Security rules only allow access when you know the long private session id (see Firestore rules).
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getFirestore, doc, setDoc, getDoc, onSnapshot, collection, addDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

if (window.FIREBASE_CONFIG) {
  try {
    const db = getFirestore(initializeApp(window.FIREBASE_CONFIG));
    const player = (sid, name) => doc(db, 'sessions', sid, 'players', name);
    window.SYNC = {
      ready: true,
      pushPlayer: (sid, name, votes, pool, why, done) => setDoc(player(sid, name), { votes, pool, why: why || {}, done: !!done, updatedAt: Date.now() }),
      pushRound2: (sid, name, picks, styles, done) => setDoc(doc(db, 'sessions', sid, 'round2', name), { picks, styles, done: !!done, updatedAt: Date.now() }),
      getRound2: async (sid, name) => { const s = await getDoc(doc(db, 'sessions', sid, 'round2', name)); return s.exists() ? s.data() : null; },
      watchRound2: (sid, name, cb) => onSnapshot(doc(db, 'sessions', sid, 'round2', name), s => cb(s.exists() ? s.data() : null), () => {}),
      pushPool: (sid, pool) => setDoc(doc(db, 'sessions', sid), { pool, updatedAt: Date.now() }, { merge: true }),
      pushSwipe: (sid, name, ev) => addDoc(collection(db, 'sessions', sid, 'swipes'), Object.assign({ who: name }, ev)),
      getPlayer: async (sid, name) => { const s = await getDoc(player(sid, name)); return s.exists() ? s.data() : null; },
      watchPlayer: (sid, name, cb) => onSnapshot(player(sid, name), s => cb(s.exists() ? s.data() : null), () => {}),
      watchSession: (sid, cb) => onSnapshot(doc(db, 'sessions', sid), s => cb(s.exists() ? s.data() : null), () => {}),
    };
    window.dispatchEvent(new Event('sync-ready'));
  } catch (e) { console.warn('sync disabled:', e); }
}
