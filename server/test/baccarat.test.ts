// Baccarat tests: the drawing rules, the payouts and the table.
// Run with `npm test` from the project root.

import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import type { Server } from "socket.io";
import type { Card } from "../../shared/blackjack.js";
import {
  BAC_RULES,
  BAC_TIMING,
  bacDealMs,
  bacNoBets,
  bacSettle,
  bacShoe,
  bankerDraws,
  cardTimes,
  cardValue,
  dealSequence,
  handTotal,
  playCoup,
  playerDraws,
  beadPlate,
  bigRoad,
  roadStats,
  type BacBets,
  type BacHand,
} from "../../shared/baccarat.js";
import { JACKPOT_EXTRA_MS } from "../../shared/wins.js";
import { BaccaratTable } from "../src/tables/baccaratTable.js";

/** Just enough of socket.io for the table: nobody watching. */
const fakeIo = { to: () => ({ emit() {} }) } as unknown as Server;
const human = (id: number, username = `P${id}`) => ({ id, username });
const newTable = (settled: { userId: number; net: number }[] = []) =>
  new BaccaratTable(fakeIo, "baccarat", { onSettle: (r) => settled.push(...r), onSeatsChanged: () => {} });

/** Cards by rank, e.g. C("10", "2", "K"): the suit doesn't matter in baccarat. */
const C = (...ranks: string[]): Card[] => ranks.map((rank) => ({ rank: rank as Card["rank"], suit: "spades" }));
/** Play a coup off these cards, dealt in order (Player, Banker, Player, Banker, then any third cards). */
const coupOf = (...ranks: string[]) => {
  const cards = C(...ranks);
  return playCoup(() => {
    const c = cards.shift();
    assert.ok(c, "the coup took more cards than given");
    return c;
  });
};
/** Make the table's next coup come off these cards. */
const stackShoe = (t: BaccaratTable, ...ranks: string[]) => {
  // The shoe deals off the end, so the first card goes last; plenty underneath so it isn't reshuffled.
  (t as unknown as { shoe: Card[] }).shoe = [...bacShoe(), ...C(...ranks).reverse()];
};
const bets = (b: Partial<BacBets>): BacBets => ({ ...bacNoBets(), ...b });

describe("cards and totals", () => {
  test("aces count 1, tens and pictures 0, the rest face value", () => {
    assert.equal(cardValue("A"), 1);
    assert.equal(cardValue("7"), 7);
    for (const r of ["10", "J", "Q", "K"] as const) assert.equal(cardValue(r), 0);
  });

  test("only the last digit of the total counts", () => {
    assert.equal(handTotal(C("7", "8")), 5);
    assert.equal(handTotal(C("K", "9")), 9);
    assert.equal(handTotal(C("5", "5")), 0);
    assert.equal(handTotal(C("9", "9", "9")), 7);
  });
});

describe("drawing rules", () => {
  test("Player draws on 0-5, stands on 6-7", () => {
    for (let t = 0; t <= 5; t++) assert.equal(playerDraws(t), true, `${t}`);
    assert.equal(playerDraws(6), false);
    assert.equal(playerDraws(7), false);
  });

  test("Banker, when Player stood: draws on 0-5, stands on 6-7", () => {
    for (let t = 0; t <= 5; t++) assert.equal(bankerDraws(t, null), true, `${t}`);
    assert.equal(bankerDraws(6, null), false);
    assert.equal(bankerDraws(7, null), false);
  });

  test("Banker, when Player drew: the standard table", () => {
    // For each Banker total, the values of Player's third card it draws against.
    const table: Record<number, number[]> = {
      0: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      1: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      2: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      3: [0, 1, 2, 3, 4, 5, 6, 7, 9],
      4: [2, 3, 4, 5, 6, 7],
      5: [4, 5, 6, 7],
      6: [6, 7],
      7: [],
    };
    for (let b = 0; b <= 7; b++)
      for (let p = 0; p <= 9; p++) assert.equal(bankerDraws(b, p), table[b].includes(p), `Banker ${b}, Player's third ${p}`);
  });

  test("a natural (8 or 9 in two cards, either hand) ends it: nobody draws", () => {
    const c = coupOf("5", "2", "3", "K"); // Player 8, Banker 2
    assert.equal(c.natural, true);
    assert.deepEqual([c.player.length, c.banker.length], [2, 2]);
    assert.equal(c.winner, "player");
    const d = coupOf("K", "4", "2", "5"); // Player 2, Banker 9
    assert.equal(d.natural, true);
    assert.equal(d.banker.length, 2);
    assert.equal(d.winner, "banker");
  });

  test("Player draws, then Banker draws or not by the table", () => {
    // Player 10+5 = 5 draws an 8 (3); Banker 2+A = 3 stands against an 8.
    const c = coupOf("10", "2", "5", "A", "8");
    assert.deepEqual([c.player.length, c.banker.length], [3, 2]);
    assert.deepEqual([c.playerTotal, c.bankerTotal], [3, 3]);
    assert.equal(c.winner, "tie");
    // Player stands on 7; Banker 5 then draws as if Player stood.
    const d = coupOf("4", "2", "3", "3", "K");
    assert.deepEqual([d.player.length, d.banker.length], [2, 3]);
    assert.equal(d.winner, "player");
  });

  test("Dragon 7: Banker wins with three cards totalling 7", () => {
    const c = coupOf("10", "2", "2", "2", "2", "3"); // Player 2 → 4; Banker 4 draws against a 2 → 7
    assert.deepEqual([c.playerTotal, c.bankerTotal, c.banker.length], [4, 7, 3]);
    assert.equal(c.winner, "banker");
    assert.equal(c.dragon7, true);
    assert.equal(c.panda8, false);
    // A two-card 7 isn't one: Player 2 draws an ace (3), Banker stands on 7 and wins.
    const two = coupOf("10", "4", "2", "3", "A");
    assert.deepEqual([two.winner, two.bankerTotal, two.banker.length], ["banker", 7, 2]);
    assert.equal(two.dragon7, false);
  });

  test("Panda 8: Player wins with three cards totalling 8", () => {
    const c = coupOf("10", "10", "2", "K", "6", "10"); // Player 2 → 8; Banker 0 draws → 0
    assert.deepEqual([c.playerTotal, c.player.length, c.bankerTotal], [8, 3, 0]);
    assert.equal(c.panda8, true);
    assert.equal(c.dragon7, false);
  });

  test("the cards are turned up in the order they're dealt", () => {
    const c = coupOf("10", "2", "2", "2", "2", "3");
    assert.deepEqual(dealSequence(c), [
      ["player", 0],
      ["banker", 0],
      ["player", 1],
      ["banker", 1],
      ["player", 2],
      ["banker", 2],
    ]);
    const times = cardTimes(c);
    assert.equal(times.length, 6);
    assert.ok(times.every((t, i) => i === 0 || t > times[i - 1]));
    assert.equal(bacDealMs(c), times.at(-1)! + BAC_TIMING.afterDealMs);
  });
});

describe("payouts (no commission)", () => {
  const playerWin = coupOf("5", "2", "3", "K"); // natural 8 to 2
  const bankerWin = coupOf("K", "4", "2", "5");
  const tie = coupOf("10", "2", "5", "A", "8");
  const dragon = coupOf("10", "2", "2", "2", "2", "3");
  const panda = coupOf("10", "10", "2", "K", "6", "10");

  test("Player and Banker pay even money", () => {
    assert.equal(bacSettle(bets({ player: 100 }), "dragon", playerWin).net, 100);
    assert.equal(bacSettle(bets({ banker: 100 }), "dragon", bankerWin).net, 100);
    assert.equal(bacSettle(bets({ player: 100 }), "dragon", bankerWin).net, -100);
  });

  test("a tie pays 8 to 1, and Player and Banker bets push", () => {
    const r = bacSettle(bets({ player: 100, banker: 50, tie: 10 }), "dragon", tie);
    assert.deepEqual([r.player!.net, r.banker!.net, r.tie!.net, r.net], [0, 0, 80, 80]);
  });

  test("a Banker win with three cards totalling 7 pushes Banker bets", () => {
    const r = bacSettle(bets({ banker: 100 }), "dragon", dragon);
    assert.equal(r.banker!.net, 0);
    assert.equal(bacSettle(bets({ player: 100 }), "dragon", dragon).net, -100, "Player still loses");
  });

  test("Dragon 7 pays 40 to 1, Panda 8 25 to 1; otherwise the side bet loses", () => {
    assert.equal(bacSettle(bets({ banker: 10, side: 10 }), "dragon", dragon).side!.net, 400);
    assert.equal(bacSettle(bets({ player: 10, side: 10 }), "panda", panda).side!.net, 250);
    assert.equal(bacSettle(bets({ player: 10, side: 10 }), "dragon", panda).side!.net, -10, "the wrong side bet");
    assert.equal(bacSettle(bets({ player: 10, side: 10 }), "panda", playerWin).side!.net, -10);
  });

  test("bets not made aren't in the result", () => {
    const r = bacSettle(bets({ player: 10 }), "dragon", playerWin);
    assert.deepEqual([r.banker, r.tie, r.side], [null, null, null]);
  });
});

describe("the scoreboard", () => {
  /** Rounds by letter: P, B or T, with n for a natural. */
  const hands = (codes: string) =>
    codes.split(" ").map(
      (c): BacHand => ({
        winner: ({ P: "player", B: "banker", T: "tie" } as const)[c[0] as "P" | "B" | "T"],
        natural: c.includes("n"),
        dragon7: false,
        panda8: false,
      }),
    );
  const at = (cells: ReturnType<typeof bigRoad>) => cells.map((c) => `${c.col},${c.row}`);

  test("the bead plate: in order, down each column of six", () => {
    assert.deepEqual(at(beadPlate(hands("P B B T P B P"))), ["0,0", "0,1", "0,2", "0,3", "0,4", "0,5", "1,0"]);
  });

  test("the big road: a streak down a column, a new column when it's broken", () => {
    assert.deepEqual(at(bigRoad(hands("B B P P P B"))), ["0,0", "0,1", "1,0", "1,1", "1,2", "2,0"]);
  });

  test("a tie stays in the streak's column", () => {
    assert.deepEqual(at(bigRoad(hands("B T B P"))), ["0,0", "0,1", "0,2", "1,0"]);
    assert.deepEqual(at(bigRoad(hands("T P P B"))), ["0,0", "0,1", "0,2", "1,0"], "a tie first starts the first column");
  });

  test("a streak longer than six turns right along the bottom", () => {
    const road = bigRoad(hands("B B B B B B B B P"));
    assert.deepEqual(at(road), ["0,0", "0,1", "0,2", "0,3", "0,4", "0,5", "1,5", "2,5", "1,0"]);
    // The next streak runs into the tail, so it turns right above it.
    const next = bigRoad(hands("B B B B B B B B P P P P P P"));
    assert.deepEqual(at(next).slice(8), ["1,0", "1,1", "1,2", "1,3", "1,4", "2,4"]);
  });

  test("the tallies", () => {
    assert.deepEqual(roadStats(hands("Pn B Bn T")), { hands: 4, banker: 2, player: 1, tie: 1, natural: 2, dragon7: 0, panda8: 0 });
  });
});

describe("the table", () => {
  /** Sit down and put a bet down. */
  const sitAndBet = (t: BaccaratTable, id: number, spot: "player" | "banker" | "tie" = "player", amount = 100) => {
    t.sit(human(id));
    assert.equal(t.addBet(id, amount, spot), null);
  };
  const seatOf = (t: BaccaratTable, id: number) => t.view().seats.findIndex((s) => s?.userId === id);
  /** Play the round being dealt through: the deal, then the result (with any jackpot pause). */
  const playOut = (t: BaccaratTable) => {
    mock.timers.tick(bacDealMs(t.view().coup!));
    mock.timers.tick(BAC_TIMING.doneMs + JACKPOT_EXTRA_MS);
  };

  test("bet, deal, pay, and open again", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const settled: { userId: number; net: number }[] = [];
      const t = newTable(settled);
      sitAndBet(t, 1, "banker");
      stackShoe(t, "K", "4", "2", "5"); // Banker natural 9
      assert.equal(t.ready(1), null);
      let v = t.view();
      assert.equal(v.phase, "dealing");
      assert.equal(v.coup!.winner, "banker");
      assert.equal(t.addBet(1, 10, "tie"), "Bets are closed");
      mock.timers.tick(bacDealMs(v.coup!));
      v = t.view();
      assert.equal(v.phase, "done");
      assert.deepEqual(settled, [{ userId: 1, net: 100 }]);
      assert.deepEqual(v.history, [{ winner: "banker", natural: true, dragon7: false, panda8: false }]);
      mock.timers.tick(BAC_TIMING.doneMs);
      v = t.view();
      assert.equal(v.phase, "waiting");
      assert.equal(v.coup, null);
      const k = seatOf(t, 1);
      assert.equal(v.seats[k]!.bets.banker, 0, "bets come off");
      assert.equal(v.seats[k]!.lastBets.banker, 100, "and Repeat has them");
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("Repeat bets last round's and deals", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      assert.equal(t.repeatBet(1), "You're not seated");
      sitAndBet(t, 1, "player", 50);
      assert.equal(t.repeatBet(1), "No previous bet");
      t.ready(1);
      playOut(t);
      assert.equal(t.view().phase, "waiting");
      assert.equal(t.repeatBet(1), null);
      const v = t.view();
      assert.equal(v.phase, "dealing");
      assert.equal(v.seats[seatOf(t, 1)]!.bets.player, 50);
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("the minimum, the maximum, and a side bet needs a main bet", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      t.sit(human(1));
      assert.equal(t.ready(1), `Minimum bet is ${BAC_RULES.minBet}`);
      assert.equal(t.addBet(1, 10, "side"), null);
      assert.match(t.ready(1)!, /side bet needs/);
      assert.equal(t.addBet(1, 5, "tie"), null);
      assert.equal(t.addBet(1, 5, "player"), null);
      assert.equal(t.ready(1), null, "Player and Tie together reach the minimum");
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
    const t = newTable();
    t.sit(human(2));
    assert.equal(t.addBet(2, 5000, "banker"), null);
    assert.match(t.addBet(2, 10, "banker")!, /Max bet/);
    assert.equal(t.addBet(2, 2000, "side"), null);
    assert.equal(t.view().seats[seatOf(t, 2)]!.bets.side, BAC_RULES.sideBetMax, "capped at the side bet's max");
    t.leave(2);
  });

  test("the side bet paid is the one the seat has chosen", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const settled: { userId: number; net: number }[] = [];
      const t = newTable(settled);
      sitAndBet(t, 1, "player", 10);
      assert.equal(t.addBet(1, 10, "side"), null);
      assert.equal(t.setSideBet(1, "panda"), null);
      assert.equal(t.setSideBet(1, "nope"), "Invalid side bet");
      stackShoe(t, "10", "10", "2", "K", "6", "10"); // Panda 8
      t.ready(1);
      const coup = t.view().coup!;
      assert.equal(t.setSideBet(1, "dragon"), "Bets are closed");
      mock.timers.tick(bacDealMs(coup));
      assert.deepEqual(settled, [{ userId: 1, net: 10 + 250 }]);
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("with two people, the ready-up clock deals in whoever's bet", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      t.sit(human(2));
      assert.ok(t.view().timer, "the clock's running");
      mock.timers.tick(BAC_TIMING.readyMs);
      const v = t.view();
      assert.equal(v.phase, "dealing");
      assert.deepEqual([v.inRound[seatOf(t, 1)], v.inRound[seatOf(t, 2)]], [true, false]);
      t.leave(1);
      t.leave(2);
    } finally {
      mock.timers.reset();
    }
  });

  test("someone alone has no clock: the deal waits for them", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      assert.equal(t.view().timer, null);
      mock.timers.tick(BAC_TIMING.readyMs * 3);
      assert.equal(t.view().phase, "waiting");
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("leaving mid-round: the bets still play out, then the seat frees", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const settled: { userId: number; net: number }[] = [];
      const t = newTable(settled);
      sitAndBet(t, 1, "player");
      stackShoe(t, "5", "2", "3", "K"); // Player natural 8
      t.ready(1);
      const k = seatOf(t, 1);
      t.leave(1);
      let v = t.view();
      assert.equal(v.phase, "dealing", "the round goes on");
      assert.ok(v.seats[k]?.leaving);
      assert.equal(t.players().length, 0, "not counted as at the table");
      mock.timers.tick(bacDealMs(v.coup!));
      assert.deepEqual(settled, [{ userId: 1, net: 100 }], "paid like anyone");
      mock.timers.tick(BAC_TIMING.doneMs);
      v = t.view();
      assert.equal(v.seats[k], null, "gone once the round's over");
      assert.equal(v.phase, "waiting");
    } finally {
      mock.timers.reset();
    }
  });

  test("coming back before the round's over keeps the seat", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      t.ready(1);
      t.leave(1);
      t.sit(human(1));
      playOut(t);
      const v = t.view();
      assert.equal(v.seats[seatOf(t, 1)]?.leaving, false);
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("bots bet every round; they go when the last person does", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      assert.equal(t.addBot(), null);
      t.ready(1);
      const v = t.view();
      const bot = v.seats.findIndex((s) => s?.bot);
      assert.ok(v.inRound[bot], "the bot's in");
      assert.ok(v.seats[bot]!.bets.player + v.seats[bot]!.bets.banker >= BAC_RULES.minBet);
      playOut(t);
      t.leave(1);
      assert.ok(t.view().seats.every((s) => !s));
    } finally {
      mock.timers.reset();
    }
  });

  test("a rig makes every coup come out that way", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      assert.equal(t.setRigs(1, { coup: "nope" }), "Unknown rig");
      assert.equal(t.setRigs(1, { coup: "dragon7" }), null);
      assert.deepEqual(t.rigsFor(1), { coup: "dragon7" });
      for (let i = 0; i < 3; i++) {
        assert.equal(i ? t.repeatBet(1) : t.ready(1), null);
        const coup = t.view().coup!;
        assert.equal(coup.dragon7, true);
        playOut(t);
      }
      t.leave(1);
      assert.deepEqual(t.rigsFor(1), { coup: null }, "the rig goes with whoever set it");
    } finally {
      mock.timers.reset();
    }
  });

  test("the shoe is reshuffled at the cut card, and the scoreboard starts again", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      t.ready(1);
      playOut(t);
      assert.equal(t.view().history.length, 1);
      const shoe = (t as unknown as { shoe: Card[] }).shoe;
      shoe.splice(0, shoe.length - (BAC_RULES.cutCard - 1)); // past the cut card
      assert.equal(t.view().shoeLeft, 0);
      t.repeatBet(1);
      mock.timers.tick(bacDealMs(t.view().coup!));
      const v = t.view();
      assert.equal(v.history.length, 1, "a fresh scoreboard with the new shoe");
      assert.ok(v.shoeLeft > BAC_RULES.decks * 52 - BAC_RULES.cutCard - 7);
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });
});
