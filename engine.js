// Sunduk game engine. Shared by the browser (solo games) and the Netlify function (online rooms).
// All state lives in one plain JSON object, so it can be stored and reloaded between requests.
export const SUITS = ['♠', '♣', '♥', '♦'];
export const SUITN = ['пики', 'трефы', 'черви', 'бубны'];
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'В', 'Д', 'К', 'Т'];
export const RPL = ['двойки', 'тройки', 'четвёрки', 'пятёрки', 'шестёрки', 'семёрки', 'восьмёрки', 'девятки', 'десятки', 'валеты', 'дамы', 'короли', 'тузы'];
const rnd = n => Math.floor(Math.random() * n);
export function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }

let S = null, M = null;
const P = i => S.players[i];
const cnt = (p, r) => p.hand.filter(c => c.r === r).length;
function emit(e) {
  e.seq = ++S.seq; S.events.push(e);
  if (S.events.length > 400) S.events.splice(0, S.events.length - 400);
  memEvent(e);
}
export function load(state) { S = state; M = state.mem; return S; }

// players: [{name, bot}] ; opts: {deck36, mustHold, skill}
export function newGame(players, opts) {
  const ranks = opts.deck36 ? [4, 5, 6, 7, 8, 9, 10, 11, 12] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const deck = []; let id = 0;
  for (const r of ranks) for (let s = 0; s < 4; s++) deck.push({ r, s, id: id++ });
  shuffle(deck);
  const n = players.length;
  S = {
    ranks, deck, opts: { deck36: !!opts.deck36, mustHold: opts.mustHold !== false, skill: opts.skill ?? 0.7 },
    players: players.map(p => ({ name: p.name, bot: !!p.bot, hand: [], chests: [], out: false })),
    cur: 0, phase: 'rank', ask: null, last: false, over: false, events: [], seq: 0,
    mem: { loc: {}, has: [...Array(n)].map(() => ({})), exact: [...Array(n)].map(() => ({})), no: [...Array(n)].map(() => ({})), notN: [...Array(n)].map(() => ({})) },
  };
  M = S.mem;
  for (let k = 0; k < 7; k++) for (const p of S.players) if (S.deck.length) p.hand.push(S.deck.pop());
  const dealer = rnd(n); S.cur = (dealer + 1) % n;
  emit({ t: 'start', dealer, first: S.cur });
  S.players.forEach((p, i) => { sortHand(p); checkChests(i); });
  startTurn();
  return S;
}
function sortHand(p) { p.hand.sort((a, b) => a.r - b.r || a.s - b.s); }
function checkChests(i) {
  const p = P(i);
  for (const r of S.ranks) if (cnt(p, r) === 4) { p.hand = p.hand.filter(c => c.r !== r); p.chests.push(r); emit({ t: 'chest', p: i, r }); }
}
export function targets(i) { return S.players.map((p, j) => j).filter(j => j !== i && !P(j).out && P(j).hand.length > 0); }
const chested = r => S.players.some(p => p.chests.includes(r));
export function askable(i) {
  const p = P(i);
  if (p.hand.length === 0) return S.ranks.filter(r => !chested(r));
  if (S.opts.mustHold) return [...new Set(p.hand.map(c => c.r))];
  return S.ranks.filter(r => !chested(r) && cnt(p, r) < 4);
}
export function maxCount(i, r) { return Math.min(3, 4 - cnt(P(i), r)); }
function draw(i) { const c = S.deck.pop(); P(i).hand.push(c); sortHand(P(i)); emit({ t: 'draw', p: i, card: c }); checkChests(i); }
const advance = () => { S.cur = (S.cur + 1) % S.players.length; };
function checkOver() {
  const done = S.players.reduce((a, p) => a + p.chests.length, 0) === S.ranks.length || S.players.every(p => p.out);
  if (done && !S.over) { S.over = true; S.phase = 'over'; emit({ t: 'over' }); }
  return S.over;
}
function startTurn() {
  let guard = 0;
  while (!checkOver()) {
    if (++guard > 10000) throw new Error('loop');
    const i = S.cur, p = P(i);
    if (p.out) { advance(); continue; }
    const tg = targets(i);
    if (p.hand.length === 0) {
      if (tg.length) { S.last = true; S.phase = 'rank'; S.ask = null; emit({ t: 'turn', p: i, last: true }); return; }
      if (S.deck.length) { emit({ t: 'nohand', p: i }); draw(i); advance(); continue; }
      p.out = true; emit({ t: 'out', p: i }); advance(); continue;
    }
    if (!tg.length) {
      if (S.deck.length) { emit({ t: 'notarget', p: i }); draw(i); advance(); continue; }
      p.out = true; emit({ t: 'out', p: i }); advance(); continue;
    }
    S.last = false; S.phase = 'rank'; S.ask = null; emit({ t: 'turn', p: i, last: false }); return;
  }
}
function fail() {
  const i = S.cur;
  if (S.last) { P(i).out = true; emit({ t: 'out', p: i, lastFail: true }); }
  else if (S.deck.length) draw(i);
  else emit({ t: 'nodraw', p: i });
  S.ask = null; advance(); startTurn();
}
export function askRank(t, r) {
  if (S.phase !== 'rank' || !targets(S.cur).includes(t) || !askable(S.cur).includes(r)) throw new Error('bad ask');
  const n = cnt(P(t), r); S.ask = { a: S.cur, t, r, n };
  emit({ t: 'ask', a: S.cur, to: t, r, last: S.last });
  if (!n) { emit({ t: 'no', a: S.cur, to: t, r, stage: 'rank' }); return fail(); }
  emit({ t: 'yes', a: S.cur, to: t, r, stage: 'rank' }); S.phase = 'count';
}
export function askCount(n) {
  if (S.phase !== 'count' || !(n >= 1 && n <= maxCount(S.cur, S.ask.r))) throw new Error('bad count');
  const A = S.ask; emit({ t: 'count', a: A.a, to: A.t, r: A.r, n });
  if (n !== A.n) { emit({ t: 'no', a: A.a, to: A.t, r: A.r, stage: 'count', n }); return fail(); }
  emit({ t: 'yes', a: A.a, to: A.t, r: A.r, stage: 'count', n }); S.phase = 'suits';
}
export function askSuits(arr) {
  if (S.phase !== 'suits' || !Array.isArray(arr) || arr.length !== S.ask.n || new Set(arr).size !== arr.length || arr.some(s => ![0, 1, 2, 3].includes(s))) throw new Error('bad suits');
  const A = S.ask, real = P(A.t).hand.filter(c => c.r === A.r);
  emit({ t: 'suits', a: A.a, to: A.t, r: A.r, s: arr.slice() });
  if (!real.every(c => arr.includes(c.s))) { emit({ t: 'no', a: A.a, to: A.t, r: A.r, stage: 'suits' }); return fail(); }
  P(A.t).hand = P(A.t).hand.filter(c => c.r !== A.r);
  P(A.a).hand.push(...real); sortHand(P(A.a));
  emit({ t: 'take', a: A.a, from: A.t, r: A.r, cards: real });
  checkChests(A.a);
  S.ask = null; startTurn();
}
// Run one action for seat `seat`; throws on anything illegal.
export function act(seat, a) {
  if (S.over || S.cur !== seat) throw new Error('not your turn');
  if (a.type === 'ask') return askRank(+a.t, +a.r);
  if (a.type === 'count') return askCount(+a.n);
  if (a.type === 'suits') return askSuits((a.s || []).map(Number));
  throw new Error('bad action');
}

/* ---- bots: shared public memory; skill = chance to use it on a decision ---- */
function memEvent(e) {
  if (!M) return;
  if (e.t === 'ask' && S.opts.mustHold && !e.last) M.has[e.a][e.r] = Math.max(M.has[e.a][e.r] || 0, 1);
  if (e.t === 'no' && e.stage === 'rank') { M.no[e.to][e.r] = true; M.exact[e.to][e.r] = 0; M.has[e.to][e.r] = 0; }
  if (e.t === 'yes' && e.stage === 'rank') { M.no[e.to][e.r] = false; M.has[e.to][e.r] = Math.max(M.has[e.to][e.r] || 0, 1); }
  if (e.t === 'no' && e.stage === 'count') (M.notN[e.to][e.r] = M.notN[e.to][e.r] || []).push(e.n);
  if (e.t === 'yes' && e.stage === 'count') { M.exact[e.to][e.r] = e.n; M.has[e.to][e.r] = e.n; }
  if (e.t === 'take') {
    for (const c of e.cards) M.loc[c.id] = e.a;
    M.no[e.from][e.r] = true; M.exact[e.from][e.r] = 0; M.has[e.from][e.r] = 0;
    M.has[e.a][e.r] = (M.has[e.a][e.r] || 0) + e.cards.length; M.no[e.a][e.r] = false; M.exact[e.a][e.r] = null;
    M.notN[e.a][e.r] = []; M.notN[e.from][e.r] = [];
  }
  if (e.t === 'draw') { M.no[e.p] = {}; M.exact[e.p] = {}; M.notN[e.p] = {}; }
  if (e.t === 'chest') for (let j = 0; j < S.players.length; j++) { M.has[j][e.r] = 0; M.no[j][e.r] = true; }
}
const knownCards = (j, r) => S.players[j].hand.filter(c => c.r === r && M.loc[c.id] === j);
function botPlan(i, skill) {
  const me = P(i), use = Math.random() < skill; let best = null;
  for (const t of targets(i)) for (const r of askable(i)) {
    let sc = Math.random() * 10 + cnt(me, r) * 4;
    if (use) {
      const kn = knownCards(t, r).length, lb = Math.max(kn, M.has[t][r] || 0);
      if (M.no[t][r]) sc -= 60; else if (lb > 0) sc += 100 + lb * 10;
      else { let pool = 4 - cnt(me, r); for (let j = 0; j < S.players.length; j++) if (j !== i) pool -= knownCards(j, r).length; sc += pool * 4; }
    }
    if (!best || sc > best.sc) best = { t, r, sc };
  }
  return best;
}
function botCount(i, skill) {
  const A = S.ask, mx = maxCount(i, A.r), use = Math.random() < skill;
  if (use && M.exact[A.t][A.r]) return Math.min(mx, M.exact[A.t][A.r]);
  let pool = 4 - cnt(P(i), A.r);
  if (use) for (let j = 0; j < S.players.length; j++) if (j !== i && j !== A.t) pool -= knownCards(j, A.r).length;
  if (use && !S.deck.length && targets(i).length === 1) return Math.max(1, Math.min(mx, pool));
  const lb = use ? Math.max(1, knownCards(A.t, A.r).length, M.has[A.t][A.r] || 0) : 1;
  const bad = use ? (M.notN[A.t][A.r] || []) : [];
  const opts = []; for (let n = lb; n <= Math.min(mx, Math.max(lb, pool)); n++) if (!bad.includes(n)) opts.push(n);
  if (!opts.length) return 1 + rnd(mx);
  return Math.random() < 0.65 ? opts[0] : opts[rnd(opts.length)];
}
function botSuits(i, skill) {
  const A = S.ask, use = Math.random() < skill, own = P(i).hand.filter(c => c.r === A.r).map(c => c.s);
  const pick = use ? knownCards(A.t, A.r).map(c => c.s) : [];
  const elsewhere = []; if (use) for (let j = 0; j < S.players.length; j++) if (j !== i && j !== A.t) elsewhere.push(...knownCards(j, A.r).map(c => c.s));
  const pool = shuffle([0, 1, 2, 3].filter(s => !own.includes(s) && !pick.includes(s)));
  pool.sort((a, b) => elsewhere.includes(a) - elsewhere.includes(b));
  while (pick.length < A.n) pick.push(pool.shift());
  return pick;
}
// One step for the bot whose turn it is: asks a rank, or a count, or suits. Returns false if it's not a bot's turn.
export function botStep() {
  if (S.over || !P(S.cur).bot) return false;
  const i = S.cur, sk = S.opts.skill;
  if (S.phase === 'rank') { const p = botPlan(i, sk); askRank(p.t, p.r); }
  else if (S.phase === 'count') askCount(botCount(i, sk));
  else if (S.phase === 'suits') askSuits(botSuits(i, sk));
  return true;
}

// What one seat may see. Other hands are counts only; drawn cards are hidden from everyone else.
export function makeView(seat, sinceSeq = 0) {
  const mine = !S.over && S.cur === seat;
  const v = {
    seq: S.seq, me: seat, cur: S.cur, phase: S.phase, over: S.over, last: S.last, deck: S.deck.length, ranks: S.ranks,
    opts: S.opts,
    players: S.players.map(p => ({ name: p.name, bot: p.bot, count: p.hand.length, chests: p.chests, out: p.out })),
    hand: seat >= 0 && P(seat) ? P(seat).hand : [],
    ask: S.ask ? { a: S.ask.a, t: S.ask.t, r: S.ask.r, n: S.phase === 'suits' ? S.ask.n : undefined } : null,
    events: S.events.filter(e => e.seq > sinceSeq).map(e => e.t === 'draw' && e.p !== seat ? { t: 'draw', p: e.p, seq: e.seq } : e),
  };
  if (mine) {
    v.targets = targets(seat);
    v.askable = askable(seat);
    if (S.ask) v.maxCount = maxCount(seat, S.ask.r);
  }
  return v;
}
// Replace a seat's player with a bot (someone left).
export function botify(seat) { P(seat).bot = true; }
