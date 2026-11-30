'use strict';
// სრული ტესტი გაშვებულ სერვერზე: რეგისტრაცია (მეილი+ნომერი კოდებით), ჩატი, ოთახი, ბოტები, სრული თამაში.
const { io } = require('socket.io-client');
const BASE = process.env.BASE || 'http://localhost:3999';

const post = (p, b) => fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
const assert = (c, m) => { if (!c) throw new Error('ვერ გაიარა: ' + m); console.log('  ✓', m); };

async function register(tag) {
  const email = `t${tag}_${Date.now()}@example.com`;
  const phone = '5' + String(Math.floor(10000000 + Math.random() * 89999999));
  const s = await post('/api/register/start', { name: 'ტესტერი' + tag, email, phone, password: 'secret123' });
  assert(!s.done && s.need.email && s.need.phone && s.devCodes, 'რეგისტრაცია ითხოვს ორივე კოდს');
  const bad = await post('/api/register/verify', { pendingId: s.pendingId, emailCode: '000000', phoneCode: '000000' });
  assert(!bad.done && bad.error, 'არასწორი კოდი უარყოფილია');
  const partial = await post('/api/register/verify', { pendingId: s.pendingId, emailCode: s.devCodes.email });
  assert(!partial.done && partial.need.email === false && partial.need.phone === true, 'მეილი დადასტურდა, ნომერი ჯერ არა');
  const ok = await post('/api/register/verify', { pendingId: s.pendingId, phoneCode: s.devCodes.phone });
  assert(ok.done && ok.token, 'რეგისტრაცია დასრულდა');
  return { email, phone, token: ok.token };
}

(async () => {
  console.log('რეგისტრაცია / შესვლა');
  const a = await register(1);
  const dup = await post('/api/register/start', { name: 'სხვა', email: a.email, phone: '599111222', password: 'secret123' });
  assert(dup.status === 409, 'დუბლიკატი მეილი უარყოფილია');
  const l1 = await post('/api/login', { login: a.email, password: 'secret123' });
  const l2 = await post('/api/login', { login: a.phone, password: 'secret123' });
  assert(l1.token && l2.token, 'შესვლა მეილითაც და ნომრითაც');
  const wrong = await post('/api/login', { login: a.email, password: 'wrong' });
  assert(wrong.status === 401, 'არასწორი პაროლი უარყოფილია');

  console.log('ოთახი და თამაში');
  const socket = io(BASE, { auth: { token: a.token } });
  const state = { room: null, toasts: [], chat: [], lobby: [] };
  socket.on('room', (r) => (state.room = r));
  socket.on('toast', (t) => state.toasts.push(t));
  socket.on('roomChat:msg', (m) => state.chat.push(m));
  socket.on('lobbyChat:msg', (m) => state.lobby.push(m));
  const wait = (f, ms = 8000) => new Promise((res, rej) => { const t0 = Date.now(); const i = setInterval(() => { if (f()) { clearInterval(i); res(); } else if (Date.now() - t0 > ms) { clearInterval(i); rej(new Error('timeout')); } }, 20); });

  await wait(() => state.room === null && socket.connected);
  socket.emit('lobby:chat', 'გამარჯობა ლობი');
  await wait(() => state.lobby.length === 1);
  assert(state.lobby[0].text === 'გამარჯობა ლობი', 'ლობის ჩატი მუშაობს');

  socket.emit('room:create', { mode: 'pairs' });
  await wait(() => state.room && state.room.code);
  assert(state.room.mode === 'pairs' && state.room.mySeat === 0, 'ოთახი შეიქმნა');
  assert(/^[1-9]\d\d$/.test(state.room.codes.mine) && /^[1-9]\d\d$/.test(state.room.codes.opp) && state.room.codes.mine !== state.room.codes.opp, 'ავტომატური სამნიშნა კოდები: თქვენი პარა=' + state.room.codes.mine + ' მოწინააღმდეგე=' + state.room.codes.opp);
  socket.emit('room:start');
  await wait(() => state.toasts.length === 1);
  assert(true, 'არასრული ოთახი ვერ იწყებს თამაშს');
  socket.emit('room:chat', 'ოთახის ჩატი');
  await wait(() => state.chat.length === 1);
  assert(state.chat[0].text === 'ოთახის ჩატი', 'ოთახის ჩატი მუშაობს');

  // ხმის სიგნალიზაცია: მეორე მომხმარებელი უერთდება და იღებს peers-ს
  const b = await register(2);
  const sock2 = io(BASE, { auth: { token: b.token } });
  let peers = null, sig = null;
  sock2.on('voice:peers', (p) => (peers = p));
  sock2.on('voice:signal', (s) => (sig = s));
  const st2 = { room: null };
  sock2.on('room', (r) => (st2.room = r));
  await wait(() => sock2.connected);
  sock2.emit('room:join', { password: state.room.codes.opp });
  await wait(() => st2.room && st2.room.mySeat === 1);
  assert(st2.room.codes.mine === state.room.codes.opp && st2.room.codes.opp === null, 'მოწინააღმდეგის კოდით შემოსული B გუნდის ადგილზე (2) ჯდება და მეორე კოდს ვერ ხედავს');
  // პარტნიორი: ჩემი პარის კოდით -> ადგილი 3 (ინდექსი 2); შემდეგი იმავე კოდით -> გუნდი სავსეა
  const c = await register(3); const sock3 = io(BASE, { auth: { token: c.token } }); const st3 = { room: null, toasts: [] };
  sock3.on('room', (r) => (st3.room = r)); sock3.on('toast', (t) => st3.toasts.push(t));
  await wait(() => sock3.connected);
  sock3.emit('room:join', { password: state.room.codes.mine });
  await wait(() => st3.room && st3.room.mySeat === 2);
  assert(true, 'პარის კოდით შემოსული პარტნიორი ავტომატურად ჯდება ადგილზე 3 (პირდაპირ ჩემ წინ)');
  const d = await register(4); const sock4 = io(BASE, { auth: { token: d.token } }); const st4 = { room: null, toasts: [] };
  sock4.on('room', (r) => (st4.room = r)); sock4.on('toast', (t) => st4.toasts.push(t));
  await wait(() => sock4.connected);
  sock4.emit('room:join', { password: state.room.codes.mine });
  await wait(() => st4.toasts.length === 1);
  assert(st4.toasts[0].includes('სავსეა'), 'სავსე გუნდში მესამე მოთამაშე ვერ შედის');
  sock4.emit('room:join', { password: '000' });
  await wait(() => st4.toasts.length === 2);
  assert(st4.toasts[1].includes('ვერ მოიძებნა'), 'არასწორი კოდი უარყოფილია');
  sock3.emit('room:leave'); await wait(() => st3.room === null); sock3.disconnect(); sock4.disconnect();
  socket.emit('voice:join');
  await wait(() => state.room.seats[0].voice);
  sock2.emit('voice:join');
  await wait(() => peers !== null);
  assert(peers.length === 1, 'ხმა: ახალ მოთამაშეს სიაში პირველი მოთამაშე მოუვიდა');
  sock2.emit('voice:signal', { to: state.room.seats[0].userId, data: { test: 1 } });
  let got = null; socket.on('voice:signal', (s) => (got = s));
  sock2.emit('voice:signal', { to: state.room.seats[0].userId, data: { test: 2 } });
  await wait(() => got !== null);
  assert(got.data.test === 2, 'ხმის სიგნალი მიდის მიმღებთან');
  sock2.emit('voice:mute', { muted: true });
  await wait(() => state.room.seats[1].voice && state.room.seats[1].voice.muted === true);
  assert(true, 'დამუთვა (mute) სტატუსი ყველას ჩანს');
  sock2.emit('room:leave');
  await wait(() => st2.room === null);
  sock2.disconnect();

  socket.emit('room:addBot'); socket.emit('room:addBot'); socket.emit('room:addBot');
  await wait(() => state.room.seats.every(Boolean));
  socket.emit('room:start');
  await wait(() => state.room.game);
  assert(state.room.status === 'playing', 'თამაში დაიწყო');

  let acts = 0;
  const act = () => {
    const G = state.room && state.room.game;
    if (!G) return;
    const me = state.room.mySeat;
    if (G.phase === 'chooseTrump' && G.trumpChooser === me) { socket.emit('game:chooseTrump', 'H'); }
    else if (G.phase === 'bidding' && G.bidTurn === me) { socket.emit('game:bid', G.forbiddenBid === 0 ? 1 : 0); }
    else if (G.phase === 'playing' && G.turn === me && G.legal.length) {
      const id = G.legal[0];
      socket.emit('game:play', { cardId: id, mode: 'high', suit: 'S' });
    } else return;
    acts++;
  };
  const iv = setInterval(act, 15);
  await wait(() => state.room.game && state.room.game.phase === 'gameOver', 120000);
  clearInterval(iv);
  assert(state.room.game.history.length === 24, 'სრული თამაში (24 დარიგება) დასრულდა');
  assert(Array.isArray(state.room.game.winners) && state.room.game.winners.length >= 1, 'გამარჯვებულები განისაზღვრა: ' + state.room.game.winners);
  console.log('  ჩემი მოქმედებები:', acts, ' ჯამი:', state.room.game.total, ' გუნდები:', state.room.game.teams);
  socket.emit('room:reset');
  await wait(() => state.room.status === 'lobby');
  assert(true, 'ახალი თამაშისთვის ოთახი გასუფთავდა');
  console.log('\nყველა ტესტი გავიდა ✅');
  process.exit(0);
})().catch((e) => { console.error('\nშეცდომა:', e.message); process.exit(1); });
