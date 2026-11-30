'use strict';
// სვლის ტაიმერი, ავტო-რეჟიმი, დაბრუნება და ცარიელი მაგიდის გაუქმება (სერვერი უნდა იყოს SPEED=0.01-ით)
const { io } = require('socket.io-client');
const BASE = process.env.BASE || 'http://localhost:3999';
const post = (p, b) => fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const assert = (c, m) => { if (!c) throw new Error('ვერ გაიარა: ' + m); console.log('  ✓', m); };
const wait = (f, ms = 8000) => new Promise((res, rej) => { const t0 = Date.now(); const i = setInterval(() => { let ok = false; try { ok = f(); } catch (_) {} if (ok) { clearInterval(i); res(); } else if (Date.now() - t0 > ms) { clearInterval(i); rej(new Error('timeout: ' + f)); } }, 10); });

async function user(name) {
  const email = name + Date.now() + Math.random().toString(36).slice(2, 6) + '@example.com', phone = '5' + String(Math.floor(10000000 + Math.random() * 89999999));
  const s = await post('/api/register/start', { name, email, phone, password: 'secret123' });
  const v = await post('/api/register/verify', { pendingId: s.pendingId, emailCode: s.devCodes.email, phoneCode: s.devCodes.phone });
  const st = { room: null, toasts: [] };
  const sock = io(BASE, { auth: { token: v.token } });
  sock.on('room', (r) => (st.room = r));
  sock.on('toast', (t) => st.toasts.push(t));
  await wait(() => sock.connected);
  return { sock, st, token: v.token };
}

(async () => {
  console.log('1) ტაიმერი და ავტო-რეჟიმი (ერთი ადამიანი + 3 ბოტი)');
  const A = await user('Aaa');
  A.sock.emit('room:create', { mode: 'solo' });
  await wait(() => A.st.room && A.st.room.codes);
  const code = A.st.room.codes.mine;
  for (let i = 0; i < 3; i++) A.sock.emit('room:addBot');
  await wait(() => A.st.room.seats.every(Boolean));
  A.sock.emit('room:start');
  await wait(() => A.st.room.game);
  await wait(() => A.st.room.timer && A.st.room.timer.seat === A.st.room.mySeat);
  assert(true, 'ჩემს სვლაზე ტაიმერი ჩაირთო (seat=' + A.st.room.timer.seat + ')');
  const before = A.st.room.game.dealIdx;
  await wait(() => A.st.room.seats[A.st.room.mySeat].auto === true);
  assert(A.st.room.timer === null || A.st.room.timer.seat !== A.st.room.mySeat, 'ვადის გასვლის შემდეგ ავტო-რეჟიმი ჩაირთო და ტაიმერი ჩაქრა');
  await wait(() => A.st.room.game.dealIdx >= before + 2, 15000);
  assert(true, 'თამაში ავტომატურად გრძელდება (დარიგება ' + A.st.room.game.dealIdx + ')');
  A.sock.emit('game:back');
  await wait(() => A.st.room.seats[A.st.room.mySeat].auto === false);
  assert(true, '„დაბრუნება“ ავტო-რეჟიმს თიშავს');
  await wait(() => A.st.room.timer && A.st.room.timer.seat === A.st.room.mySeat);
  assert(true, 'დაბრუნების შემდეგ ტაიმერი ისევ ჩემს სვლაზე ირთვება');
  A.sock.emit('room:leave');
  await wait(() => A.st.room === null);
  const X = await user('Xxx');
  X.sock.emit('room:join', { password: code });
  await wait(() => X.st.toasts.length === 1);
  assert(X.st.toasts[0].includes('ვერ მოიძებნა'), 'ერთადერთი ადამიანი გავიდა → მაგიდა გაუქმდა');

  console.log('2) გასვლა და დაბრუნება (2 ადამიანი + 2 ბოტი)');
  const P = await user('Ppp'), Q = await user('Qqq');
  P.sock.emit('room:create', { mode: 'solo' });
  await wait(() => P.st.room && P.st.room.codes);
  const code2 = P.st.room.codes.mine;
  Q.sock.emit('room:join', { password: code2 });
  await wait(() => Q.st.room);
  P.sock.emit('room:addBot'); P.sock.emit('room:addBot');
  await wait(() => P.st.room.seats.every(Boolean));
  P.sock.emit('room:start');
  await wait(() => Q.st.room.game);
  const qSeat = Q.st.room.mySeat;
  Q.sock.emit('room:leave');
  await wait(() => Q.st.room === null);
  await wait(() => P.st.room.seats[qSeat].away === true && P.st.room.seats[qSeat].auto === true);
  assert(true, 'გასული მოთამაშის ადგილი რჩება, ავტო-რეჟიმშია (Zz..)');
  Q.sock.emit('room:join', { password: code2 });
  await wait(() => Q.st.room && Q.st.room.mySeat === qSeat);
  assert(Q.st.room.seats[qSeat].auto === false, 'იმავე კოდით დაბრუნდა თავის ადგილზე');
  P.sock.emit('room:leave'); Q.sock.emit('room:leave');
  await wait(() => P.st.room === null && Q.st.room === null);
  const Y = await user('Yyy');
  Y.sock.emit('room:join', { password: code2 });
  await wait(() => Y.st.toasts.length === 1);
  assert(Y.st.toasts[0].includes('ვერ მოიძებნა'), 'ორივე ადამიანი გავიდა → მაგიდა გაუქმდა');
  console.log('\nტაიმერის ტესტები გავიდა ✅');
  process.exit(0);
})().catch((e) => { console.error('\nშეცდომა:', e.message); process.exit(1); });
