// Online rooms for Sunduk. One JSON document per room in a key-value store (Netlify Blobs in production).
// Every change is a compare-and-swap on the document's ETag, so two players can't overwrite each other.
import * as E from '../public/engine.js';

const BOT_MS = { 1.6: 2200, 1: 1400, 0.45: 700 };
const MAX_SEATS = 6;
const BOT_NAMES = ['Айдар', 'Динара', 'Ерлан', 'Асель', 'Нурлан', 'Жанар'];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const token = () => crypto.randomUUID().replace(/-/g, '');
const cleanName = n => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Игрок';
const newCode = () => [...Array(5)].map(() => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');

function cleanOpts(o = {}, prev = {}) {
  const skill = [0.35, 0.7, 1].includes(+o.skill) ? +o.skill : (prev.skill ?? 0.7);
  const speed = [1.6, 1, 0.45].includes(+o.speed) ? +o.speed : (prev.speed ?? 1);
  return {
    deck36: o.deck36 === undefined ? (prev.deck36 ?? true) : !!o.deck36,
    mustHold: o.mustHold === undefined ? (prev.mustHold ?? true) : !!o.mustHold,
    skill, speed,
  };
}
function seatOf(room, tok) { return tok ? room.seats.findIndex(s => s.token === tok) : -1; }
function needHost(room, tok) { if (!tok || room.hostToken !== tok) throw new HttpError(403, 'Это может только создатель комнаты'); }

async function read(store, code) {
  const r = await store.getWithMetadata('room:' + code, { type: 'json' });
  if (!r || !r.data) throw new HttpError(404, 'Комната не найдена. Проверьте код.');
  return r;
}
async function update(store, code, fn) {
  for (let i = 0; i < 6; i++) {
    const { data, etag } = await read(store, code);
    const out = fn(data);
    data.updated = Date.now();
    const w = await store.setJSON('room:' + code, data, { onlyIfMatch: etag });
    if (w.modified) return { room: data, out };
    await new Promise(r => setTimeout(r, 40 + Math.random() * 120));
  }
  throw new HttpError(409, 'Сервер занят, попробуйте ещё раз');
}

function startGame(room) {
  if (room.seats.length < 2) throw new HttpError(400, 'Нужно хотя бы 2 игрока');
  room.game = E.newGame(room.seats.map(s => ({ name: s.name, bot: s.bot })), room.opts);
  room.status = 'play';
  room.gameNo = (room.gameNo || 0) + 1;
  room.lastAt = Date.now();
}
function lobbyInfo(room, tok) {
  return {
    code: room.code, status: room.status, opts: room.opts, isHost: room.hostToken === tok, mySeat: seatOf(room, tok),
    seats: room.seats.map(s => ({ name: s.name, bot: s.bot })),
  };
}
function payload(room, tok, since, gameNo) {
  const out = { room: lobbyInfo(room, tok) };
  if (room.game) {
    E.load(room.game);
    out.view = E.makeView(seatOf(room, tok), gameNo === room.gameNo ? since : 0);
    out.view.gameNo = room.gameNo;
  }
  return out;
}

export async function handle(req, store) {
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'POST only');
    const b = await req.json().catch(() => ({}));
    const op = b.op, tok = typeof b.token === 'string' ? b.token : '';
    const code = String(b.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    const since = Math.max(0, +b.since || 0), gameNo = +b.game || 0;

    if (op === 'create') {
      const t = token();
      for (let i = 0; i < 8; i++) {
        const c = newCode();
        const room = { code: c, status: 'lobby', hostToken: t, opts: cleanOpts(b.opts), seats: [{ name: cleanName(b.name), token: t, bot: false }], game: null, created: Date.now(), updated: Date.now() };
        const w = await store.setJSON('room:' + c, room, { onlyIfNew: true });
        if (w.modified) return json({ code: c, token: t, ...payload(room, t, 0) });
      }
      throw new HttpError(500, 'Не удалось создать комнату');
    }
    if (!code) throw new HttpError(400, 'Нужен код комнаты');

    if (op === 'join') {
      const { room, out } = await update(store, code, room => {
        const mine = seatOf(room, tok);
        if (mine >= 0) return tok; // already seated: rejoin
        if (room.status !== 'lobby') throw new HttpError(409, 'Игра уже идёт. Попросите создателя комнаты начать новую партию.');
        if (room.seats.length >= MAX_SEATS) throw new HttpError(409, 'За столом уже 6 игроков');
        const t = token();
        room.seats.push({ name: cleanName(b.name), token: t, bot: false });
        return t;
      });
      return json({ code, token: out, ...payload(room, out, 0) });
    }

    if (op === 'state') {
      let { data: room } = await read(store, code);
      const g = room.game;
      if (room.status === 'play' && g && !g.over && g.players[g.cur].bot && Date.now() - (room.lastAt || 0) >= (BOT_MS[room.opts.speed] || 1400)) {
        try {
          ({ room } = await update(store, code, r => {
            const gg = r.game;
            if (r.status !== 'play' || !gg || gg.over || !gg.players[gg.cur].bot || Date.now() - (r.lastAt || 0) < (BOT_MS[r.opts.speed] || 1400)) return;
            E.load(gg); E.botStep(); r.lastAt = Date.now();
          }));
        } catch (e) { if (!(e instanceof HttpError && e.status === 409)) throw e; }
      }
      return json(payload(room, tok, since, gameNo));
    }

    const { room } = await update(store, code, room => {
      const seat = seatOf(room, tok);
      if (seat < 0) throw new HttpError(403, 'Вы не за этим столом');
      switch (op) {
        case 'opts': needHost(room, tok); if (room.status !== 'lobby') throw new HttpError(409, 'Игра уже идёт'); room.opts = cleanOpts(b.opts, room.opts); break;
        case 'addBot': {
          needHost(room, tok); if (room.status !== 'lobby') throw new HttpError(409, 'Игра уже идёт');
          if (room.seats.length >= MAX_SEATS) throw new HttpError(409, 'Мест больше нет');
          const used = new Set(room.seats.map(s => s.name));
          room.seats.push({ name: BOT_NAMES.find(n => !used.has(n)) || 'Бот', token: null, bot: true }); break;
        }
        case 'remove': {
          const i = +b.seat;
          if (room.status !== 'lobby') throw new HttpError(409, 'Игра уже идёт');
          if (!(i > 0 && i < room.seats.length)) throw new HttpError(400, 'Нет такого места');
          if (i !== seat) needHost(room, tok);
          room.seats.splice(i, 1); break;
        }
        case 'start': needHost(room, tok); if (room.status !== 'lobby') throw new HttpError(409, 'Игра уже идёт'); startGame(room); break;
        case 'rematch': needHost(room, tok); if (!room.game?.over) throw new HttpError(409, 'Партия ещё не закончена'); startGame(room); break;
        case 'lobby': needHost(room, tok); room.status = 'lobby'; room.game = null; break;
        case 'botify': {
          needHost(room, tok); const i = +b.seat;
          if (!room.game || !(i > 0 && i < room.seats.length)) throw new HttpError(400, 'Нет такого места');
          room.seats[i].bot = true; room.seats[i].token = null; E.load(room.game); E.botify(i); break;
        }
        case 'act': {
          if (room.status !== 'play' || !room.game) throw new HttpError(409, 'Игра не идёт');
          E.load(room.game);
          try { E.act(seat, b.action || {}); } catch (e) { throw new HttpError(409, 'Этот ход сейчас нельзя сделать'); }
          room.lastAt = Date.now(); break;
        }
        default: throw new HttpError(400, 'Неизвестная команда');
      }
    });
    return json(payload(room, tok, since, gameNo));
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: 'Ошибка сервера' }, 500);
  }
}
