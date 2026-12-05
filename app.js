'use strict';

/* ===================== დამხმარე ფუნქციები ===================== */
const $ = (s, el = document) => el.querySelector(s);
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
const RANK_LBL = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const rankLabel = (r) => RANK_LBL[r] || String(r);
const isRed = (s) => s === 'H' || s === 'D';

function toast(text) {
  const box = $('#toast');
  const d = h('div', null, text);
  box.append(d);
  setTimeout(() => d.remove(), 3500);
}

async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok && !data.error) data.error = 'შეცდომა (' + r.status + ')';
  return data;
}

/* ===================== მდგომარეობა ===================== */
const S = {
  token: localStorage.getItem('jk_token'),
  me: null,
  socket: null,
  screen: null,
  rooms: [],
  lobbyChat: [],
  roomChat: [],
  room: null,
  auth: { tab: 'login', step: 'form', pendingId: null, need: {}, dev: null, error: '', info: '' },
  modal: null,
  joinAfterLogin: new URLSearchParams(location.search).get('p'),
};
const app = $('#app');

/* ===================== ეკრანები ===================== */
function setScreen(name) {
  if (S.screen === name) return;
  S.screen = name;
  app.innerHTML = '';
  if (name === 'auth') app.append(h('div', { class: 'auth' }, h('div', { class: 'panel', id: 'authbox' })));
  if (name === 'lobby') mountLobby();
  if (name === 'room') mountRoom();
}

function syncBody() {
  document.body.classList.toggle('inroom', S.screen === 'room');
  document.body.classList.toggle('ingame', !!(S.me && S.room && S.room.game && S.room.game.phase !== 'gameOver'));
}

function refresh() {
  refreshInner();
  syncBody();
}

function refreshInner() {
  if (!S.me) {
    setScreen('auth');
    renderAuth();
    return;
  }
  if (S.room) {
    setScreen('room');
    renderRoom();
  } else {
    setScreen('lobby');
    renderLobby();
  }
  renderModal();
}

/* ===================== ავტორიზაცია ===================== */
function renderAuth() {
  const A = S.auth;
  const box = $('#authbox');
  if (!box) return;
  box.innerHTML = '';
  box.append(h('div', { class: 'logo' }, '🃏 ჯოკერი ონლაინ', h('small', null, 'ითამაშე მეგობრებთან — წყვილებში ან ყველა თავისთვის')));

  box.append(
    h('label', null, 'შეიყვანე შენი სახელი'),
    h('input', { id: 'f_name', maxlength: 20, autocomplete: 'nickname', placeholder: 'მაგ. გიო', value: localStorage.getItem('jk_name') || '', onkeydown: (e) => e.key === 'Enter' && submitName() }),
    h('div', { class: 'err' }, A.error),
    h('div', { class: 'btnrow' }, h('button', { class: 'primary', onclick: submitName }, 'თამაშის დაწყება'))
  );
  setTimeout(() => { const f = $('#f_name'); if (f) f.focus(); }, 0);
}

async function submitName() {
  const name = $('#f_name').value.trim();
  const d = await api('/api/guest', { name });
  if (d.error) {
    S.auth.error = d.error;
    renderAuth();
    return;
  }
  try { localStorage.setItem('jk_name', name); } catch (e) {}
  gotAuth(d);
}

function gotAuth(data) {
  S.token = data.token;
  localStorage.setItem('jk_token', data.token);
  connectSocket();
}

async function submitLogin() {
  const login = $('#f_login').value.trim();
  const password = $('#f_pass').value;
  const d = await api('/api/login', { login, password });
  if (d.error) {
    S.auth.error = d.error;
    return renderAuth();
  }
  gotAuth(d);
}

async function submitRegister() {
  const body = { name: $('#f_name').value, email: $('#f_email').value, phone: $('#f_phone').value, password: $('#f_pass').value };
  const d = await api('/api/register/start', body);
  if (d.error) {
    S.auth.error = d.error;
    return renderAuth();
  }
  if (d.done) return gotAuth(d);
  Object.assign(S.auth, { step: 'verify', pendingId: d.pendingId, need: d.need, dev: d.devCodes || null, error: '' });
  renderAuth();
}

async function submitVerify() {
  const A = S.auth;
  const d = await api('/api/register/verify', {
    pendingId: A.pendingId,
    emailCode: A.need.email ? $('#f_ecode').value : '',
    phoneCode: A.need.phone ? $('#f_pcode').value : '',
  });
  if (d.done) return gotAuth(d);
  if (d.need) A.need = d.need;
  A.error = d.error || 'შეიყვანე კოდ(ებ)ი';
  renderAuth();
}

async function resendCodes() {
  const d = await api('/api/register/resend', { pendingId: S.auth.pendingId });
  if (d.error) S.auth.error = d.error;
  else {
    S.auth.dev = d.devCodes || null;
    S.auth.error = '';
    toast('კოდი თავიდან გაიგზავნა');
  }
  renderAuth();
}

function logout() {
  api('/api/logout', { token: S.token });
  localStorage.removeItem('jk_token');
  S.token = null;
  S.me = null;
  S.room = null;
  leaveVoiceLocal();
  if (S.socket) S.socket.disconnect();
  S.socket = null;
  S.screen = null;
  refresh();
}

/* ===================== ჩატის დამხმარე ===================== */
function fmtTime(ts) {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function renderChatInto(listEl, msgs) {
  if (!listEl) return;
  const stick = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 40;
  listEl.innerHTML = '';
  for (const m of msgs) listEl.append(h('div', { class: 'm' }, h('span', { class: 't' }, fmtTime(m.ts)), h('b', null, m.name + ': '), m.text));
  if (stick) listEl.scrollTop = listEl.scrollHeight;
}
function chatBox(listId, formId, onSend) {
  return h('div', { class: 'chatbox' },
    h('div', { class: 'chatlist', id: listId }),
    h('form', { class: 'chatform', id: formId, onsubmit: (e) => { e.preventDefault(); const i = e.target.elements.t; const v = i.value.trim(); if (v) onSend(v); i.value = ''; } },
      h('input', { name: 't', maxlength: 300, placeholder: 'დაწერე შეტყობინება...', autocomplete: 'off' }),
      h('button', { class: 'primary' }, '➤')));
}

/* ===================== ლობი (მხოლოდ პაროლიანი მაგიდები) ===================== */
function peopleIcons() {
  const w = document.createElement('div');
  w.className = 'ppl';
  const svg = '<svg viewBox="0 0 24 28" width="30" height="34"><circle cx="12" cy="8" r="5.5" fill="currentColor"/><path d="M2 27c0-6 4.5-10 10-10s10 4 10 10z" fill="currentColor"/></svg>';
  w.innerHTML = svg.repeat(4);
  return w;
}

function gameCard(kind, title, sub, btnText, onSubmit, withInput) {
  const inputId = 'pw_' + kind;
  const go = () => onSubmit(withInput ? $('#' + inputId).value : null);
  return h('div', { class: 'gcard ' + kind },
    h('h2', null, title),
    h('div', { class: 'sub' }, sub),
    peopleIcons(),
    withInput ? h('input', { id: inputId, class: 'pwinput', type: 'text', inputmode: 'numeric', maxlength: 3, placeholder: 'კოდი (3 ციფრი)', autocomplete: 'off', onkeydown: (e) => e.key === 'Enter' && go() }) : null,
    h('button', { class: 'gbtn', onclick: go }, btnText));
}

function mountLobby() {
  app.append(
    h('div', { class: 'lobby2' },
      h('header', { class: 'hdr' },
        h('div', { class: 'brand' }, h('span', { class: 'star' }, '♠'), 'ჯოკერი', h('span', { class: 'brand2' }, 'ონლაინ')),
        h('div', { class: 'hdr-r' },
          h('span', { id: 'whoami', class: 'muted' }),
          h('div', { class: 'avatar', id: 'avatar' }),
          h('button', { class: 'roundbtn', title: 'გასვლა', onclick: logout }, '⏻'))),
      h('div', { class: 'pilltab' }, h('div', { class: 'pill' }, '🔑 პაროლიანი'), h('div', { class: 'underline' })),
      h('div', { class: 'cards' },
        gameCard('blue', 'შესვლა მაგიდასთან', 'შეიყვანე მეგობრისგან მიღებული კოდი', 'შესვლა', (pw) => S.socket.emit('room:join', { password: pw }), true),
        gameCard('green', 'წყვილები 2×2', 'ახალი მაგიდა · გუნდი გუნდის წინააღმდეგ', 'მაგიდის შექმნა', () => S.socket.emit('room:create', { mode: 'pairs' })),
        gameCard('red', 'ყველა თავისთვის', 'ახალი მაგიდა · ინდივიდუალური', 'მაგიდის შექმნა', () => S.socket.emit('room:create', { mode: 'solo' }))),
      h('div', { class: 'hint' }, 'მაგიდის შექმნისას კოდს თამაში თავად გაგიკეთებს. გაუგზავნე მეგობრებს და ისინი ამ კოდით შემოვლენ.')));
}

function renderLobby() {
  const w = $('#whoami');
  if (w) w.textContent = S.me ? S.me.name : '';
  const av = $('#avatar');
  if (av && S.me) av.textContent = S.me.name.trim().charAt(0).toUpperCase();
}

/* ===================== ოთახი / მაგიდა ===================== */
function mountRoom() {
  app.append(
    h('div', { class: 'roomwrap' },
      h('div', { class: 'main' },
        h('div', { id: 'tablewrap' },
          h('div', { class: 'waitpanel', id: 'waitpanel' }),
          h('div', { class: 'gtable' },
            h('div', { id: 'tabledyn' }),
            h('div', { class: 'scorepanel', id: 'scorepanel' }),
            h('button', { class: 'fsbtn exitbtn', title: 'მაგიდიდან გასვლა', onclick: leaveTable }, '✕'),
            h('button', { class: 'fsbtn', title: 'სრული ეკრანი', onclick: toggleFS }, '⛶')))),
      h('aside', { class: 'side', id: 'sidepanel' },
        h('div', { class: 'chathead' }, h('span', null, 'ჩათი'), h('button', { class: 'chatclose', title: 'დახურვა', onclick: toggleChat }, '✕')),
        chatBox('roomchat', 'roomform', (t) => S.socket.emit('room:chat', t))),
      h('button', { class: 'chatfab', id: 'chatfab', title: 'ჩათი', onclick: toggleChat }, h('span', { id: 'chatico' }, '💬'), h('span', { class: 'chatbadge', id: 'chatbadge' })))
  );
}

/* ჩათი მობილურზე: გამოჩნდება ღილაკით (ქვემოთ მარჯვნივ) */
function applyChat() {
  const sp = $('#sidepanel');
  if (sp) sp.classList.toggle('open', !!S.chatOpen);
  const ico = $('#chatico');
  if (ico) ico.textContent = S.chatOpen ? '✕' : '💬';
  const b = $('#chatbadge');
  if (b) {
    b.textContent = S.unread > 9 ? '9+' : S.unread;
    b.style.display = S.unread > 0 && !S.chatOpen ? 'grid' : 'none';
  }
}

function toggleChat() {
  S.chatOpen = !S.chatOpen;
  if (S.chatOpen) S.unread = 0;
  applyChat();
  const l = $('#roomchat');
  if (S.chatOpen && l) l.scrollTop = l.scrollHeight;
}

function doLeave() {
  S.modal = null;
  renderModal();
  leaveVoiceLocal();
  S.socket.emit('room:leave');
}

function leaveTable() {
  const R = S.room;
  if (!R || R.status !== 'playing') return doLeave();
  S.modal = 'confirmLeave'; // confirm() სრულ ეკრანზე იბლოკება, ამიტომ საკუთარი ფანჯარა
  renderModal();
}

function toggleFS() {
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  } else if (req) {
    const r = req.call(el);
    // სრულ ეკრანზე ტელეფონი ავტომატურად ჰორიზონტალურად ტრიალდება (Android)
    const lock = () => { try { screen.orientation.lock('landscape').catch(() => {}); } catch (e) {} };
    if (r && r.then) r.then(lock).catch(() => {}); else lock();
  } else {
    toast('iPhone-ზე: Safari → გაზიარება → „საწყის ეკრანზე დამატება“, მერე სრულ ეკრანზე გაიხსნება');
  }
}
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) { try { screen.orientation.unlock(); } catch (e) {} }
});

function renderRoom() {
  applyChat();
  renderTable();
  renderChatInto($('#roomchat'), S.roomChat);
}

function cardSrc(c) {
  return 'cards/' + (c.joker ? (c.id === 'J2' ? 'J2' : 'J1') : c.suit + c.rank) + '.png?v=2';
}

function cardEl(c, cls = '') {
  return h('div', { class: 'card img ' + cls }, h('img', { src: cardSrc(c), alt: '', draggable: 'false' }));
}

function avatarBg(name) {
  let x = 0;
  for (const ch of name) x = (x * 31 + ch.charCodeAt(0)) % 360;
  return 'linear-gradient(135deg, hsl(' + x + ',65%,46%), hsl(' + ((x + 55) % 360) + ',70%,30%))';
}

function micClick() {
  if (!S.voice.on) joinVoice();
  else toggleMute();
}


/* სვლის ტაიმერი: ავატარის გარშემო თხელი რგოლი — პირველი 30 წმ მწვანედ, მეორე 30 წმ წითლად ივსება */
function ringEl(elapsedMs) {
  const half = 30000;
  const r = 62;
  const C = 2 * Math.PI * r;
  const e = Math.max(0, elapsedMs);
  const gDelay = -Math.min(e, half) / 1000;
  const rDelay = (half - e) / 1000;
  const wrap = document.createElement('div');
  wrap.className = 'ringwrap';
  wrap.innerHTML =
    '<svg class="ring" viewBox="0 0 128 128" style="--c:' + C + '">' +
    '<circle class="rg" cx="64" cy="64" r="' + r + '" style="stroke-dasharray:' + C + ';animation-delay:' + gDelay + 's"/>' +
    '<circle class="rr" cx="64" cy="64" r="' + r + '" style="stroke-dasharray:' + C + ';animation-delay:' + rDelay + 's"/>' +
    '</svg>';
  return wrap.firstChild;
}

function seatEl(R, seatIdx, pos) {
  const s = R.seats[seatIdx];
  const G = R.game;
  const isHost = R.hostId === S.me.id;
  const inGame = G && G.phase !== 'gameOver';
  const wrap = h('div', { class: 'sw ' + pos });
  if (G && G.trick) {
    const jp = G.trick.plays.find((x) => x.seat === seatIdx && x.card.joker);
    if (jp) {
      const txt = jp.jokerSuit ? (jp.jokerMode === 'low' ? 'დაბალი ' : 'მაღალი ') + SUIT_SYM[jp.jokerSuit] : (jp.jokerMode === 'low' ? 'გატანება' : 'მოჯოკვრა');
      wrap.append(h('div', { class: 'jbadge' + (jp.jokerSuit && isRed(jp.jokerSuit) ? ' red' : '') }, txt));
    }
  }
  const turn = inGame && ((G.phase === 'playing' && G.turn === seatIdx) || (G.phase === 'bidding' && G.bidTurn === seatIdx) || (G.phase === 'chooseTrump' && G.trumpChooser === seatIdx));

  if (!s) {
    wrap.append(h('div', { class: 'av empty' }, '+'));
    if (R.status === 'lobby') {
      const acts = h('div', { class: 'acts' });
      wrap.append(acts);
    }
    return wrap;
  }

  const av = h('div', { class: 'av' + (turn ? ' turn' : ''), style: 'background:' + avatarBg(s.name) },
    h('span', { class: 'avname' }, s.name + (s.connected ? '' : ' ⏳')));
  wrap.append(av);
  if (G && inGame && G.dealer === seatIdx) wrap.append(h('span', { class: 'dbadge', title: 'დილერი' }, 'D'));
  if (G && inGame && s.away) {
    av.classList.add('away');
    wrap.append(h('span', { class: 'zz', title: 'ამ მოთამაშის მაგივრად თამაშს ავტომატი აგრძელებს' }, 'Zz..'));
  }
  if (G && inGame && R.timer && R.timer.seat === seatIdx) {
    const elapsed = R.timer.elapsed + (Date.now() - S.timerRecv);
    wrap.append(ringEl(elapsed));
  }

  if (S.modal && S.modal.type === 'joker' && seatIdx === R.mySeat) wrap.append(jokerPick(S.modal));

  // ხმა: მიკროფონი ფოტოსთან
  if (s.userId) {
    const V = S.voice;
    const isMe = s.userId === S.me.id;
    let ico = null, cls = '', title = '', fn = null;
    if (isMe) {
      if (!V.on) { ico = '🎤'; cls = 'off'; title = 'ხმის ჩართვა'; }
      else if (V.muted) { ico = '🔇'; cls = 'muted'; title = 'მიკროფონის ჩართვა'; }
      else { ico = '🎤'; cls = 'on'; title = 'მიკროფონის გამორთვა (დამუთვა)'; }
      fn = micClick;
    } else if (s.voice) {
      const lm = V.localMuted.has(s.userId);
      if (s.voice.muted || lm) { ico = '🔇'; cls = 'muted'; } else { ico = '🔊'; cls = 'on'; }
      title = lm ? 'ამ მოთამაშის ხმის ჩართვა შენთან' : 'ამ მოთამაშის ხმის გაჩუმება შენთან';
      fn = () => toggleLocalMute(s.userId);
    }
    if (ico) wrap.append(h('button', { class: 'mic ' + cls, title, onclick: fn }, ico));
  }

  if (G && inGame) {
    const b = G.bids ? G.bids[seatIdx] : null;
    const t = G.tricksWon ? G.tricksWon[seatIdx] : 0;
    const tc = b == null ? '' : t < b ? 'y' : t === b ? 'g' : 'r';
    wrap.append(h('div', { class: 'bidpill' + (turn ? ' turn' : '') }, h('b', { class: 'g' }, b == null ? '-' : bl(b)), h('i'), h('b', { class: tc }, t)));
  }
  if (R.status === 'lobby' && isHost && s.bot) wrap.append(h('div', { class: 'acts' }, h('button', { class: 'small', onclick: () => S.socket.emit('room:removeBot', { seat: seatIdx }) }, '✕ ამოღება')));
  return wrap;
}

const bl = (n) => (n === 0 ? '-' : n);

/* კოზირის ბარათი: <9 ბარათიან დარიგებაში — დაჯდომილი ბარათი; 9 ბარათიანში — არჩეული ბანის ტუზი; უკოზიროზე — ჯოკერი */
function trumpCardOf(G) {
  if (G.phase === 'chooseTrump') return null;
  if (G.cards < 9) return G.trumpCard || { id: 'J', joker: true };
  return G.trump ? { id: G.trump + '14', suit: G.trump, rank: 14 } : { id: 'J', joker: true };
}

function trumpLabel(G) {
  if (G.phase === 'chooseTrump') return h('span', { class: 'muted' }, 'ირჩევენ...');
  if (!G.trump) return h('span', null, 'უკოზირო');
  return h('span', { class: 'big', style: 'color:' + (isRed(G.trump) ? '#ff6b6b' : '#fff') }, SUIT_SYM[G.trump]);
}

/* ბოლო გასული ხელი: მარჯვნივ ქვემოთ ამობრუნებული კარტი, შეხებისას 2 წამით ჩანს */
function lastTrickEl(R, T) {
  const open = Date.now() < (S.lastUntil || 0);
  const wrap = h('div', { class: 'lastwrap' });
  if (open) {
    wrap.append(h('div', { class: 'lastpanel' },
      h('div', { class: 'lastttl' }, 'წინა ხელი'),
      h('div', { class: 'lastrow' }, T.plays.map((p) => h('div', { class: 'lastcell' + (p.seat === T.winner ? ' win' : '') },
        cardEl(p.card), h('div', { class: 'lastname' }, (R.seats[p.seat] || {}).name || ''))))));
  }
  wrap.append(h('button', { class: 'lastbtn', title: 'წინა ხელი', onclick: () => {
    S.lastUntil = Date.now() + 2000;
    renderTable();
    clearTimeout(S.lastTimer);
    S.lastTimer = setTimeout(renderTable, 2050);
  } }, h('img', { src: 'cards/back.png?v=2', alt: '', draggable: 'false' })));
  return wrap;
}

function renderTable() {
  const R = S.room;
  const G = R.game;
  const dyn = $('#tabledyn');
  if (!dyn) return;
  const wp = $('#waitpanel');
  const gt = $('.gtable');
  if (wp && gt) {
    wp.style.display = G ? 'none' : '';
    gt.style.display = G ? '' : 'none';
  }
  if (!G) return renderWait(R, wp);
  const my = R.mySeat >= 0 ? R.mySeat : 0;
  const frag = document.createDocumentFragment();
  ['me', 'left', 'top', 'right'].forEach((pos, rel) => frag.append(seatEl(R, (my + rel) % 4, pos)));

  const area = h('div', { class: 'trickarea' }, h('div', { class: 'wm' }, '★', h('span', null, 'ჯოკერი')));
  if (!G) {
    const full = R.seats.every(Boolean);
    const isHost = R.hostId === S.me.id;
    area.append(
      h('div', { class: 'centerinfo wait' },
        h('h2', { style: 'margin:0 0 6px' }, 'ელოდებით მოთამაშეებს'),
        h('div', null, R.mode === 'pairs' ? 'წყვილებში პარტნიორები ერთმანეთის პირდაპირ სხედან' : 'ყველა თავისთვის თამაშობს'),
        h('div', { class: 'muted', style: 'margin:6px 0 12px' }, 'მეგობრებს უთხარი კოდი: ' + R.codes.mine),
        isHost ? h('button', { class: 'gbtn', style: 'width:auto;padding:10px 26px', disabled: !full, onclick: () => S.socket.emit('room:start') }, full ? '▶ თამაშის დაწყება' : 'საჭიროა 4 მოთამაშე') : h('div', { class: 'muted' }, 'ელოდებით მაგიდის მფლობელს...'))
    );
  } else {
    if (G.lastTrick) frag.append(lastTrickEl(R, G.lastTrick));
    const tcard = trumpCardOf(G);
    frag.append(h('div', { class: 'trumpcard' }, tcard ? cardEl(tcard) : h('div', { class: 'card img back' }, h('img', { src: 'cards/back.png?v=2', alt: '', draggable: 'false' })), h('div', { class: 'tclabel' }, !tcard ? 'კოზირი ირჩევა...' : tcard.joker ? 'უკოზირო' : 'კოზირი'),
      (() => {
        if (G.phase === 'bidding' || G.phase === 'chooseTrump' || G.bids.some((b) => b == null)) return null;
        const diff = G.bids.reduce((a, b) => a + b, 0) - G.cards;
        if (diff === 0) return null;
        return h('div', { class: 'tcdiff ' + (diff < 0 ? 'cut' : 'stuff') }, diff < 0 ? 'წაგლეჯვა: ' + -diff : 'შეტენვა: ' + diff);
      })()));
    for (const p of G.trick.plays) {
      const rel = (p.seat - my + 4) % 4;
      let lbl = null;
      if (p.card.joker) lbl = p.jokerSuit ? (p.jokerMode === 'low' ? 'დაბალი ' : 'მაღალი ') + SUIT_SYM[p.jokerSuit] : (p.jokerMode === 'low' ? 'გატანება' : 'მოჯოკვრა');
      area.append(h('div', { class: 'pc p' + rel + (G.phase === 'trickEnd' && G.winner === p.seat ? ' win' : '') }, cardEl(p.card)));
    }
  }
  frag.append(area);

  if (G) {
    const ab = actionsBar(R, G);
    if (ab.childNodes.length) frag.append(h('div', { class: 'actwrap' }, ab));
  }
  if (G && G.hand && G.hand.length) {
    const fan = h('div', { class: 'fan' });
    const n = G.hand.length;
    const mid = (n - 1) / 2;
    const step = n > 1 ? Math.min(7, 56 / (n - 1)) : 0;
    const legal = new Set(G.legal);
    const myTurn = G.phase === 'playing' && G.turn === R.mySeat;
    G.hand.forEach((c, i) => {
      const ok = myTurn && legal.has(c.id);
      const el = cardEl(c, (ok ? 'playable' : '') + (myTurn && !ok ? ' dim' : ''));
      el.style.setProperty('--a', (i - mid) * step + 'deg');
      el.style.zIndex = i + 1;
      if (ok) el.addEventListener('click', () => playCard(c, G));
      fan.append(el);
    });
    frag.append(fan);
  }
  dyn.replaceChildren(frag);
  renderScore();
}


/* ---------- ლოდინის ეკრანი: სანამ ოთხივე მოთამაშე არ შემოვა ---------- */
function copyText(text, okMsg) {
  (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => toast(okMsg), () => prompt('დააკოპირე:', text));
}

function renderWait(R, el) {
  if (!el) return;
  const isHost = R.hostId === S.me.id;
  const count = R.seats.filter(Boolean).length;
  const full = count === 4;
  const linkOf = (code) => location.origin + '/?p=' + code;
  const copyRow = (label, code) =>
    h('div', { class: 'crow' }, h('div', { class: 'clabel' }, label), h('div', { class: 'cval' }, code),
      h('button', { class: 'cbtn', title: 'კოდის კოპირება', onclick: () => copyText(code, 'კოდი დაკოპირდა') }, '⧉'),
      h('button', { class: 'cbtn', title: 'ბმულის კოპირება', onclick: () => copyText(linkOf(code), 'ბმული დაკოპირდა') }, '🔗'));
  const rows = [];
  if (R.mode === 'pairs') {
    rows.push(copyRow('თქვენი პარა', R.codes.mine));
    if (R.codes.opp) rows.push(copyRow('მოწინააღმდეგე', R.codes.opp));
  } else rows.push(copyRow('კოდი', R.codes.mine));
  const order = [0, 1, 2, 3];
  const seats = h('div', { class: 'wseats' });
  for (const i of order) seats.append(h('div', { class: 'wseat' }, seatEl(R, i, 'wait')));
  el.replaceChildren(
    h('div', { class: 'wbox' },
      h('div', { class: 'wtop' }, h('b', null, 'ტიპი: ' + (R.mode === 'pairs' ? 'წყვილები 2×2' : 'ყველა თავისთვის')), h('b', null, 'მოთამაშეები: ' + count + '/4')),
      rows,
      h('div', { class: 'wsub' }, 'მოთამაშეები'),
      seats,
      R.mode === 'pairs'
        ? h('div', { class: 'whint' }, isHost ? '„თქვენი პარა“ კოდით შემოსული თქვენი პარტნიორი იქნება (მე-3 ადგილი), „მოწინააღმდეგე“ კოდით — მე-2 და მე-4 ადგილზე.' : 'ადგილები ავტომატურად განაწილდა: პარტნიორი შენ პირდაპირ ზის (1-ლი და მე-3, მე-2 და მე-4).')
        : null,
      h('div', { class: 'wfoot' },
        h('button', { class: 'wleave', onclick: () => { leaveVoiceLocal(); S.socket.emit('room:leave'); } }, '‹ გაუქმება'),
        full
          ? (isHost ? h('button', { class: 'gbtn wstart', onclick: () => S.socket.emit('room:start') }, '▶ თამაშის დაწყება') : h('div', { class: 'muted' }, 'თამაში იწყება...'))
          : h('div', { class: 'muted' }, 'ელოდები მოთამაშეებს (' + count + '/4)...'))));
}

/* ---------- ქულების ცხრილი: ჩვეულებრივ მიმდინარე პულკა, ჰოვერზე — ოთხივე ---------- */
const PULKA_DEALS = { 1: [1, 2, 3, 4, 5, 6, 7, 8], 2: [9, 9, 9, 9], 3: [8, 7, 6, 5, 4, 3, 2, 1], 4: [9, 9, 9, 9] };
const PULKA_START = { 1: 0, 2: 8, 3: 12, 4: 20 };

function renderScore() {
  const el = $('#scorepanel');
  if (!el) return;
  const R = S.room;
  const G = R && R.game;
  if (!G) {
    el.style.display = 'none';
    el.replaceChildren();
    return;
  }
  el.style.display = '';
  const kids = [h('div', { class: 'sp2row sp2head' }, h('span', { class: 'sp2n' }), [0, 1, 2, 3].map((i) => h('span', { class: 'sp2name' }, seatName(R, i))))];
  for (let p = 1; p <= 4; p++) {
    const deals = PULKA_DEALS[p];
    const sec = h('div', { class: 'sp2pulka' + (p === G.pulka ? ' current' : '') });
    let sums = [0, 0, 0, 0];
    const pb = G.pulkaBonus && G.pulkaBonus[p];
    deals.forEach((cnt, j) => {
      const idx = PULKA_START[p] + j;
      const done = G.history.find((x) => x.dealIdx === idx);
      const live = !done && idx === G.dealIdx && G.phase !== 'gameOver';
      const row = h('div', { class: 'sp2row' + (idx === G.dealIdx ? ' cur' : '') }, h('span', { class: 'sp2n' }, cnt));
      const isLast = j === deals.length - 1;
      for (let i = 0; i < 4; i++) {
        let bid = '', score = '', cls = '';
        if (done) {
          bid = bl(done.bids[i]);
          score = done.scores[i];
          cls = done.bids[i] === done.tricks[i] ? 'ok' : 'bad';
          sums[i] += done.scores[i];
        } else if (live) {
          bid = G.bids && G.bids[i] != null ? bl(G.bids[i]) : '';
        }
        let cut = false;
        if (done && pb && pb.kind[i] === 'add' && isLast) score = done.scores[i] + pb.bonus[i];
        if (done && pb && pb.kind[i] === 'cut' && pb.bonus[i] < 0) {
          const rowsP = G.history.filter((x) => x.pulka === p);
          const mx = Math.max(...rowsP.map((x) => x.scores[i]));
          cut = rowsP.find((x) => x.scores[i] === mx) === done;
        }
        row.append(h('span', { class: 'sp2cell' }, h('b', { class: 'sp2bid' }, bid), h('b', { class: 'sp2sc ' + cls + (cut ? ' cut' : '') }, score)));
      }
      sec.append(row);
    });
    const started = deals.some((_, j) => PULKA_START[p] + j <= G.dealIdx);
    if (started) {
      const tot = h('div', { class: 'sp2row sp2tot' }, h('span', { class: 'sp2n' }));
      for (let i = 0; i < 4; i++) tot.append(h('span', { class: 'sp2cell' }, h('b', { class: 'sp2t ' + (sums[i] + (pb ? pb.bonus[i] : 0) >= 100 ? 'ok' : 'bad'), title: pb && pb.kind[i] ? (pb.kind[i] === 'add' ? 'პრემია +' : 'ჩამოერთვა ') + Math.abs(pb.bonus[i]) : '' }, ((sums[i] + (pb ? pb.bonus[i] : 0)) / 100).toFixed(1))));
      sec.append(tot);
    }
    kids.push(sec);
  }
  el.replaceChildren(...kids);
}

function actionsBar(R, G) {
  const bar = h('div', { class: 'actions' });
  if (!G) return h('div');
  const mine = R.mySeat;
  if (mine >= 0 && R.seats[mine] && R.seats[mine].auto && ['chooseTrump', 'bidding', 'playing', 'trickEnd', 'dealEnd'].includes(G.phase)) {
    bar.append(h('span', { class: 'msg' }, 'ავტო-რეჟიმია: შენს მაგივრად ავტომატი თამაშობს'), h('button', { class: 'gbtn', style: 'width:auto;margin:0;padding:8px 20px', onclick: () => S.socket.emit('game:back') }, 'დაბრუნება'));
    return bar;
  }
  if (G.phase === 'chooseTrump') {
    if (G.trumpChooser === mine) {
      const grid = h('div', { class: 'bpgrid suits' });
      for (const su of ['S', 'H', 'D', 'C']) grid.append(h('button', { style: 'color:' + (isRed(su) ? '#d32f2f' : '#111'), onclick: () => S.socket.emit('game:chooseTrump', su) }, SUIT_SYM[su]));
      grid.append(h('button', { class: 'bpwide', onclick: () => S.socket.emit('game:chooseTrump', 'none') }, 'უკოზირო'));
      return h('div', { class: 'bidpanel' }, h('div', { class: 'bptitle' }, 'აირჩიე კოზირი'), grid);
    }
    /* სტატუსის ტექსტი მოხსნილია: ჩანს ბეჭედი ავატარზე */
  } else if (G.phase === 'bidding') {
    if (G.bidTurn === mine) {
      const need = Math.max(0, G.cards - G.bids.reduce((a, b) => a + (b || 0), 0));
      const grid = h('div', { class: 'bpgrid' });
      for (let n = 0; n <= G.cards; n++) grid.append(h('button', { disabled: G.forbiddenBid === n, title: G.forbiddenBid === n ? 'დილერს ეს რიცხვი ეკრძალება' : '', onclick: () => S.socket.emit('game:bid', n) }, n === 0 ? '-' : n));
      return h('div', { class: 'bidpanel' }, h('div', { class: 'bptitle' }, 'შევსებისთვის საჭიროა ' + need), grid);
    }
    /* სტატუსის ტექსტი მოხსნილია: ჩანს ბეჭედი ავატარზე */
  } else if (G.phase === 'playing') {
    // სვლის ინდიკატორი ავატარზეა (ოქროსფერი ციმციმი და ტაიმერი)
  } else if (G.phase === 'trickEnd') {
    /* სტატუსის ტექსტი მოხსნილია: ჩანს ბეჭედი ავატარზე */
  } else if (G.phase === 'dealEnd') {
    /* სტატუსის ტექსტი მოხსნილია: ჩანს ბეჭედი ავატარზე */
  } else if (G.phase === 'gameOver') {
    /* სტატუსის ტექსტი მოხსნილია: ჩანს ბეჭედი ავატარზე */
  }
  return bar;
}

/* ჯოკერის არჩევა ავატარის გვერდით, სანამ კარტი არ წასულა */
function jokerPick(J) {
  const close = () => { S.modal = null; renderModal(); renderTable(); };
  const send = (mode, suit) => { S.modal = null; renderModal(); S.socket.emit('game:play', { cardId: J.cardId, mode, suit }); };
  const x = h('button', { class: 'jx', title: 'გაუქმება', onclick: close }, '✕');
  if (!J.leading) {
    return h('div', { class: 'jpick' }, h('button', { class: 'primary', onclick: () => send('high') }, 'მოჯოკვრა'), h('button', { onclick: () => send('low') }, 'გატანება'), x);
  }
  const row = (mode, label) => h('div', { class: 'jrow' }, h('span', { class: 'jl2' }, label),
    ['S', 'H', 'D', 'C'].map((su) => h('button', { class: 'jsuit', style: 'color:' + (isRed(su) ? '#ff6b6b' : '#fff'), onclick: () => send(mode, su) }, SUIT_SYM[su])));
  return h('div', { class: 'jpick lead' }, row('high', 'მაღალი'), row('low', 'დაბალი'), x);
}

function playCard(c, G) {
  if (!c.joker) return S.socket.emit('game:play', { cardId: c.id });
  const leading = G.trick.plays.length === 0;
  let suit = G.trump || null;
  if (!suit) {
    const cnt = {};
    (G.hand || []).forEach((x) => { if (!x.joker) cnt[x.suit] = (cnt[x.suit] || 0) + 1; });
    suit = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0] || 'H';
  }
  S.modal = { type: 'joker', cardId: c.id, leading };
  renderModal();
  renderTable();
}

/* ===================== მოდალები ===================== */
function renderModal() {
  const m = $('#modal');
  m.innerHTML = '';
  const R = S.room;
  if (S.modal === 'score' && R && R.game) {
    m.append(h('div', { class: 'overlay', onclick: (e) => { if (e.target.classList.contains('overlay')) { S.modal = null; renderModal(); } } }, scoreModal(R)));
  } else if (S.modal === 'confirmLeave') {
    m.append(h('div', { class: 'overlay', onclick: (e) => { if (e.target.classList.contains('overlay')) { S.modal = null; renderModal(); } } },
      h('div', { class: 'modalbox', style: 'max-width:380px' },
        h('h2', null, 'მაგიდიდან გასვლა'),
        h('p', { class: 'muted' }, 'შენს მაგივრად ავტომატი ითამაშებს. დასაბრუნებლად იგივე კოდი შეიყვანე.'),
        h('div', { class: 'btnrow' }, h('button', { class: 'primary', onclick: doLeave }, 'გასვლა'), h('button', { onclick: () => { S.modal = null; renderModal(); } }, 'დარჩენა')))));
  } else if (R && R.game && R.game.phase === 'gameOver' && S.modal !== 'closed') {
    m.append(h('div', { class: 'overlay' }, finalModal(R)));
  }
}

function seatName(R, i) { return R.seats[i] ? R.seats[i].name : '—'; }

function scoreModal(R) {
  const G = R.game;
  const box = h('div', { class: 'modalbox' }, h('h2', null, '📊 ქულები'));
  const tbl = h('table', { class: 'score' });
  const head = h('tr', null, h('th', null, '#'), h('th', null, 'ბარათი'), [0, 1, 2, 3].map((i) => h('th', null, seatName(R, i))));
  tbl.append(head);
  const fmt = (v) => h('span', { class: v < 0 ? 'neg' : 'pos' }, v);
  for (const d of G.history) {
    tbl.append(h('tr', null, h('td', null, d.dealIdx + 1), h('td', null, d.cards + (d.trump ? ' ' + SUIT_SYM[d.trump] : '')),
      [0, 1, 2, 3].map((i) => h('td', null, h('span', { class: 'muted' }, bl(d.bids[i]) + '/' + d.tricks[i] + ' → '), fmt(d.scores[i])))));
  }
  tbl.append(h('tr', { class: 'total' }, h('td', { colspan: 2 }, 'ჯამი'), [0, 1, 2, 3].map((i) => h('td', null, G.total[i]))));
  box.append(h('div', { style: 'max-height:55vh;overflow:auto' }, tbl));
  if (G.teams) box.append(h('p', null, 'გუნდი A (', seatName(R, 0), ' & ', seatName(R, 2), '): ', h('b', null, G.teams[0]), '  ·  გუნდი B (', seatName(R, 1), ' & ', seatName(R, 3), '): ', h('b', null, G.teams[1])));
  box.append(h('p', { class: 'muted', style: 'font-size:12px' }, 'ფორმატი: დაკვეთა/აღებული → ქულა'));
  box.append(h('div', { class: 'btnrow' }, h('button', { onclick: () => { S.modal = null; renderModal(); } }, 'დახურვა')));
  return box;
}

function finalModal(R) {
  const G = R.game;
  const box = h('div', { class: 'modalbox', style: 'max-width:460px' }, h('h2', null, '🏆 თამაში დასრულდა'));
  const names = G.winners.map((i) => seatName(R, i));
  box.append(h('p', { class: 'winner' }, 'გამარჯვებული: ' + names.join(' & ')));
  const order = [0, 1, 2, 3].sort((a, b) => G.total[b] - G.total[a]);
  box.append(h('table', { class: 'score' }, order.map((i) => h('tr', null, h('td', null, seatName(R, i)), h('td', null, G.total[i])))));
  if (G.teams) box.append(h('p', null, 'გუნდი A: ', h('b', null, G.teams[0]), ' · გუნდი B: ', h('b', null, G.teams[1])));
  box.append(h('div', { class: 'btnrow' },
    h('button', { onclick: () => { S.modal = 'score'; renderModal(); } }, 'ცხრილი'),
    h('button', { class: 'primary', onclick: () => { S.modal = null; S.socket.emit('room:reset'); } }, 'ახალი თამაში ამავე ოთახში')));
  return box;
}

/* ===================== ხმოვანი კავშირი (WebRTC) ===================== */
S.voice = { on: false, muted: false, stream: null, peers: new Map(), localMuted: new Set() };
let ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }], iceCandidatePoolSize: 4 };
async function loadIce() {
  try {
    const r = await fetch('/api/ice');
    const d = await r.json();
    if (d && Array.isArray(d.iceServers)) { ICE = { iceServers: d.iceServers, iceCandidatePoolSize: 4 }; S.voice.customTurn = !!d.custom; }
  } catch (e) {}
}
// მობილურ ბრაუზერებში უცხო ხმა ხანდახან დაბლოკილია, პირველ შეხებაზე ვაგრძელებთ
const resumeAudio = () => { for (const p of S.voice.peers.values()) if (p.audio && p.audio.paused && p.audio.srcObject) p.audio.play().catch(() => {}); };
['click', 'touchend'].forEach((ev) => document.addEventListener(ev, resumeAudio, true));
// iOS Safari: audio ელემენტი უნდა "გაიღვიძოს" მომხმარებლის შეხების დროს, სხვაგვარად უცხო ხმა მუნჯდება
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
function makeAudioPool() {
  S.voice.pool = [];
  for (let i = 0; i < 4; i++) {
    const a = document.createElement('audio');
    a.setAttribute('playsinline', '');
    a.playsInline = true;
    a.autoplay = true;
    a.src = SILENT_WAV;
    a.style.display = 'none';
    document.body.append(a);
    a.play().catch(() => {});
    S.voice.pool.push(a);
  }
}

function renderVoice() {
  if (S.screen === 'room' && S.room) renderTable();
}

async function joinVoice() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast(window.isSecureContext === false
      ? 'მიკროფონი მუშაობს მხოლოდ დაცულ (https) მისამართზე'
      : 'ეს ბრაუზერი მიკროფონს ვერ იყენებს. iPhone-ზე გახსენი Safari-ში (არა Messenger/Telegram/Viber-ის შიგნით)');
    return;
  }
  makeAudioPool(); // ჟესტის შიგნით, სანამ რამეს await-ს გავაკეთებთ
  await loadIce();
  try {
    S.voice.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
  } catch (e) {
    toast('მიკროფონზე წვდომა ვერ მოხერხდა: ' + (e.message || e.name));
    return;
  }
  S.voice.on = true;
  S.voice.muted = false;
  S.socket.emit('voice:join');
  renderVoice();
}

function toggleMute() {
  const V = S.voice;
  V.muted = !V.muted;
  V.stream && V.stream.getAudioTracks().forEach((t) => (t.enabled = !V.muted));
  S.socket.emit('voice:mute', { muted: V.muted });
  renderVoice();
}

function toggleLocalMute(userId) {
  const V = S.voice;
  const p = V.peers.get(userId);
  if (V.localMuted.has(userId)) V.localMuted.delete(userId);
  else V.localMuted.add(userId);
  if (p && p.audio) p.audio.muted = V.localMuted.has(userId);
  renderTable();
}

/* ხმის დიაგნოსტიკა: თუ 12 წამში არ დაკავშირდა, ეკრანზე ჩანს რა ხდება (სქრინის გადაღება შეიძლება) */
function showVoiceDiag() {
  const V = S.voice;
  const lines = [];
  lines.push('მიკროფონი: ' + (V.stream && V.stream.getAudioTracks().length ? 'ჩართულია' : 'არ არის'));
  lines.push('https: ' + (window.isSecureContext ? 'კი' : 'არა'));
  lines.push('TURN: ' + (V.customTurn ? 'საკუთარი' : 'უფასო საჯარო'));
  for (const [id, p] of V.peers) {
    const name = (S.room && S.room.seats.find((x) => x && x.userId === id) || {}).name || id.slice(0, 4);
    lines.push(name + ': ' + p.pc.connectionState + ' / ice ' + p.pc.iceConnectionState + ' / ' + (p.types.size ? [...p.types].join(',') : 'კანდიდატი არ არის') + (p.types.has('relay') ? '' : ' (relay არ არის)'));
  }
  let box = $('#vdiag');
  if (!box) { box = h('div', { id: 'vdiag', class: 'vdiag' }); document.body.append(box); }
  box.innerHTML = '';
  box.append(h('b', null, 'ხმის დიაგნოსტიკა'), h('button', { class: 'jx', onclick: () => box.remove() }, '✕'), ...lines.map((t) => h('div', null, t)));
}

// ტელეფონის დაბლოკვა/სხვა აპზე გადასვლის შემდეგ ხმა ხშირად ჩერდება: დაბრუნებისას ვაგრძელებთ და საჭიროებისას მიკროფონს ვაახლებთ
document.addEventListener('visibilitychange', async () => {
  const V = S.voice;
  if (document.visibilityState !== 'visible' || !V.on) return;
  resumeAudio();
  try {
    const tr = V.stream && V.stream.getAudioTracks()[0];
    if (!tr || tr.readyState === 'ended') {
      const ns = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      const nt = ns.getAudioTracks()[0];
      nt.enabled = !V.muted;
      for (const p of V.peers.values()) {
        const snd = p.pc.getSenders().find((x) => x.track && x.track.kind === 'audio') || p.pc.getSenders().find((x) => !x.track);
        if (snd) await snd.replaceTrack(nt).catch(() => {});
      }
      V.stream = ns;
    }
  } catch (e) {}
  for (const p of V.peers.values()) {
    if (['failed', 'disconnected'].includes(p.pc.connectionState) && p.initiator) { try { p.pc.restartIce(); } catch (e) {} }
  }
});

function closePeer(id) {
  const p = S.voice.peers.get(id);
  if (!p) return;
  try { p.pc.close(); } catch (_) {}
  if (p.audio) { p.audio.srcObject = null; p.audio.remove(); }
  S.voice.peers.delete(id);
}

function leaveVoiceLocal() {
  const V = S.voice;
  for (const id of [...V.peers.keys()]) closePeer(id);
  (V.pool || []).forEach((a) => a.remove());
  V.pool = [];
  if (V.stream) V.stream.getTracks().forEach((t) => t.stop());
  V.stream = null;
  V.on = false;
  V.muted = false;
}

function createPeer(id, initiator) {
  const V = S.voice;
  const pc = new RTCPeerConnection(ICE);
  let audio = V.pool && V.pool.pop();
  if (!audio) {
    audio = document.createElement('audio');
    audio.setAttribute('playsinline', '');
    audio.playsInline = true;
    audio.autoplay = true;
    audio.style.display = 'none';
    document.body.append(audio);
  }
  audio.muted = V.localMuted.has(id);
  const peer = { pc, audio, pending: [], remoteSet: false, initiator };
  V.peers.set(id, peer);
  V.stream.getTracks().forEach((t) => pc.addTrack(t, V.stream));
  peer.types = new Set();
  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    const m = /typ (\w+)/.exec(e.candidate.candidate || '');
    if (m) peer.types.add(m[1]);
    S.socket.emit('voice:signal', { to: id, data: { candidate: e.candidate } });
  };
  setTimeout(() => { if (V.peers.get(id) === peer && pc.connectionState !== 'connected') showVoiceDiag(); }, 12000);
  pc.ontrack = (e) => {
    audio.removeAttribute('src');
    audio.srcObject = e.streams[0] || new MediaStream([e.track]);
    audio.muted = V.localMuted.has(id);
    audio.volume = 1;
    audio.play().catch(() => { if (!S.voice.warned) { S.voice.warned = true; toast('ხმის ჩასართავად ეკრანს შეეხე'); } });
  };
  let retries = 0;
  const retry = () => {
    if (!initiator || retries >= 3 || !V.peers.has(id)) return;
    retries++;
    pc.restartIce();
  };
  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === 'failed') retry();
    if (pc.iceConnectionState === 'disconnected') setTimeout(() => { if (pc.iceConnectionState === 'disconnected') retry(); }, 4000);
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' && retries >= 3) toast('ხმის კავშირი ვერ დამყარდა. სცადე ხმის გამორთვა/ჩართვა ან სხვა ქსელი');
  };
  if (initiator) {
    pc.onnegotiationneeded = async () => {
      try {
        await pc.setLocalDescription(await pc.createOffer());
        S.socket.emit('voice:signal', { to: id, data: { sdp: pc.localDescription } });
      } catch (e) { console.error(e); }
    };
  }
  return peer;
}

async function onVoiceSignal({ from, data }) {
  if (!S.voice.on) return;
  let peer = S.voice.peers.get(from);
  const fp = (x) => ((x || '').match(/a=fingerprint:\S+ \S+/) || [''])[0];
  if (peer && data.sdp && data.sdp.type === 'offer' && peer.pc.remoteDescription && fp(peer.pc.remoteDescription.sdp) && fp(data.sdp.sdp) !== fp(peer.pc.remoteDescription.sdp)) {
    closePeer(from); // იმავე მოთამაშემ თავიდან შემოაღწია: ძველი კავშირი უვარგისია
    peer = null;
  }
  if (!peer) peer = createPeer(from, false);
  const pc = peer.pc;
  try {
    if (data.sdp) {
      await pc.setRemoteDescription(data.sdp);
      peer.remoteSet = true;
      for (const c of peer.pending) await pc.addIceCandidate(c).catch(() => {});
      peer.pending = [];
      if (data.sdp.type === 'offer') {
        await pc.setLocalDescription(await pc.createAnswer());
        S.socket.emit('voice:signal', { to: from, data: { sdp: pc.localDescription } });
      }
    } else if (data.candidate) {
      if (peer.remoteSet) await pc.addIceCandidate(data.candidate).catch(() => {});
      else peer.pending.push(data.candidate);
    }
  } catch (e) { console.error(e); }
}

/* ===================== Socket ===================== */
function connectSocket() {
  if (S.socket) S.socket.disconnect();
  // fresh: ახალი გვერდის გახსნისას ძველ მაგიდაში ავტომატურად აღარ ვბრუნდებით; ქსელის წუთიერი წყვეტისას (ავტო-რეკონექტი) კი ვრჩებით
  const socket = io({ auth: (cb) => cb({ token: S.token, fresh: !S.everConnected }) });
  socket.on('connect', () => { S.everConnected = true; });
  S.socket = socket;

  socket.on('connect_error', (err) => {
    if (err && err.message === 'auth') {
      localStorage.removeItem('jk_token');
      S.token = null;
      S.me = null;
      socket.disconnect();
      S.socket = null;
      refresh();
    }
  });
  socket.on('kicked', () => { toast('ანგარიში სხვა ფანჯარაში გაიხსნა'); S.me = null; S.token = null; refresh(); });
  socket.on('me', (u) => {
    S.me = u;
    if (S.joinAfterLogin) {
      const pw = S.joinAfterLogin;
      S.joinAfterLogin = null;
      history.replaceState(null, '', location.pathname);
      setTimeout(() => !S.room && socket.emit('room:join', { password: pw }), 300);
    }
    refresh();
  });
  socket.on('rooms', (l) => { S.rooms = l; if (S.screen === 'lobby') renderLobby(); });
  socket.on('lobbyChat', (l) => { S.lobbyChat = l; if (S.screen === 'lobby') renderLobby(); });
  socket.on('lobbyChat:msg', (m) => { S.lobbyChat.push(m); if (S.lobbyChat.length > 60) S.lobbyChat.shift(); if (S.screen === 'lobby') renderChatInto($('#lobbychat'), S.lobbyChat); });
  socket.on('roomChat', (l) => { S.roomChat = l; if (S.screen === 'room') renderChatInto($('#roomchat'), S.roomChat); });
  socket.on('roomChat:msg', (m) => { if (!S.chatOpen && S.me && m.name !== S.me.name) { S.unread = (S.unread || 0) + 1; applyChat(); } S.roomChat.push(m); if (S.roomChat.length > 100) S.roomChat.shift(); if (S.screen === 'room') renderChatInto($('#roomchat'), S.roomChat); });
  socket.on('room', (r) => {
    const wasIn = !!S.room;
    S.room = r;
    S.timerRecv = Date.now();
    if (!r) { leaveVoiceLocal(); S.roomChat = []; S.modal = null; S.chatOpen = false; S.unread = 0; }
    if (r && !wasIn) S.modal = null;
    refresh();
  });
  socket.on('toast', toast);
  socket.on('voice:peers', (ids) => {
    for (const id of ids) {
      const ex = S.voice.peers.get(id);
      if (ex && ex.pc.connectionState === 'connected') continue;
      if (ex) closePeer(id);
      createPeer(id, true);
    }
  });
  socket.on('voice:signal', onVoiceSignal);
  socket.on('voice:left', ({ userId }) => closePeer(userId));
  socket.on('disconnect', () => { for (const id of [...S.voice.peers.keys()]) closePeer(id); });
}

/* ===================== გაშვება ===================== */
if (S.token) connectSocket();
refresh();
