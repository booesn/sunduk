// Plays thousands of bot-only games to check the rules engine never gets stuck or loses cards.
import * as E from '../public/engine.js';
let games = 0;
for (let g = 0; g < 3000; g++) {
  const n = 2 + g % 5;
  let S = E.newGame([...Array(n)].map((_, i) => ({ name: 'P' + i, bot: true })), { deck36: g % 2 === 0, mustHold: g % 3 !== 0, skill: [1, 0.7, 0.35][g % 3] });
  let steps = 0;
  while (!S.over) {
    if (++steps > 60000) throw new Error('stuck in game ' + g);
    S = E.load(JSON.parse(JSON.stringify(S))); // round-trip like the server does
    E.botStep();
  }
  const chests = S.players.reduce((a, p) => a + p.chests.length, 0), cards = S.players.reduce((a, p) => a + p.hand.length, 0) + S.deck.length;
  if (chests * 4 + cards !== S.ranks.length * 4) throw new Error('card leak');
  games++;
}
console.log('ok:', games, 'games finished cleanly');
