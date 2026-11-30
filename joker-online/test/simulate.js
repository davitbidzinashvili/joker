'use strict';
// 4 ბოტი თამაშობს სრულ თამაშს — ამოწმებს, რომ ლოგიკა არსად ჩერდება.
const { Game, botAction } = require('../lib/game');

function runOne(mode) {
  const g = new Game(mode);
  let steps = 0;
  while (g.phase !== 'gameOver') {
    if (++steps > 20000) throw new Error('გაიჭედა: phase=' + g.phase + ' deal=' + g.dealIdx);
    if (g.phase === 'trickEnd') { g.finishTrick(); continue; }
    if (g.phase === 'dealEnd') { g.nextDeal(); continue; }
    const a = g.actor();
    if (a == null) throw new Error('actor null phase=' + g.phase);
    if (!botAction(g, a)) throw new Error('ბოტმა ვერ იმოქმედა phase=' + g.phase + ' seat=' + a);
  }
  return g;
}

let ok = 0;
for (let i = 0; i < 200; i++) {
  const g = runOne(i % 2 ? 'pairs' : 'solo');
  if (g.history.length !== 24) throw new Error('დარიგებების რაოდენობა: ' + g.history.length);
  // ყოველ დარიგებაში აღებული ხელების ჯამი = ბარათების რაოდენობა
  for (const h of g.history) {
    const s = h.tricks.reduce((a, b) => a + b, 0);
    if (s !== h.cards) throw new Error('ხელების ჯამი არასწორია');
  }
  ok++;
}
const g = runOne('pairs');
console.log('OK: ' + (ok + 1) + ' სრული თამაში. ბოლო თამაშის ჯამი:', g.total, 'გუნდები:', g.teamTotals(), 'მოგებულები:', g.winners);
