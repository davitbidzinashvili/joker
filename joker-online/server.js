'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { Game, botAction } = require('./lib/game');

const PORT = Number(process.env.PORT || 3000);
const SPEED = Number(process.env.SPEED || 1); // 1 = ნორმალური, ნაკლები = სწრაფი (ტესტისთვის)
const TURN_MS = Number(process.env.TURN_MS) || 60000; // სვლის დრო: პირველი 30 წმ მწვანე, მეორე 30 წმ წითელი, მერე ავტო-თამაში
const SHOW_CODES = process.env.SHOW_CODES !== '0'; // ტესტ რეჟიმში კოდები ეკრანზეც ჩანს

/* ===================== მონაცემთა ბაზა (JSON ფაილი) ===================== */
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data', 'db.json');
let db = { users: [], sessions: {}, verified: { emails: [], phones: [] } };
try {
  db = Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
} catch (_) {}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(db));
    fs.renameSync(DB_FILE + '.tmp', DB_FILE);
  }, 200);
}

function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function checkPw(pw, stored) {
  const [salt, h] = stored.split(':');
  const x = crypto.scryptSync(pw, salt, 64);
  const y = Buffer.from(h, 'hex');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const normEmail = (e) => {
  const v = String(e || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 120 ? v : null;
};
const normPhone = (p) => {
  let d = String(p || '').replace(/[^\d]/g, '');
  if (d.length === 9 && d[0] === '5') d = '995' + d; // ქართული ნომერი +995-ის გარეშე
  if (d.length < 10 || d.length > 15) return null;
  return '+' + d;
};

/* ===================== კოდების გაგზავნა ===================== */
// ნაგულისხმევად კოდი კონსოლში იწერება (და ეკრანზეც ჩანს SHOW_CODES-ით).
// რეალური გაგზავნისთვის: SMTP_URL (მეილი, საჭიროა `npm i nodemailer`) და SMS_WEBHOOK_URL (SMS პროვაიდერი).
async function sendEmail(to, code) {
  console.log(`[მეილი → ${to}] კოდი: ${code}`);
  if (!process.env.SMTP_URL) return;
  try {
    const nodemailer = require('nodemailer');
    const tr = nodemailer.createTransport(process.env.SMTP_URL);
    await tr.sendMail({
      from: process.env.MAIL_FROM || 'ჯოკერი <no-reply@example.com>',
      to,
      subject: 'ჯოკერი — დადასტურების კოდი',
      text: `თქვენი კოდია: ${code}`,
    });
  } catch (e) {
    console.error('მეილის გაგზავნა ვერ მოხერხდა:', e.message);
  }
}
async function sendSms(to, code) {
  console.log(`[SMS → ${to}] კოდი: ${code}`);
  if (!process.env.SMS_WEBHOOK_URL) return;
  try {
    await fetch(process.env.SMS_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: process.env.SMS_WEBHOOK_AUTH || '' },
      body: JSON.stringify({ to, text: `ჯოკერი: თქვენი კოდია ${code}` }),
    });
  } catch (e) {
    console.error('SMS-ის გაგზავნა ვერ მოხერხდა:', e.message);
  }
}
const genCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');

/* ===================== HTTP / API ===================== */
const app = express();

/* სხვა საიტიდან (Netlify) შემოსვლის ნებართვა. ავტორიზაცია ტოკენით ხდება და არა cookie-ით,
   ამიტომ ეს უსაფრთხოა. დამატებითი მისამართები: CLIENT_ORIGINS=https://a.com,https://b.com */
const EXTRA_ORIGINS = (process.env.CLIENT_ORIGINS || '').split(',').map((x) => x.trim().replace(/\/$/, '')).filter(Boolean);
function originAllowed(origin) {
  if (!origin) return true;
  if (EXTRA_ORIGINS.includes(origin)) return true;
  return /^https:\/\/[a-z0-9-]+\.(netlify\.app|github\.io)$/i.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && originAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
/* ჩატვირთვის ეკრანი ამით ამოწმებს, გაიღვიძა თუ არა სერვერმა */
app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const hits = new Map();
function limited(req, max = 30) {
  const k = req.ip + ':' + Math.floor(Date.now() / 60000);
  const n = (hits.get(k) || 0) + 1;
  hits.set(k, n);
  if (hits.size > 5000) hits.clear();
  return n > max;
}

const pendings = new Map(); // id -> {...}
setInterval(() => {
  const now = Date.now();
  for (const [id, p] of pendings) if (now - p.created > 15 * 60 * 1000) pendings.delete(id);
}, 60 * 1000).unref();

function newSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions[token] = { userId: user.id, created: Date.now() };
  save();
  return token;
}
const publicUser = (u) => ({ id: u.id, name: u.name });

function createUser(p) {
  const user = { id: crypto.randomUUID(), name: p.name, email: p.email, phone: p.phone, pass: p.pass, created: Date.now() };
  db.users.push(user);
  return user;
}

app.post('/api/register/start', async (req, res) => {
  if (limited(req, 20)) return res.status(429).json({ error: 'ძალიან ბევრი მცდელობა, სცადეთ ცოტა ხანში' });
  const name = String(req.body.name || '').trim();
  const email = normEmail(req.body.email);
  const phone = normPhone(req.body.phone);
  const password = String(req.body.password || '');
  if (name.length < 2 || name.length > 20) return res.status(400).json({ error: 'სახელი უნდა იყოს 2-20 სიმბოლო' });
  if (!email) return res.status(400).json({ error: 'მეილი არასწორია' });
  if (!phone) return res.status(400).json({ error: 'ტელეფონის ნომერი არასწორია' });
  if (password.length < 6) return res.status(400).json({ error: 'პაროლი მინიმუმ 6 სიმბოლო უნდა იყოს' });
  if (db.users.some((u) => u.email === email)) return res.status(409).json({ error: 'ეს მეილი უკვე რეგისტრირებულია' });
  if (db.users.some((u) => u.phone === phone)) return res.status(409).json({ error: 'ეს ნომერი უკვე რეგისტრირებულია' });

  const p = { name, email, phone, pass: hashPw(password), created: Date.now(), attempts: 0, codes: {}, need: {} };
  p.need.email = !db.verified.emails.includes(email); // უკვე დადასტურებული აღარ მოითხოვს კოდს
  p.need.phone = !db.verified.phones.includes(phone);
  if (!p.need.email && !p.need.phone) {
    const user = createUser(p);
    return res.json({ done: true, token: newSession(user), user: publicUser(user) });
  }
  const id = crypto.randomBytes(12).toString('hex');
  pendings.set(id, p);
  const dev = {};
  if (p.need.email) {
    p.codes.email = genCode();
    dev.email = p.codes.email;
    sendEmail(email, p.codes.email);
  }
  if (p.need.phone) {
    p.codes.phone = genCode();
    dev.phone = p.codes.phone;
    sendSms(phone, p.codes.phone);
  }
  res.json({ done: false, pendingId: id, need: p.need, devCodes: SHOW_CODES ? dev : undefined });
});

app.post('/api/register/resend', (req, res) => {
  if (limited(req, 10)) return res.status(429).json({ error: 'ძალიან ბევრი მცდელობა' });
  const p = pendings.get(String(req.body.pendingId || ''));
  if (!p) return res.status(404).json({ error: 'რეგისტრაციის სესია ამოიწურა, დაიწყეთ თავიდან' });
  const dev = {};
  if (p.need.email) {
    p.codes.email = genCode();
    dev.email = p.codes.email;
    sendEmail(p.email, p.codes.email);
  }
  if (p.need.phone) {
    p.codes.phone = genCode();
    dev.phone = p.codes.phone;
    sendSms(p.phone, p.codes.phone);
  }
  res.json({ ok: true, devCodes: SHOW_CODES ? dev : undefined });
});

app.post('/api/register/verify', (req, res) => {
  const p = pendings.get(String(req.body.pendingId || ''));
  if (!p) return res.status(404).json({ error: 'რეგისტრაციის სესია ამოიწურა, დაიწყეთ თავიდან' });
  if (++p.attempts > 12) {
    pendings.delete(String(req.body.pendingId));
    return res.status(429).json({ error: 'ძალიან ბევრი არასწორი მცდელობა, დაიწყეთ თავიდან' });
  }
  const eCode = String(req.body.emailCode || '').trim();
  const pCode = String(req.body.phoneCode || '').trim();
  let wrong = [];
  if (p.need.email && eCode) {
    if (eCode === p.codes.email) {
      p.need.email = false;
      if (!db.verified.emails.includes(p.email)) db.verified.emails.push(p.email);
    } else wrong.push('მეილის');
  }
  if (p.need.phone && pCode) {
    if (pCode === p.codes.phone) {
      p.need.phone = false;
      if (!db.verified.phones.includes(p.phone)) db.verified.phones.push(p.phone);
    } else wrong.push('ნომრის');
  }
  save();
  if (!p.need.email && !p.need.phone) {
    if (db.users.some((u) => u.email === p.email || u.phone === p.phone)) return res.status(409).json({ error: 'ასეთი მომხმარებელი უკვე არსებობს' });
    const user = createUser(p);
    pendings.delete(String(req.body.pendingId));
    return res.json({ done: true, token: newSession(user), user: publicUser(user) });
  }
  res.json({ done: false, need: p.need, error: wrong.length ? wrong.join(' და ') + ' კოდი არასწორია' : undefined });
});

/* ხმოვანი კავშირის ICE სერვერები: STUN + TURN (TURN სჭირდება მობილურ/კორპორატიულ ქსელებს).
   საკუთარი TURN: TURN_URL="turn:host:3478,turns:host:443?transport=tcp" TURN_USER=... TURN_PASS=...
   თუ არ არის მითითებული, გამოიყენება უფასო საჯარო OpenRelay (შეზღუდული, ყოველთვის სანდო არაა). */
app.get('/api/ice', (_req, res) => {
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:global.stun.twilio.com:3478'] }];
  if (process.env.TURN_URL) {
    iceServers.push({ urls: process.env.TURN_URL.split(',').map((x) => x.trim()), username: process.env.TURN_USER || '', credential: process.env.TURN_PASS || '' });
  } else {
    iceServers.push({
      urls: ['turn:openrelay.metered.ca:80', 'turn:openrelay.metered.ca:443', 'turn:openrelay.metered.ca:443?transport=tcp', 'turns:openrelay.metered.ca:443?transport=tcp'],
      username: 'openrelayproject',
      credential: 'openrelayproject',
    });
  }
  res.json({ iceServers });
});

/* შესვლა მხოლოდ სახელით (რეგისტრაციის გარეშე) */
app.post('/api/guest', (req, res) => {
  if (limited(req, 60)) return res.status(429).json({ error: 'ძალიან ბევრი მცდელობა, სცადეთ ცოტა ხანში' });
  const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 20) return res.status(400).json({ error: 'სახელი უნდა იყოს 2–20 სიმბოლო' });
  const u = createUser({ name, email: null, phone: null, pass: null });
  res.json({ token: newSession(u), user: publicUser(u) });
});

app.post('/api/login', (req, res) => {
  if (limited(req, 30)) return res.status(429).json({ error: 'ძალიან ბევრი მცდელობა, სცადეთ ცოტა ხანში' });
  const login = String(req.body.login || '').trim();
  const password = String(req.body.password || '');
  const email = normEmail(login);
  const phone = normPhone(login);
  const u = db.users.find((x) => (email && x.email === email) || (phone && x.phone === phone));
  if (!u || !checkPw(password, u.pass)) return res.status(401).json({ error: 'მეილი/ნომერი ან პაროლი არასწორია' });
  res.json({ token: newSession(u), user: publicUser(u) });
});

app.post('/api/logout', (req, res) => {
  const t = String(req.body.token || '');
  if (db.sessions[t]) {
    delete db.sessions[t];
    save();
  }
  res.json({ ok: true });
});

/* ===================== Socket.IO ===================== */
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5, cors: { origin: (origin, cb) => cb(null, originAllowed(origin)) } });

const rooms = new Map(); // code -> room
const userRoom = new Map(); // userId -> code
const userSockets = new Map(); // userId -> socket
const lobbyChat = [];
const BOT_NAMES = ['ბოტი გიო', 'ბოტი ნინო', 'ბოტი დათო', 'ბოტი მაკა', 'ბოტი ლევანი', 'ბოტი თამარი'];

io.use((socket, next) => {
  const t = socket.handshake.auth && socket.handshake.auth.token;
  const s = t && db.sessions[t];
  const u = s && db.users.find((x) => x.id === s.userId);
  if (!u) return next(new Error('auth'));
  socket.user = u;
  next();
});

function genRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += chars[crypto.randomInt(chars.length)];
    if (!rooms.has(c)) return c;
  }
}

/* ===== მაგიდის კოდები: ავტომატური სამნიშნა რიცხვები ===== */
function genTableCodes(k) {
  const used = new Set();
  for (const r of rooms.values()) for (const c of Object.values(r.codes)) used.add(c);
  const free = [];
  for (let n = 100; n <= 999; n++) if (!used.has(String(n))) free.push(String(n));
  if (free.length < k) return null;
  const out = [];
  for (let i = 0; i < k; i++) out.push(free.splice(crypto.randomInt(free.length), 1)[0]);
  return out;
}
// solo: ერთი კოდი ყველასთვის; pairs: A (ადგილები 1,3) და B (ადგილები 2,4) გუნდების ცალკე კოდები
function codesFor(room, mySeat, isHost) {
  if (room.mode === 'solo') return { mine: room.codes.all, opp: null };
  const team = mySeat >= 0 && mySeat % 2 === 1 ? 'B' : 'A';
  const other = team === 'A' ? 'B' : 'A';
  return { mine: room.codes[team], opp: isHost ? room.codes[other] : null };
}

function roomView(room, userId) {
  const mySeat = room.seats.findIndex((s) => s && !s.bot && s.userId === userId);
  return {
    code: room.code,
    codes: codesFor(room, mySeat, userId === room.hostId),
    mode: room.mode,
    status: room.status,
    hostId: room.hostId,
    mySeat,
    seats: room.seats.map((s) =>
      s
        ? {
            userId: s.bot ? null : s.userId,
            name: s.name,
            bot: !!s.bot,
            connected: s.bot ? true : userSockets.has(s.userId),
            auto: s.bot ? false : !!s.auto,
            away: s.bot ? false : !!(s.auto || s.left || !userSockets.has(s.userId)),
            voice: s.bot ? null : room.voice.has(s.userId) ? { muted: !!room.voice.get(s.userId).muted } : null,
          }
        : null
    ),
    game: room.game ? room.game.view(mySeat) : null,
    timer: room.turnSeat != null && room.turnStart ? { seat: room.turnSeat, elapsed: Math.round((Date.now() - room.turnStart) / SPEED) } : null,
  };
}

const timerSig = (room) => (room.turnSeat == null ? '' : room.turnSeat + ':' + room.turnStart);

function emitRoom(room) {
  room.emittedSig = timerSig(room);
  for (const s of room.seats) {
    if (s && !s.bot) {
      const sock = userSockets.get(s.userId);
      if (sock) sock.emit('room', roomView(room, s.userId));
    }
  }
}

function roomsList() {
  return [...rooms.values()].map((r) => ({
    code: r.code,
    mode: r.mode,
    status: r.status,
    players: r.seats.filter(Boolean).map((s) => s.name),
    open: r.seats.filter((s) => !s).length,
  }));
}
function emitRooms() {
  // მაგიდები საჯარო არ არის (პაროლიანი რეჟიმი), სია არავის ეგზავნება
}

function pushChat(arr, msg, max) {
  arr.push(msg);
  while (arr.length > max) arr.shift();
}

const isAuto = (seat) => !!seat && (seat.bot || seat.auto);

function clearTurn(room) {
  clearTimeout(room.turnTimeout);
  room.turnTimeout = null;
  room.turnKey = null;
  room.turnSeat = null;
  room.turnStart = null;
}

function turnKey(g, actor) {
  return [g.dealIdx, g.phase, actor, g.trick.plays.length, g.bids.filter((b) => b !== null).length].join(':');
}

// ცოცხალი მოთამაშის სვლის ტაიმერი: ვადის გასვლისას მოთამაშე ავტო-რეჟიმში გადადის სანამ არ დაბრუნდება
function startTurn(room, actor) {
  const g = room.game;
  const key = turnKey(g, actor);
  if (room.turnKey === key && room.turnTimeout) return;
  clearTurn(room);
  room.turnKey = key;
  room.turnSeat = actor;
  room.turnStart = Date.now();
  room.turnTimeout = setTimeout(() => {
    room.turnTimeout = null;
    const seat = room.seats[actor];
    if (!rooms.has(room.code) || !room.game || room.game.actor() !== actor || !seat || seat.bot) return;
    seat.auto = true;
    emitRoom(room);
    advance(room);
  }, TURN_MS * SPEED);
}

// ყოველი advance-ის შემდეგ, თუ ტაიმერი შეიცვალა, კლიენტებს ახალი მდგომარეობა ეგზავნებათ
function advance(room) {
  advanceInner(room);
  if (rooms.has(room.code) && timerSig(room) !== room.emittedSig) emitRoom(room);
}

function advanceInner(room) {
  clearTimeout(room.timer);
  room.timer = null;
  const g = room.game;
  if (!g) {
    clearTurn(room);
    return;
  }
  const d = (ms) => Math.max(5, ms * SPEED);
  if (g.phase === 'trickEnd') {
    clearTurn(room);
    room.timer = setTimeout(() => {
      g.finishTrick();
      emitRoom(room);
      advance(room);
    }, d(1200));
    return;
  }
  if (g.phase === 'dealEnd') {
    clearTurn(room);
    room.timer = setTimeout(() => {
      g.nextDeal();
      if (g.phase === 'gameOver') {
        room.status = 'over';
        emitRooms();
      }
      emitRoom(room);
      advance(room);
    }, d(2500));
    return;
  }
  if (g.phase === 'gameOver') {
    clearTurn(room);
    room.status = 'over';
    return;
  }
  const actor = g.actor();
  if (actor == null) {
    clearTurn(room);
    return;
  }
  if (isAuto(room.seats[actor])) {
    clearTurn(room);
    room.timer = setTimeout(() => {
      botAction(g, actor);
      emitRoom(room);
      advance(room);
    }, d(600 + Math.random() * 500));
  } else startTurn(room, actor);
}

function removeFromVoice(room, userId) {
  if (room.voice.delete(userId)) {
    for (const s of room.seats) {
      if (s && !s.bot && s.userId !== userId) {
        const sock = userSockets.get(s.userId);
        if (sock) sock.emit('voice:left', { userId });
      }
    }
  }
}

function deleteRoom(room) {
  clearTimeout(room.timer);
  clearTurn(room);
  clearTimeout(room.abandonTimer);
  rooms.delete(room.code);
  for (const seat of room.seats) {
    if (seat && !seat.bot && userRoom.get(seat.userId) === room.code) {
      userRoom.delete(seat.userId);
      const sock = userSockets.get(seat.userId);
      if (sock) {
        sock.leave('room:' + room.code);
        sock.emit('room', null);
      }
    }
  }
}

const presentHumans = (room) => room.seats.filter((s) => s && !s.bot && !s.left && userSockets.has(s.userId));

// თუ ყველა ადამიანი მოთამაშე გავიდა/გაითიშა და 3 წუთში არავინ დაბრუნდა, მაგიდა იშლება
function checkAbandoned(room) {
  if (!rooms.has(room.code)) return;
  if (presentHumans(room).length) {
    clearTimeout(room.abandonTimer);
    room.abandonTimer = null;
    return;
  }
  if (room.abandonTimer) return;
  room.abandonTimer = setTimeout(() => {
    room.abandonTimer = null;
    if (rooms.has(room.code) && !presentHumans(room).length) {
      deleteRoom(room);
      emitRooms();
    }
  }, 180000 * SPEED);
  room.abandonTimer.unref();
}

function leaveRoom(userId, { silent } = {}) {
  const code = userRoom.get(userId);
  const room = code && rooms.get(code);
  userRoom.delete(userId);
  const sock = userSockets.get(userId);
  if (sock && code) sock.leave('room:' + code);
  if (!room) return;
  removeFromVoice(room, userId);
  const si = room.seats.findIndex((s) => s && !s.bot && s.userId === userId);
  if (si >= 0) {
    if (room.status === 'playing') {
      // ადგილი რჩება მისთვის: თამაშს ავტო-რეჟიმი აგრძელებს, დაბრუნება იმავე კოდით შეუძლია
      room.seats[si].left = true;
      room.seats[si].auto = true;
    } else room.seats[si] = null;
  }
  const staying = room.seats.filter((s) => s && !s.bot && !s.left);
  if (!staying.length) {
    deleteRoom(room); // ოთხივე გავიდა: მაგიდა გაუქმდა
  } else {
    if (room.hostId === userId) room.hostId = staying[0].userId;
    emitRoom(room);
    advance(room);
  }
  emitRooms();
  if (sock && !silent) sock.emit('room', null);
}

function getRoom(socket) {
  const code = userRoom.get(socket.user.id);
  return code ? rooms.get(code) : null;
}

const chatTimes = new Map();
function chatOk(userId) {
  const now = Date.now();
  const arr = (chatTimes.get(userId) || []).filter((t) => now - t < 10000);
  arr.push(now);
  chatTimes.set(userId, arr);
  return arr.length <= 6;
}
const joinTimes = new Map();
function joinOk(userId) {
  const now = Date.now();
  const arr = (joinTimes.get(userId) || []).filter((t) => now - t < 60000);
  arr.push(now);
  joinTimes.set(userId, arr);
  return arr.length <= 10; // პაროლის გამოცნობის შეზღუდვა
}
const cleanText = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 300);

io.on('connection', (socket) => {
  const user = socket.user;
  const old = userSockets.get(user.id);
  if (old && old !== socket) {
    old.emit('kicked');
    old.disconnect(true);
  }
  userSockets.set(user.id, socket);

  socket.emit('me', publicUser(user));
  socket.emit('lobbyChat', lobbyChat);

  // ახალი გვერდი (არა რეკონექტი): ძველი მაგიდა მხოლოდ იმავე კოდით შეყვანისას უბრუნდება
  if (socket.handshake.auth && socket.handshake.auth.fresh && getRoom(socket)) leaveRoom(user.id, { silent: true });
  const existing = getRoom(socket);
  if (existing) {
    socket.join('room:' + existing.code);
    socket.emit('roomChat', existing.chat);
    const mine = existing.seats.find((x) => x && !x.bot && x.userId === user.id);
    if (mine) mine.auto = false; // დაბრუნდა
    checkAbandoned(existing);
    emitRoom(existing);
    advance(existing);
  } else {
    socket.emit('room', null);
  }

  socket.on('lobby:chat', (text) => {
    text = cleanText(text);
    if (!text || !chatOk(user.id)) return;
    const msg = { name: user.name, text, ts: Date.now() };
    pushChat(lobbyChat, msg, 60);
    io.emit('lobbyChat:msg', msg);
  });

  socket.on('room:create', ({ mode } = {}) => {
    if (getRoom(socket)) return;
    const isPairs = mode === 'pairs';
    const gen = genTableCodes(isPairs ? 2 : 1);
    if (!gen) return socket.emit('toast', 'ამჟამად ყველა კოდი დაკავებულია, სცადე მოგვიანებით');
    const room = {
      code: genRoomCode(),
      codes: isPairs ? { A: gen[0], B: gen[1] } : { all: gen[0] },
      mode: isPairs ? 'pairs' : 'solo',
      status: 'lobby',
      hostId: user.id,
      seats: [{ userId: user.id, name: user.name }, null, null, null],
      game: null,
      chat: [],
      voice: new Map(),
      timer: null,
    };
    rooms.set(room.code, room);
    userRoom.set(user.id, room.code);
    socket.join('room:' + room.code);
    socket.emit('roomChat', room.chat);
    emitRoom(room);
    emitRooms();
  });

  socket.on('room:join', ({ password } = {}) => {
    if (getRoom(socket)) return;
    if (!joinOk(user.id)) return socket.emit('toast', 'ძალიან ბევრი მცდელობა, სცადე ცოტა ხანში');
    const pw = String(password || '').trim();
    const room = pw && [...rooms.values()].find((r) => Object.values(r.codes).includes(pw));
    if (!room) return socket.emit('toast', 'ამ კოდით მაგიდა ვერ მოიძებნა');
    if (room.status !== 'lobby') {
      const mine = room.seats.find((x) => x && !x.bot && x.userId === user.id);
      if (!mine) return socket.emit('toast', 'თამაში უკვე დაწყებულია');
      mine.left = false;
      mine.auto = false; // დაბრუნდა თავის ადგილზე
      userRoom.set(user.id, room.code);
      socket.join('room:' + room.code);
      socket.emit('roomChat', room.chat);
      checkAbandoned(room);
      emitRoom(room);
      advance(room);
      return;
    }
    // ადგილი ავტომატურად: წყვილებში კოდი განსაზღვრავს გუნდს (A: 1,3 · B: 2,4)
    const team = Object.keys(room.codes).find((k) => room.codes[k] === pw);
    const allowed = room.mode === 'pairs' ? (team === 'A' ? [0, 2] : [1, 3]) : [0, 1, 2, 3];
    const free = allowed.find((i) => !room.seats[i]);
    if (free === undefined) return socket.emit('toast', room.mode === 'pairs' ? 'ეს გუნდი უკვე სავსეა' : 'ოთახი სავსეა');
    room.seats[free] = { userId: user.id, name: user.name };
    userRoom.set(user.id, room.code);
    socket.join('room:' + room.code);
    socket.emit('roomChat', room.chat);
    emitRoom(room);
    emitRooms();
    // ოთხივე ადგილი შეივსო -> თამაში ავტომატურად იწყება
    if (room.seats.every(Boolean)) {
      if (room.autoStart) clearTimeout(room.autoStart);
      room.autoStart = setTimeout(() => {
        room.autoStart = null;
        if (![...rooms.values()].includes(room)) return;
        if (room.status !== 'lobby' || !room.seats.every(Boolean)) return;
        room.game = new Game(room.mode);
        room.status = 'playing';
        emitRoom(room);
        emitRooms();
        advance(room);
      }, Math.max(50, 2000 * SPEED));
    }
  });

  socket.on('room:leave', () => leaveRoom(user.id));

  socket.on('room:addBot', ({ seat } = {}) => {
    const room = getRoom(socket);
    if (!room || room.status !== 'lobby' || room.hostId !== user.id) return;
    let i = Number.isInteger(seat) && seat >= 0 && seat < 4 && !room.seats[seat] ? seat : room.seats.findIndex((s) => !s);
    if (i < 0) return;
    const used = new Set(room.seats.filter(Boolean).map((s) => s.name));
    const name = BOT_NAMES.find((n) => !used.has(n)) || 'ბოტი';
    room.seats[i] = { bot: true, name };
    emitRoom(room);
    emitRooms();
  });

  socket.on('room:removeBot', ({ seat } = {}) => {
    const room = getRoom(socket);
    if (!room || room.status !== 'lobby' || room.hostId !== user.id) return;
    if (room.seats[seat] && room.seats[seat].bot) {
      room.seats[seat] = null;
      emitRoom(room);
      emitRooms();
    }
  });

  socket.on('room:start', () => {
    const room = getRoom(socket);
    if (!room || room.status !== 'lobby' || room.hostId !== user.id) return;
    if (room.seats.some((s) => !s)) return socket.emit('toast', 'ოთხივე ადგილი უნდა იყოს დაკავებული (ბოტიც შეგიძლია დაამატო)');
    room.game = new Game(room.mode);
    room.status = 'playing';
    emitRoom(room);
    emitRooms();
    advance(room);
  });

  socket.on('room:reset', () => {
    const room = getRoom(socket);
    if (!room || room.status !== 'over') return;
    clearTurn(room);
    room.seats = room.seats.map((x) => (x && !x.bot && x.left ? null : x && !x.bot ? { ...x, auto: false } : x));
    room.game = null;
    room.status = 'lobby';
    emitRoom(room);
    emitRooms();
  });

  socket.on('room:chat', (text) => {
    const room = getRoom(socket);
    text = cleanText(text);
    if (!room || !text || !chatOk(user.id)) return;
    const msg = { name: user.name, text, ts: Date.now() };
    pushChat(room.chat, msg, 100);
    io.to('room:' + room.code).emit('roomChat:msg', msg);
  });

  function gameAction(fn) {
    const room = getRoom(socket);
    if (!room || !room.game) return;
    const seat = room.seats.findIndex((s) => s && !s.bot && s.userId === user.id);
    if (seat < 0) return;
    const err = fn(room.game, seat);
    if (err) return socket.emit('toast', err);
    room.seats[seat].auto = false;
    emitRoom(room);
    advance(room);
  }
  socket.on('game:back', () => {
    const room = getRoom(socket);
    if (!room || !room.game) return;
    const st = room.seats.find((x) => x && !x.bot && x.userId === user.id);
    if (!st || !st.auto) return;
    st.auto = false;
    emitRoom(room);
    advance(room);
  });
  socket.on('game:chooseTrump', (choice) => gameAction((g, seat) => g.chooseTrump(seat, choice)));
  socket.on('game:bid', (n) => gameAction((g, seat) => g.bid(seat, n)));
  socket.on('game:play', (d = {}) => gameAction((g, seat) => g.play(seat, String(d.cardId), { mode: d.mode, suit: d.suit })));

  /* ----- ხმოვანი კავშირი (WebRTC სიგნალიზაცია) ----- */
  socket.on('voice:join', () => {
    const room = getRoom(socket);
    if (!room) return;
    const peers = [...room.voice.keys()].filter((id) => id !== user.id);
    room.voice.set(user.id, { muted: false });
    socket.emit('voice:peers', peers);
    emitRoom(room);
  });
  socket.on('voice:leave', () => {
    const room = getRoom(socket);
    if (!room) return;
    removeFromVoice(room, user.id);
    emitRoom(room);
  });
  socket.on('voice:mute', ({ muted } = {}) => {
    const room = getRoom(socket);
    if (!room || !room.voice.has(user.id)) return;
    room.voice.get(user.id).muted = !!muted;
    emitRoom(room);
  });
  socket.on('voice:signal', ({ to, data } = {}) => {
    const room = getRoom(socket);
    if (!room || !room.voice.has(user.id) || !room.voice.has(to)) return;
    const target = userSockets.get(to);
    if (target) target.emit('voice:signal', { from: user.id, data });
  });

  socket.on('disconnect', () => {
    if (userSockets.get(user.id) !== socket) return; // სხვა ტაბმა გადაიბარა
    userSockets.delete(user.id);
    const room = getRoom(socket);
    if (!room) return;
    removeFromVoice(room, user.id);
    emitRoom(room);
    if (room.status === 'playing') {
      // გვერდის განახლებისთვის 8 წამი; მერე მისი სვლები ავტომატურად სრულდება სანამ არ დაბრუნდება
      setTimeout(() => {
        if (userSockets.has(user.id) || !rooms.has(room.code)) return;
        const st = room.seats.find((x) => x && !x.bot && x.userId === user.id);
        if (st) {
          st.auto = true;
          emitRoom(room);
          advance(room);
        }
      }, 8000 * SPEED).unref();
    }
    checkAbandoned(room);
    if (room.status === 'lobby') {
      // გვერდის განახლებისთვის 20 წამი ვაძლევთ, მერე ადგილი თავისუფლდება
      setTimeout(() => {
        if (!userSockets.has(user.id) && userRoom.get(user.id) === room.code) leaveRoom(user.id, { silent: true });
      }, 20000).unref();
    }
  });
});

server.listen(PORT, () => {
  console.log(`ჯოკერი მუშაობს: http://localhost:${PORT}`);
  if (SHOW_CODES) console.log('ტესტ რეჟიმი: დადასტურების კოდები ეკრანზეც ჩანს (გამორთვა: SHOW_CODES=0)');
});

module.exports = { app, server };
