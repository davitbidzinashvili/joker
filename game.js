'use strict';
/**
 * ქართული ჯოკერი — 4 მოთამაშე, 36 ბარათი (6♠ და 6♣ ამოღებულია, 2 ჯოკერი).
 * 4 პულკა, სულ 24 დარიგება:
 *   პულკა 1: 1..8 ბარათი   (კოზირი — დარჩენილი დასტის ზედა ბარათი)
 *   პულკა 2: 4 × 9 ბარათი  (კოზირს ირჩევს დილერის მარცხენა მოთამაშე პირველი 3 ბარათის ნახვის შემდეგ)
 *   პულკა 3: 8..1 ბარათი
 *   პულკა 4: 4 × 9 ბარათი
 *
 * ქულების წესები ერთ ადგილას არის (scoreDeal) — ადვილად შესაცვლელია.
 */

const SUITS = ['S', 'H', 'D', 'C']; // ♠ ♥ ♦ ♣

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function buildDeck() {
  const deck = [];
  for (const s of SUITS) {
    for (let r = 6; r <= 14; r++) {
      if (r === 6 && (s === 'S' || s === 'C')) continue;
      deck.push({ id: s + r, suit: s, rank: r });
    }
  }
  deck.push({ id: 'J1', joker: true }, { id: 'J2', joker: true });
  return deck;
}

function sortHand(h) {
  const key = (c) => (c.joker ? -1 : SUITS.indexOf(c.suit) * 20 + (14 - c.rank));
  return h.slice().sort((a, b) => key(a) - key(b));
}

function buildSchedule() {
  const deals = [];
  for (let n = 1; n <= 8; n++) deals.push({ cards: n, pulka: 1 });
  for (let i = 0; i < 4; i++) deals.push({ cards: 9, pulka: 2 });
  for (let n = 8; n >= 1; n--) deals.push({ cards: n, pulka: 3 });
  for (let i = 0; i < 4; i++) deals.push({ cards: 9, pulka: 4 });
  return deals;
}

/** ქულები ერთი დარიგებისთვის: n — ბარათების რაოდენობა, b — დაკვეთა, t — აღებული ხელები */
function scoreDeal(n, b, t) {
  if (b === t) {
    if (b === 0) return 50; // პასი შესრულდა
    if (b === n) return n * 100; // „ყველა“: დაკვეთა = ყველა ხელი და ყველა აიღო -> ბარათები × 100
    return 50 * b + 50; // დაკვეთა შესრულდა
  }
  if (t === 0) return -200; // ხიშტი: დაკვეთა ერთი ან მეტი, ხელი ვერ აიღო
  return t * 10; // სხვა შემთხვევაში (მეტი ან ნაკლები, მაგრამ მინიმუმ ერთი): აღებული ხელი × 10
}

function ledSuit(trick) {
  if (!trick.plays.length) return null;
  const p = trick.plays[0];
  return p.card.joker ? p.jokerSuit : p.card.suit;
}

function legalCards(hand, trick, trump) {
  const led = ledSuit(trick);
  if (!led) return hand.slice();
  const follow = hand.filter((c) => !c.joker && c.suit === led);
  if (follow.length) return hand.filter((c) => c.joker || c.suit === led);
  const trumps = trump ? hand.filter((c) => !c.joker && c.suit === trump) : [];
  if (trumps.length) return hand.filter((c) => c.joker || c.suit === trump);
  return hand.slice();
}

function strength(p, idx, led, trump) {
  const c = p.card;
  if (c.joker) {
    if (p.jokerMode === 'high') return 1000 + idx; // მაღალი ჯოკერი ყველას სცემს (გვიანდელი ჯოკერი — უფრო მაღალია)
    return idx === 0 ? 5 : -1; // დაბალი: წამყვანისას — დეკლარირებული ბანის ყველაზე პატარა, სხვა დროს ვერ იღებს
  }
  if (trump && c.suit === trump) return 100 + c.rank;
  if (c.suit === led) return c.rank;
  return 0;
}

function trickWinner(plays, trump) {
  const led = ledSuit({ plays });
  let best = -Infinity;
  let w = null;
  plays.forEach((p, i) => {
    const s = strength(p, i, led, trump);
    if (s > best) {
      best = s;
      w = p.seat;
    }
  });
  return w;
}

class Game {
  constructor(mode) {
    this.mode = mode; // 'pairs' | 'solo'
    this.schedule = buildSchedule();
    this.dealIdx = -1;
    this.firstDealer = Math.floor(Math.random() * 4); // პირველ დარიგებაზე დილერი შემთხვევითია, შემდეგ რიგრიგობით
    this.total = [0, 0, 0, 0];
    this.history = [];
    this.pulkaBonus = {};
    this.phase = 'init';
    this.startNextDeal();
  }

  startNextDeal() {
    this.dealIdx++;
    if (this.dealIdx >= this.schedule.length) {
      this.phase = 'gameOver';
      this.turn = null;
      this.winners = this.computeWinners();
      return;
    }
    const d = this.schedule[this.dealIdx];
    const n = d.cards;
    this.cards = n;
    this.pulka = d.pulka;
    this.dealer = (this.firstDealer + this.dealIdx) % 4;
    const deck = shuffle(buildDeck());
    this.hands = [[], [], [], []];
    for (let k = 0; k < 4; k++) {
      const seat = (this.dealer + 1 + k) % 4;
      this.hands[seat] = deck.slice(k * n, (k + 1) * n);
    }
    this.trumpCard = null;
    this.trump = null;
    this.trumpChooser = null;
    this.preview = null;
    if (n < 9) {
      const tc = deck[4 * n];
      this.trumpCard = tc;
      this.trump = tc.joker ? null : tc.suit;
      this.hands = this.hands.map(sortHand);
      this.phase = 'bidding';
    } else {
      this.trumpChooser = (this.dealer + 1) % 4;
      this.preview = deck.slice(0, 3);
      this.phase = 'chooseTrump';
    }
    this.bids = [null, null, null, null];
    this.bidTurn = (this.dealer + 1) % 4;
    this.tricksWon = [0, 0, 0, 0];
    this.lastTrick = null;
    this.trick = { plays: [] };
    this.turn = null;
    this.winner = null;
  }

  actor() {
    if (this.phase === 'chooseTrump') return this.trumpChooser;
    if (this.phase === 'bidding') return this.bidTurn;
    if (this.phase === 'playing') return this.turn;
    return null;
  }

  chooseTrump(seat, choice) {
    if (this.phase !== 'chooseTrump') return 'არასწორი ეტაპი';
    if (seat !== this.trumpChooser) return 'კოზირს სხვა ირჩევს';
    if (choice !== 'none' && !SUITS.includes(choice)) return 'არასწორი არჩევანი';
    this.trump = choice === 'none' ? null : choice;
    this.hands = this.hands.map(sortHand);
    this.preview = null;
    this.phase = 'bidding';
    return null;
  }

  forbiddenBid() {
    if (this.phase !== 'bidding') return null;
    const count = this.bids.filter((b) => b !== null).length;
    if (count !== 3) return null;
    const sum = this.bids.reduce((a, b) => a + (b || 0), 0);
    const f = this.cards - sum;
    return f >= 0 && f <= this.cards ? f : null;
  }

  bid(seat, n) {
    if (this.phase !== 'bidding') return 'არასწორი ეტაპი';
    if (seat !== this.bidTurn) return 'შენი რიგი არ არის';
    if (!Number.isInteger(n) || n < 0 || n > this.cards) return 'არასწორი დაკვეთა';
    if (this.forbiddenBid() === n) return 'დილერს ეკრძალება ეს რიცხვი';
    this.bids[seat] = n;
    const count = this.bids.filter((b) => b !== null).length;
    if (count === 4) {
      this.phase = 'playing';
      this.turn = (this.dealer + 1) % 4;
      this.trick = { plays: [] };
    } else {
      this.bidTurn = (seat + 1) % 4;
    }
    return null;
  }

  play(seat, cardId, opts = {}) {
    if (this.phase !== 'playing') return 'არასწორი ეტაპი';
    if (seat !== this.turn) return 'შენი რიგი არ არის';
    const hand = this.hands[seat];
    const idx = hand.findIndex((c) => c.id === cardId);
    if (idx < 0) return 'ასეთი ბარათი არ გაქვს';
    const card = hand[idx];
    const legal = legalCards(hand, this.trick, this.trump);
    if (!legal.includes(card)) return 'ამ ბარათის თამაში არ შეიძლება (უნდა გაყვე ბანს)';
    let jokerMode = null;
    let jokerSuit = null;
    if (card.joker) {
      jokerMode = opts.mode === 'low' ? 'low' : 'high';
      if (this.trick.plays.length === 0) {
        if (SUITS.includes(opts.suit)) jokerSuit = opts.suit;
        else {
          // ბანი ავტომატურად: კოზირი, თუ არ არის — ხელში ყველაზე გრძელი ბანი
          const cnt = {};
          hand.forEach((c) => { if (!c.joker) cnt[c.suit] = (cnt[c.suit] || 0) + 1; });
          jokerSuit = this.trump || Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0] || 'H';
        }
      }
    }
    hand.splice(idx, 1);
    this.trick.plays.push({ seat, card, jokerMode, jokerSuit });
    if (this.trick.plays.length === 4) {
      const w = trickWinner(this.trick.plays, this.trump);
      this.winner = w;
      this.tricksWon[w]++;
      this.phase = 'trickEnd';
      this.turn = null;
    } else {
      this.turn = (seat + 1) % 4;
    }
    return null;
  }

  finishTrick() {
    if (this.phase !== 'trickEnd') return;
    this.lastTrick = { plays: this.trick.plays.map((x) => ({ ...x })), winner: this.winner };
    if (this.hands.every((h) => h.length === 0)) {
      this.endDeal();
      return;
    }
    this.trick = { plays: [] };
    this.turn = this.winner;
    this.phase = 'playing';
  }

  endDeal() {
    const scores = [0, 1, 2, 3].map((s) => scoreDeal(this.cards, this.bids[s], this.tricksWon[s]));
    scores.forEach((v, s) => (this.total[s] += v));
    this.history.push({
      dealIdx: this.dealIdx,
      cards: this.cards,
      pulka: this.pulka,
      dealer: this.dealer,
      trump: this.trump,
      bids: this.bids.slice(),
      tricks: this.tricksWon.slice(),
      scores,
    });
    this.phase = 'dealEnd';
    this.turn = null;
    const nx = this.schedule[this.dealIdx + 1];
    if (!nx || nx.pulka !== this.pulka) this.endPulka();
  }

  /* პრემია: პულკაში ყველა დაკვეთა შეასრულა -> ემატება მისი პულკის უმაღლესი ქულა.
     წყვილებში: თუ პრემიანტები მხოლოდ ერთი გუნდიდანაა, მოწინააღმდეგე ორივეს თავისი უმაღლესი ეკლება.
     ყველა თავისთვის: თუ პრემიანტი ერთია, დანარჩენ სამს თავისი უმაღლესი ეკლებათ.
     თუ პრემიანტები სხვადასხვა გუნდიდან/ორი და მეტი (თავისთვის) -> მხოლოდ ემატებათ, არავის ეკლება. */
  endPulka() {
    const rows = this.history.filter((x) => x.pulka === this.pulka);
    const best = [0, 1, 2, 3].map((s) => Math.max(...rows.map((r) => r.scores[s])));
    const ok = [0, 1, 2, 3].filter((s) => rows.every((r) => r.bids[s] === r.tricks[s]));
    const bonus = [0, 0, 0, 0];
    const kind = [null, null, null, null];
    ok.forEach((s) => { bonus[s] = best[s]; kind[s] = 'add'; });
    let cut = [];
    if (ok.length) {
      if (this.mode === 'pairs') {
        const teams = new Set(ok.map((s) => s % 2));
        if (teams.size === 1) cut = [0, 1, 2, 3].filter((s) => s % 2 !== ok[0] % 2);
      } else if (ok.length === 1) {
        cut = [0, 1, 2, 3].filter((s) => s !== ok[0]);
      }
    }
    cut.forEach((s) => { bonus[s] = -Math.max(0, best[s]); kind[s] = 'cut'; });
    bonus.forEach((v, s) => (this.total[s] += v));
    this.pulkaBonus[this.pulka] = { bonus, kind };
  }

  nextDeal() {
    if (this.phase !== 'dealEnd') return;
    this.startNextDeal();
  }

  teamTotals() {
    return [this.total[0] + this.total[2], this.total[1] + this.total[3]];
  }

  computeWinners() {
    if (this.mode === 'pairs') {
      const t = this.teamTotals();
      if (t[0] === t[1]) return [0, 1, 2, 3];
      return t[0] > t[1] ? [0, 2] : [1, 3];
    }
    const max = Math.max(...this.total);
    return [0, 1, 2, 3].filter((s) => this.total[s] === max);
  }

  view(seat) {
    const g = this;
    let hand = [];
    if (seat != null && seat >= 0) {
      if (g.phase === 'chooseTrump') hand = seat === g.trumpChooser ? sortHand(g.preview) : [];
      else hand = g.hands ? g.hands[seat] : [];
    }
    let legal = [];
    if (g.phase === 'playing' && g.turn === seat) legal = legalCards(g.hands[seat], g.trick, g.trump).map((c) => c.id);
    return {
      phase: g.phase,
      mode: g.mode,
      dealIdx: g.dealIdx,
      totalDeals: g.schedule.length,
      cards: g.cards,
      pulka: g.pulka,
      dealer: g.dealer,
      trump: g.trump,
      trumpCard: g.trumpCard,
      trumpChooser: g.trumpChooser,
      bids: g.bids,
      tricksWon: g.tricksWon,
      turn: g.turn,
      bidTurn: g.bidTurn,
      trick: { plays: g.trick ? g.trick.plays : [], ledSuit: g.trick ? ledSuit(g.trick) : null },
      lastTrick: g.lastTrick || null,
      winner: g.winner,
      hand,
      legal,
      forbiddenBid: seat === g.bidTurn ? g.forbiddenBid() : null,
      handCounts: g.hands ? g.hands.map((h) => h.length) : [0, 0, 0, 0],
      history: g.history,
      pulkaBonus: g.pulkaBonus,
      total: g.total,
      teams: g.mode === 'pairs' ? g.teamTotals() : null,
      winners: g.phase === 'gameOver' ? g.winners : null,
    };
  }
}

/* ===================== ბოტი ===================== */

function estimateBid(hand, trump, n) {
  let est = 0;
  for (const c of hand) {
    if (c.joker) {
      est += 0.9;
      continue;
    }
    const isT = trump && c.suit === trump;
    if (isT) {
      if (c.rank === 14) est += 0.95;
      else if (c.rank === 13) est += 0.8;
      else if (c.rank === 12) est += 0.55;
      else if (c.rank >= 10) est += 0.35;
      else est += n >= 5 ? 0.15 : 0.08;
    } else if (c.rank === 14) est += 0.7;
    else if (c.rank === 13) est += 0.3;
  }
  return Math.max(0, Math.min(n, Math.round(est)));
}

function candidates(g, seat) {
  const hand = g.hands[seat];
  const legal = legalCards(hand, g.trick, g.trump);
  const lead = g.trick.plays.length === 0;
  const counts = {};
  hand.forEach((c) => {
    if (!c.joker) counts[c.suit] = (counts[c.suit] || 0) + 1;
  });
  const bestSuit = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || 'H';
  const out = [];
  for (const c of legal) {
    if (c.joker) {
      for (const mode of ['high', 'low']) out.push({ card: c, mode, suit: lead ? g.trump || bestSuit : null });
    } else out.push({ card: c, mode: null, suit: null });
  }
  return out;
}

function candStrength(g, cand) {
  const plays = g.trick.plays;
  const led = plays.length ? ledSuit(g.trick) : cand.card.joker ? cand.suit : cand.card.suit;
  return strength({ card: cand.card, jokerMode: cand.mode }, plays.length, led, g.trump);
}

function currentBest(g) {
  const plays = g.trick.plays;
  if (!plays.length) return -Infinity;
  const led = ledSuit(g.trick);
  return Math.max(...plays.map((p, i) => strength(p, i, led, g.trump)));
}

/** ბოტი ერთ მოქმედებას აკეთებს. აბრუნებს true-ს თუ რამე გააკეთა. */
function botAction(g, seat) {
  if (g.phase === 'chooseTrump' && seat === g.trumpChooser) {
    const counts = {};
    g.preview.forEach((c) => {
      if (!c.joker) counts[c.suit] = (counts[c.suit] || 0) + 1;
    });
    const best = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    return !g.chooseTrump(seat, best || 'none');
  }
  if (g.phase === 'bidding' && seat === g.bidTurn) {
    let b = estimateBid(g.hands[seat], g.trump, g.cards);
    const f = g.forbiddenBid();
    if (f === b) b = b + 1 <= g.cards ? b + 1 : b - 1;
    return !g.bid(seat, b);
  }
  if (g.phase === 'playing' && seat === g.turn) {
    const need = g.bids[seat] - g.tricksWon[seat];
    const lead = g.trick.plays.length === 0;
    const best = currentBest(g);
    const cs = candidates(g, seat).map((c) => {
      const s = candStrength(g, c);
      return { ...c, s, win: s > best };
    });
    let pick = null;
    if (need > 0) {
      if (lead) {
        const nonJ = cs.filter((c) => !c.card.joker).sort((a, b) => b.s - a.s);
        const jh = cs.find((c) => c.card.joker && c.mode === 'high');
        if (jh && (need >= g.hands[seat].length || !nonJ.length || Math.random() < 0.35)) pick = jh;
        else pick = nonJ[0] || cs[0];
      } else {
        const wins = cs.filter((c) => c.win);
        if (wins.length) {
          wins.sort((a, b) => Number(!!a.card.joker) - Number(!!b.card.joker) || a.s - b.s);
          pick = wins[0];
        } else {
          const nonJ = cs.filter((c) => !c.card.joker).sort((a, b) => a.s - b.s);
          pick = nonJ[0] || cs.find((c) => c.mode === 'low') || cs[0];
        }
      }
    } else if (lead) {
      const nonJ = cs.filter((c) => !c.card.joker).sort((a, b) => a.s - b.s);
      pick = nonJ[0] || cs.find((c) => c.mode === 'low') || cs[0];
    } else {
      const safe = cs.filter((c) => !c.win && !c.card.joker).sort((a, b) => b.s - a.s);
      const jl = cs.find((c) => c.card.joker && c.mode === 'low' && !c.win);
      if (safe.length) pick = safe[0];
      else if (jl) pick = jl;
      else pick = cs.slice().sort((a, b) => a.s - b.s)[0];
    }
    if (pick && !g.play(seat, pick.card.id, { mode: pick.mode, suit: pick.suit })) return true;
    // სარეზერვო: სცადე ყველა კანდიდატი
    for (const c of cs) {
      if (!g.play(seat, c.card.id, { mode: c.mode || 'high', suit: c.suit || 'H' })) return true;
    }
  }
  return false;
}

module.exports = { Game, botAction, legalCards, scoreDeal, SUITS, buildDeck };
