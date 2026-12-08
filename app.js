import * as E from './engine.js';
const { SUITS, SUITN, RANKS, RPL } = E;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } } };
const BOTS = ['Айдар', 'Динара', 'Ерлан', 'Асель', 'Нурлан'];
const numW = ['', 'одна', 'две', 'три', 'четыре'];
const isRed = s => s > 1;
const cardTxt = c => RANKS[c.r] + SUITS[c.s];
const chestSvg = '<svg><use href="#chest"/></svg>';
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c; };

const solo = Object.assign({ opp: 3, deck36: true, skill: 0.7, speed: 1, mustHold: true }, store.get('sunduk-solo', {}));
let mode = null;          // 'solo' | 'online'
let S = null;             // solo game state
let V = null;             // current view
let gameNo = 0, lastSeq = 0, stage = [], fresh = new Set(), sel = { t: null, r: null, s: [] };
let room = null, code = null, tokenStr = null, pollT = null, soloT = null, gen = 0, sending = false;

/* ---------- helpers ---------- */
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 3500); }
function show(view) { for (const v of ['vHome', 'vLobby', 'vTable']) $(v).hidden = v !== view; $('bHome').hidden = view === 'vHome'; $('roomPill').hidden = !(mode === 'online' && view !== 'vHome'); }
function seg(el, opts, obj, key, onchange) {
  $(el).innerHTML = opts.map(([v, l]) => `<button type="button" class="opt${obj[key] === v ? ' on' : ''}" data-i="${opts.findIndex(o => o[0] === v)}">${l}</button>`).join('');
  $(el).onclick = e => { const b = e.target.closest('button'); if (!b || b.disabled) return; obj[key] = opts[+b.dataset.i][0]; seg(el, opts, obj, key, onchange); onchange && onchange(); };
}
const O_DECK = [[true, '36 карт'], [false, '52 карты']], O_SKILL = [[0.35, 'Слабая'], [0.7, 'Средняя'], [1, 'Отличная']], O_SPEED = [[1.6, 'Спокойно'], [1, 'Обычно'], [0.45, 'Быстро']];
function myName() { return ($('iName').value || '').trim().slice(0, 16) || 'Игрок'; }
const nm = i => i === V.me ? 'Вы' : V.players[i].name;
const vb = (i, a, b) => i === V.me ? b : a;
function log(txt, cls) { const d = document.createElement('div'); d.textContent = txt; if (cls) d.className = cls; $('log').prepend(d); }
function say(q, cls) { stage.push({ q, cls }); if (stage.length > 8) stage.shift(); }

/* ---------- events -> words ---------- */
function onEv(e) {
  const me = V.me, mine = x => x === me;
  switch (e.t) {
    case 'start': $('log').innerHTML = ''; stage = []; log(`Сдаёт ${nm(e.dealer)}. Первым ${vb(e.first, 'ходит', 'ходите')} ${nm(e.first)}.`); break;
    case 'turn': if (e.last) log(`${nm(e.p)}: карт нет — последний вопрос.`, mine(e.p) ? 'h' : ''); break;
    case 'ask': stage = []; say(`${nm(e.a)} → ${nm(e.to)}: «Есть ${RPL[e.r]}?»`, 'q'); log(`${nm(e.a)} → ${nm(e.to)}: есть ${RPL[e.r]}?`, mine(e.a) || mine(e.to) ? 'h' : ''); break;
    case 'count': say(`${nm(e.a)}: «Их ${numW[e.n]}?»`, 'a'); log(`${nm(e.a)}: их ${numW[e.n]}?`); break;
    case 'suits': say(`${nm(e.a)}: «${e.s.map(s => SUITN[s] + ' ' + SUITS[s]).join(', ')}?»`, 'a'); log(`${nm(e.a)}: ${e.s.map(s => SUITS[s]).join(' ')}?`); break;
    case 'yes': say(`${nm(e.to)}: «${e.stage === 'rank' ? 'Есть.' : 'Да.'}»`, 'ok'); log(`${nm(e.to)}: ${e.stage === 'rank' ? 'есть' : 'да'}`); break;
    case 'no': say(`${nm(e.to)}: «Нет.»`, 'no'); log(`${nm(e.to)}: нет`); break;
    case 'take': say(`${nm(e.a)} ${vb(e.a, 'забирает', 'забираете')} ${e.cards.map(cardTxt).join(' ')} и ${vb(e.a, 'спрашивает', 'спрашиваете')} дальше.`, 'ok'); log(`${nm(e.a)} ${vb(e.a, 'забирает', 'забираете')} ${e.cards.map(cardTxt).join(' ')}`, 'h'); if (mine(e.a)) e.cards.forEach(c => fresh.add(c.id)); break;
    case 'draw': if (mine(e.p) && e.card) { fresh.add(e.card.id); say(`Вы берёте из колоды ${cardTxt(e.card)}.`, 'a'); log(`Вы берёте ${cardTxt(e.card)}`, 'h'); } else { say(`${nm(e.p)} берёт карту из колоды.`, 'a'); log(`${nm(e.p)} берёт карту`); } break;
    case 'nodraw': say('Колода пуста — ход переходит.', 'a'); break;
    case 'nohand': case 'notarget': log(`${nm(e.p)}: ${e.t === 'nohand' ? 'нет карт' : 'спрашивать не у кого'} — ${vb(e.p, 'берёт', 'берёте')} из колоды`); break;
    case 'chest': say(`${nm(e.p)} ${vb(e.p, 'собирает', 'собираете')} сундучок: ${RPL[e.r]}!`, 'ok'); log(`Сундучок у ${mine(e.p) ? 'вас' : nm(e.p)}: ${RPL[e.r]}`, 'c'); break;
    case 'out': say(`${nm(e.p)} ${vb(e.p, 'выбывает', 'выбываете')}.`, 'no'); log(`${nm(e.p)} ${vb(e.p, 'выбывает', 'выбываете')}`); break;
  }
}
function applyView(v) {
  if (!v) return;
  if (v.gameNo !== undefined && v.gameNo !== gameNo) { gameNo = v.gameNo; lastSeq = 0; } // new game in the same room
  const isNewGame = v.events.some(e => e.t === 'start' && e.seq > lastSeq);
  if (isNewGame) { $('end').hidden = true; sel = { t: null, r: null, s: [] }; }
  V = v;
  for (const e of v.events) if (e.seq > lastSeq) onEv(e);
  lastSeq = v.seq;
  if (v.cur !== v.me || v.over) sel = { t: null, r: null, s: [] };
  renderTable();
}

/* ---------- table ---------- */
function cardHtml(c, extra = '') { return `<div class="card${isRed(c.s) ? ' r' : ''}${fresh.has(c.id) ? ' new' : ''}${extra}" data-r="${c.r}"><span class="c1">${RANKS[c.r]}<br>${SUITS[c.s]}</span><span class="c2">${SUITS[c.s]}</span></div>`; }
const chipsHtml = p => p.chests.map(r => `<span class="chip">${chestSvg}${RANKS[r]}</span>`).join('');
function renderTable() {
  const v = V; if (!v) return;
  show('vTable');
  const mine = v.cur === v.me && !v.over, tg = mine ? v.targets || [] : [];
  if (mine && v.phase === 'rank') { if (sel.t !== null && !tg.includes(sel.t)) sel.t = null; if (tg.length === 1) sel.t = tg[0]; if (sel.r !== null && !v.askable.includes(sel.r)) sel.r = null; }
  const host = mode === 'online' && room && room.isHost;
  $('seats').innerHTML = v.players.map((p, j) => {
    if (j === v.me) return '';
    const can = mine && v.phase === 'rank' && tg.includes(j), n = p.count;
    return `<div class="seat${v.cur === j && !v.over ? ' turn' : ''}${can ? ' can' : ''}${sel.t === j && mine ? ' sel' : ''}${p.out ? ' out' : ''}" data-j="${j}" ${can ? 'tabindex="0" role="button"' : ''}>
     <div class="who"><div class="ava">${esc(p.name[0] || '?')}</div><div><div class="nm">${esc(p.name)}${p.bot && mode === 'online' ? ' <span class="tag">бот</span>' : ''}</div><div class="sub">${p.out ? 'выбыл(а)' : n + ' ' + plural(n, 'карта', 'карты', 'карт')}${v.cur === j && !v.over ? ' · ходит' : ''}</div></div></div>
     <div class="backs">${'<i class="back"></i>'.repeat(Math.min(n, 9))}</div>
     <div class="chips">${chipsHtml(p) || '<span class="sub">Сундучков нет</span>'}</div>
     ${host && !p.bot && !v.over ? `<button class="mini" data-botify="${j}">Заменить ботом</button>` : ''}</div>`;
  }).join('');
  const dn = v.deck;
  $('pile').innerHTML = dn ? [...Array(Math.min(4, Math.ceil(dn / 6)))].map((_, i) => `<i class="back" style="top:${-i * 2}px;left:${i * 2}px"></i>`).join('') + `<b>${dn} в колоде</b>` : '<b>Колода пуста</b>';
  $('stage').innerHTML = stage.length ? stage.map(l => `<div class="${l.cls === 'q' ? 'q' : 'a'}${l.cls === 'ok' ? ' ok' : l.cls === 'no' ? ' no' : ''}">${esc(l.q)}</div>`).join('') : `<div class="q">${v.over ? 'Игра окончена' : esc(nm(v.cur)) + ' ' + vb(v.cur, 'начинает', 'начинаете')}</div>`;
  const me = v.players[v.me] || { name: '', count: 0, chests: [], out: false };
  $('me').className = 'me' + (mine ? ' turn' : '');
  const pickable = mine && v.phase === 'rank' && v.hand.length;
  $('me').innerHTML = `<div class="who"><div class="ava" style="background:var(--tq)">${esc(me.name[0] || '?')}</div><div><div class="nm">${esc(me.name)}</div><div class="sub">${me.out ? 'Вы выбыли' : v.hand.length + ' ' + plural(v.hand.length, 'карта', 'карты', 'карт')} · ${me.chests.length} ${plural(me.chests.length, 'сундучок', 'сундучка', 'сундучков')}</div></div></div>
   <div class="chips">${chipsHtml(me)}</div>
   <div class="hand">${v.hand.map(c => cardHtml(c, (pickable && v.askable.includes(c.r) ? ' pick' : '') + (mine && v.phase === 'rank' && sel.r === c.r ? ' on' : ''))).join('') || '<span class="sub" style="margin-left:-14px">Карт на руке нет</span>'}</div>
   <div class="ctl">${controls(mine)}</div>`;
  fresh.clear();
  if (v.over) showEnd();
}
function controls(mine) {
  const v = V;
  if (v.over) return '';
  if (!mine) return `<div class="note">Ходит ${esc(nm(v.cur))}… Следите за вопросами: память — половина игры.</div>`;
  const A = v.ask;
  if (v.phase === 'rank') return `${v.last ? '<div class="prompt" style="color:var(--gold)">У вас нет карт — это ваш последний вопрос.</div>' : ''}
     <div class="prompt">${sel.t === null ? 'Выберите соперника наверху' : 'Спросить у: ' + esc(nm(sel.t))} и достоинство:</div>
     <div class="row">${v.askable.map(r => `<button class="opt${sel.r === r ? ' on' : ''}" data-rank="${r}">${RANKS[r]}</button>`).join('')}</div>
     <div class="row"><button class="btn" id="bAsk" ${sel.t === null || sel.r === null || sending ? 'disabled' : ''}>${sel.t !== null && sel.r !== null ? 'Спросить: «Есть ' + RPL[sel.r] + '?»' : 'Спросить'}</button></div>`;
  if (v.phase === 'count') return `<div class="prompt">${esc(nm(A.t))}: есть ${RPL[A.r]}. Сколько их?</div><div class="row">${[...Array(v.maxCount)].map((_, i) => `<button class="opt" data-n="${i + 1}" ${sending ? 'disabled' : ''}>${i + 1}</button>`).join('')}</div>`;
  if (v.phase === 'suits') {
    const own = v.hand.filter(c => c.r === A.r).map(c => c.s);
    return `<div class="prompt">Верно, ${numW[A.n]}! Назовите ${A.n === 1 ? 'масть' : 'масти'} (${sel.s.length} из ${A.n}):</div>
     <div class="row">${[0, 1, 2, 3].map(s => `<button class="opt${isRed(s) ? ' rs' : ''}${sel.s.includes(s) ? ' on' : ''}" data-s="${s}" ${own.includes(s) ? 'disabled title="Эта карта у вас"' : ''}>${SUITS[s]} ${SUITN[s]}</button>`).join('')}</div>
     <div class="row"><button class="btn" id="bSuits" ${sel.s.length !== A.n || sending ? 'disabled' : ''}>Назвать</button></div>`;
  }
  return '';
}
function showEnd() {
  const v = V, rows = v.players.map((p, i) => ({ i, p, n: p.chests.length })).sort((a, b) => b.n - a.n);
  const top = rows[0].n, win = rows.filter(r => r.n === top);
  $('endT').textContent = win.length > 1 ? 'Ничья!' : win[0].i === v.me ? 'Вы победили!' : `Победа: ${win[0].p.name}`;
  $('endR').innerHTML = rows.map(r => `<tr><td>${esc(r.p.name)}${r.i === v.me ? ' (вы)' : ''}<div class="sub">${r.p.chests.map(x => RPL[x]).join(', ') || '—'}</div></td><td>${r.n} ${plural(r.n, 'сундучок', 'сундучка', 'сундучков')}</td></tr>`).join('');
  $('endBtns').innerHTML = mode === 'solo' ? '<button class="btn" data-end="again">Сыграть ещё</button><button class="btn ghost" data-end="setup">Настройки</button>'
    : room && room.isHost ? '<button class="btn" data-end="rematch">Новая партия</button><button class="btn ghost" data-end="lobby">В комнату</button>'
      : '<p style="margin:0;color:var(--mut)">Ждём, пока создатель комнаты начнёт новую партию…</p>';
  $('end').hidden = false;
}

/* ---------- actions ---------- */
async function act(action) {
  if (mode === 'solo') {
    try { E.load(S); E.act(V.me, action); } catch (e) { toast('Этот ход сейчас нельзя сделать'); }
    refreshSolo(); return;
  }
  sending = true; renderTable();
  try { applyOnline(await api('act', { action })); } catch (e) { toast(e.message); }
  finally { sending = false; renderTable(); }
}
$('seats').addEventListener('click', e => {
  const bf = e.target.closest('[data-botify]');
  if (bf) { const j = +bf.dataset.botify; api('botify', { seat: j }).then(applyOnline, er => toast(er.message)); return; }
  const s = e.target.closest('.seat.can'); if (!s) return; sel.t = +s.dataset.j; renderTable();
});
$('seats').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('can')) { e.preventDefault(); sel.t = +e.target.dataset.j; renderTable(); } });
$('me').addEventListener('click', e => {
  if (!V || V.over || V.cur !== V.me || sending) return;
  const c = e.target.closest('.card.pick'); if (c) { sel.r = +c.dataset.r; return renderTable(); }
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  if (b.dataset.rank !== undefined) { sel.r = +b.dataset.rank; return renderTable(); }
  if (b.id === 'bAsk') { const t = sel.t, r = sel.r; sel = { t, r: null, s: [] }; return act({ type: 'ask', t, r }); }
  if (b.dataset.n) { sel.s = []; return act({ type: 'count', n: +b.dataset.n }); }
  if (b.dataset.s !== undefined) { const s = +b.dataset.s; sel.s = sel.s.includes(s) ? sel.s.filter(x => x !== s) : sel.s.length < V.ask.n ? [...sel.s, s] : sel.s; return renderTable(); }
  if (b.id === 'bSuits') { const s = sel.s.slice(); sel.s = []; return act({ type: 'suits', s }); }
});
$('endBtns').addEventListener('click', e => {
  const b = e.target.closest('[data-end]'); if (!b) return;
  const k = b.dataset.end;
  if (k === 'again') startSolo();
  if (k === 'setup') { $('end').hidden = true; openSolo(); }
  if (k === 'rematch' || k === 'lobby') api(k).then(applyOnline, er => toast(er.message));
});

/* ---------- solo ---------- */
function openSolo() {
  seg('sOpp', [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']], solo, 'opp');
  seg('sDeck', O_DECK, solo, 'deck36'); seg('sSkill', O_SKILL, solo, 'skill'); seg('sSpeed', O_SPEED, solo, 'speed');
  $('sHold').checked = solo.mustHold; $('soloSetup').hidden = false;
}
function startSolo() {
  leaveOnline(); mode = 'solo'; gen++;
  solo.mustHold = $('sHold').checked; store.set('sunduk-solo', solo);
  const names = [myName(), ...E.shuffle(BOTS.slice()).slice(0, solo.opp)];
  S = E.newGame(names.map((n, i) => ({ name: n, bot: i > 0 })), solo);
  lastSeq = 0; gameNo = 0; stage = []; sel = { t: null, r: null, s: [] };
  $('soloSetup').hidden = true; $('end').hidden = true;
  refreshSolo();
}
function refreshSolo() {
  E.load(S); applyView(E.makeView(0, lastSeq));
  clearTimeout(soloT);
  if (!S.over && S.players[S.cur].bot) {
    const g = gen;
    soloT = setTimeout(() => { if (g !== gen) return; E.load(S); E.botStep(); refreshSolo(); }, ({ 1.6: 2200, 1: 1400, 0.45: 700 })[solo.speed] || 1400);
  }
}

/* ---------- online ---------- */
async function api(op, extra = {}) {
  const r = await fetch('/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op, code, token: tokenStr, since: lastSeq, game: gameNo, ...extra }) });
  let d = {}; try { d = await r.json(); } catch { }
  if (!r.ok) throw new Error(d.error || 'Нет связи с сервером');
  return d;
}
let lastPayload = '';
function applyOnline(d) {
  if (!d || !d.room) return;
  const key = JSON.stringify([d.room, d.view && d.view.gameNo, d.view && d.view.seq, d.view && d.view.cur, d.view && d.view.phase]);
  if (key === lastPayload) return; // nothing changed: keep the page still so clicks and hovers aren't disturbed
  lastPayload = key;
  room = d.room;
  if (room.mySeat < 0) { toast('Вас убрали из комнаты'); goHome(); return; }
  $('roomCode').textContent = room.code;
  if (room.status === 'lobby') { V = null; lastSeq = 0; gameNo = 0; $('end').hidden = true; renderLobby(); }
  else if (d.view) applyView(d.view);
}
function enterRoom(c, t) {
  leaveOnline(); clearTimeout(soloT); gen++;
  mode = 'online'; code = c; tokenStr = t; lastSeq = 0; gameNo = 0; lastPayload = ''; V = null; stage = [];
  const tokens = store.get('sunduk-tokens', {}); tokens[c] = t; store.set('sunduk-tokens', tokens);
  if (location.hash !== '#' + c) history.replaceState(null, '', '#' + c);
  poll();
}
async function poll() {
  const g = gen;
  try { const d = await api('state'); if (g !== gen) return; applyOnline(d); }
  catch (e) { if (g !== gen) return; if (/не найдена/.test(e.message)) { toast(e.message); return goHome(); } }
  if (g !== gen || mode !== 'online') return;
  pollT = setTimeout(poll, document.hidden ? 4000 : 1000);
}
function leaveOnline() { clearTimeout(pollT); pollT = null; if (mode === 'online') { mode = null; room = null; code = null; tokenStr = null; } }
function renderLobby() {
  show('vLobby');
  const link = location.origin + location.pathname + '#' + room.code;
  $('lCode').textContent = room.code; $('lLink').textContent = link;
  $('lCount').textContent = `(${room.seats.length} из 6)`;
  $('lSeats').innerHTML = room.seats.map((s, i) => `<div><span class="ava" style="width:32px;height:32px;font-size:13px">${esc(s.name[0] || '?')}</span><span>${esc(s.name)}</span>${i === room.mySeat ? '<span class="tag">вы</span>' : ''}${s.bot ? '<span class="tag">бот</span>' : ''}${i === 0 ? '<span class="tag">создатель</span>' : ''}${i > 0 && (room.isHost || i === room.mySeat) ? `<button class="x" data-rm="${i}">${i === room.mySeat ? 'Выйти' : 'Убрать'}</button>` : ''}</div>`).join('');
  $('lHostSeat').hidden = !room.isHost || room.seats.length >= 6;
  const o = { ...room.opts };
  const push = () => api('opts', { opts: o }).then(applyOnline, er => toast(er.message));
  seg('oDeck', O_DECK, o, 'deck36', push); seg('oSkill', O_SKILL, o, 'skill', push); seg('oSpeed', O_SPEED, o, 'speed', push);
  $('iHold').checked = o.mustHold; $('iHold').onchange = () => { o.mustHold = $('iHold').checked; push(); };
  for (const el of $('lOpts').querySelectorAll('button.opt,input')) el.disabled = !room.isHost;
  $('bStart').hidden = !room.isHost; $('bStart').disabled = room.seats.length < 2;
  $('lWait').textContent = room.isHost ? (room.seats.length < 2 ? 'Нужно хотя бы 2 игрока: позовите друга или добавьте бота.' : '') : 'Ждём, пока создатель комнаты начнёт игру…';
}
$('lSeats').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (!b) return; const i = +b.dataset.rm; api('remove', { seat: i }).then(d => { if (i === room.mySeat) goHome(); else applyOnline(d); }, er => toast(er.message)); });
$('bAddBot').onclick = () => api('addBot').then(applyOnline, er => toast(er.message));
$('bStart').onclick = () => api('start').then(applyOnline, er => toast(er.message));
$('bCopy').onclick = async () => { try { await navigator.clipboard.writeText($('lLink').textContent); toast('Ссылка скопирована'); } catch { toast('Скопируйте ссылку вручную'); } };

/* ---------- home ---------- */
function goHome() { leaveOnline(); clearTimeout(soloT); gen++; mode = null; V = null; $('end').hidden = true; history.replaceState(null, '', location.pathname); show('vHome'); }
function saveName() { store.set('sunduk-name', myName()); }
$('iName').value = store.get('sunduk-name', '');
$('iName').addEventListener('change', saveName);
function needName() { if (!$('iName').value.trim()) { $('iName').focus(); toast('Сначала напишите своё имя'); return true; } saveName(); return false; }
$('bCreate').onclick = async () => {
  if (needName()) return;
  try { code = null; tokenStr = null; const d = await api('create', { name: myName(), opts: solo }); enterRoom(d.code, d.token); applyOnline(d); } catch (e) { toast(e.message); }
};
async function joinCode(c) {
  c = c.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length !== 5) return toast('Код — пять знаков, например ABCDE');
  const known = store.get('sunduk-tokens', {})[c];
  if (!known && needName()) return;
  try { code = c; tokenStr = known || null; const d = await api('join', { name: myName() }); enterRoom(c, d.token); applyOnline(d); }
  catch (e) { code = null; tokenStr = null; toast(e.message); }
}
$('bJoin').onclick = () => joinCode($('iCode').value);
$('iCode').addEventListener('keydown', e => { if (e.key === 'Enter') joinCode($('iCode').value); });
$('bSolo').onclick = () => { if (needName()) return; openSolo(); };
$('fSolo').addEventListener('submit', e => { e.preventDefault(); startSolo(); });
$('bSoloCancel').onclick = () => $('soloSetup').hidden = true;
$('bHome').onclick = goHome;
$('bRules').onclick = () => $('rules').hidden = false;
$('bRulesClose').onclick = () => $('rules').hidden = true;
document.addEventListener('visibilitychange', () => { if (!document.hidden && mode === 'online') { clearTimeout(pollT); poll(); } });

// decorative fan of cards on the home screen
$('fan').innerHTML = [[11, 2], [11, 0], [11, 3], [11, 1]].map(([r, s], i) => `<div class="card${isRed(s) ? ' r' : ''}" style="transform:translateX(-50%) rotate(${(i - 1.5) * 14}deg)"><span class="c1">${RANKS[r]}<br>${SUITS[s]}</span><span class="c2">${SUITS[s]}</span></div>`).join('') + `<svg><use href="#chest"/></svg>`;

// open an invite link: /#CODE
const h = location.hash.slice(1).toUpperCase();
if (/^[A-Z0-9]{5}$/.test(h)) {
  $('iCode').value = h;
  if (store.get('sunduk-tokens', {})[h] || $('iName').value.trim()) joinCode(h); else { show('vHome'); toast('Напишите имя и нажмите «Войти»'); }
} else show('vHome');
