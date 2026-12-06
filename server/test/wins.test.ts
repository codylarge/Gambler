// Big-win rules shared by every game. Run with `npm test`.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SIDE_BET_TOP_PAYS } from "../../shared/blackjack.js";
import { bigWinExtraMs, jackpots, oddsOf } from "../../shared/wins.js";

const bet = (userId: number, b: number, net: number, top = false) => ({ userId, username: `p${userId}`, bet: b, net, top });

describe("big wins", () => {
  test("odds come from what the bet won", () => {
    assert.equal(oddsOf(bet(1, 10, 500)), 50);
    assert.equal(oddsOf(bet(1, 10, -10)), 0);
  });

  test("the end of the round runs 2s longer at 10 to 1, 5s for a jackpot (biggest only)", () => {
    assert.equal(bigWinExtraMs([bet(1, 100, 150), bet(1, 10, 80)]), 0, "8 to 1 isn't enough");
    assert.equal(bigWinExtraMs([bet(1, 10, 100)]), 2_000);
    assert.equal(bigWinExtraMs([bet(1, 10, 350)]), 2_000, "35 to 1 isn't a top pay line");
    assert.equal(bigWinExtraMs([bet(1, 10, 100), bet(2, 10, 500, true)]), 5_000);
    assert.equal(bigWinExtraMs([bet(1, 10, -10, true)]), 0, "a lost bet is no jackpot");
  });

  test("jackpots: top pay lines only, one banner per player", () => {
    const j = jackpots([bet(1, 10, 500, true), bet(1, 10, 1000, true), bet(2, 10, 350), bet(3, 10, 1000, true)]);
    assert.deepEqual(j, [
      { userId: 1, username: "p1", won: 1500 },
      { userId: 3, username: "p3", won: 1000 },
    ]);
  });

  test("blackjack side bets' top pay lines", () => {
    assert.deepEqual(SIDE_BET_TOP_PAYS, { push22: 50, potOfGold: 100, trilux: 100 });
  });
});
