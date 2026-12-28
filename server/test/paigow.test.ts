// Pai Gow table tests: seating, bots and the deal.
// Run with `npm test` from the project root.

import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import type { Server } from "socket.io";
import {
  DEALER_HAND,
  dealDurationMs,
  dealOrder,
  FORTUNE_PAYS,
  fortuneJackpot,
  PG_RULES,
  PG_TIMING,
  pgDeck,
  validSet,
  type PgCard,
} from "../../shared/paigow.js";
import {
  aceHighKind,
  aceHighPaiGow,
  aceHighSeven,
  bestPlay,
  fortuneKind,
  fouled,
  HAND_CATEGORY,
  highBeatsLow,
  houseWay,
  mainOutcome,
  rankHigh,
} from "../../shared/paigowHands.js";
import { JACKPOT_EXTRA_MS } from "../../shared/wins.js";
import { fortuneHand } from "../src/tables/fortuneHand.js";
import { PaiGowTable } from "../src/tables/paiGowTable.js";
import { BJ_TIMING } from "../src/tables/blackjackTable.js";

/** Just enough of socket.io for the table: nobody watching. */
const fakeIo = { sockets: { adapter: { rooms: new Map() }, sockets: new Map() } } as unknown as Server;

/** A table; what it pays out goes in `settled`. */
const newTable = (settled: { userId: number; net: number }[] = []) =>
  new PaiGowTable(fakeIo, "pai-gow", { onSettle: (r) => settled.push(...r), onSeatsChanged: () => {} });
/** Sit down and put a 100 bet on the main spot. */
const sitAndBet = (t: PaiGowTable, id: number) => {
  t.sit(human(id));
  assert.equal(t.addBet(id, 100), null);
};
/** Swap the dealer's cards (after the deal) for these, so the round isn't left to chance. */
const giveDealer = (t: PaiGowTable, ...codes: string[]) => {
  (t as unknown as { hands: PgCard[][] }).hands[DEALER_HAND] = C(...codes);
};
const DULL = ["Kh", "Qd", "9c", "7s", "5h", "3d", "2c"]; // king high
const ACE_HIGH = ["Ah", "Qd", "9c", "7s", "5h", "3d", "2c"];
/** End your turn with your hand set the house way. */
const setHouseWay = (t: PaiGowTable, id: number) => {
  const v = t.view(id);
  const k = v.seats.findIndex((s) => s?.userId === id);
  const { high, low } = houseWay(v.hands[k] as PgCard[]);
  return t.setHand(id, high, low);
};
const human = (id: number, username = `P${id}`) => ({ id, username });
const cardKey = (c: unknown) => JSON.stringify(c);

describe("Pai Gow deck", () => {
  test("53 different cards, joker included", () => {
    const deck = pgDeck();
    assert.equal(deck.length, 53);
    assert.equal(new Set(deck.map(cardKey)).size, 53);
    assert.ok(deck.includes("joker"));
  });
});

describe("Pai Gow seating", () => {
  test("people and bots alike take the open seat nearest the middle", () => {
    const t = newTable();
    t.sit(human(1));
    t.sit(human(2));
    for (let i = 0; i < 4; i++) assert.equal(t.addBot(), null);
    const seats = t.view(1).seats;
    // Middle-left (3), middle-right (2), left (4), right (1), far left (5), far right (0).
    assert.equal(seats[3]?.userId, 1);
    assert.equal(seats[2]?.userId, 2);
    const botOrder = [4, 1, 5, 0].map((i) => seats[i]?.username);
    assert.deepEqual(botOrder, ["Bot1", "Bot2", "Bot3", "Bot4"]);
    assert.equal(t.addBot(), "The table is full");
    t.leave(1); // stops the table's round timers
    t.leave(2);
  });

  test("removing a bot takes the newest; bots leave with the last person", () => {
    const t = newTable();
    t.sit(human(1));
    t.addBot();
    t.addBot();
    t.removeBot();
    assert.deepEqual(
      t.view(1).seats.flatMap((s) => (s?.bot ? [s.username] : [])),
      ["Bot1"],
    );
    t.leave(1);
    assert.equal(t.players().length, 0);
  });
});

describe("Pai Gow deal order", () => {
  test("1 is the far left seat, on round to the right, 7 is the dealer", () => {
    assert.deepEqual(dealOrder(1), [5, 4, 3, 2, 1, 0, DEALER_HAND]);
    assert.deepEqual(dealOrder(3), [3, 2, 1, 0, DEALER_HAND, 5, 4]);
    assert.deepEqual(dealOrder(7), [DEALER_HAND, 5, 4, 3, 2, 1, 0]);
  });
});

describe("Pai Gow sets", () => {
  test("a set must be 5 high and 2 low, each card once", () => {
    assert.ok(validSet([0, 1, 2, 3, 4], [5, 6]));
    assert.ok(!validSet([0, 1, 2, 3], [4, 5, 6]));
    assert.ok(!validSet([0, 1, 2, 3, 4], [4, 6]));
    assert.ok(!validSet([0, 1, 2, 3, 4], [5, 7]));
  });

});

/** Cards from short codes: "8h", "Ks", "10d", "JK" (the joker). */
const C = (...codes: string[]): PgCard[] =>
  codes.map((c) => {
    if (c === "JK") return "joker";
    const suit = ({ c: "clubs", d: "diamonds", h: "hearts", s: "spades" } as const)[c.slice(-1) as "c" | "d" | "h" | "s"];
    return { rank: c.slice(0, -1) as Exclude<PgCard, "joker">["rank"], suit };
  });
const codeOf = (c: PgCard) => (c === "joker" ? "JK" : c.rank + c.suit[0]);
/** The house way, as card codes: [high hand, low hand], each in laid-out order. */
const hw = (...codes: string[]) => {
  const cards = C(...codes);
  const { high, low } = houseWay(cards);
  return [high.map((i) => codeOf(cards[i])), low.map((i) => codeOf(cards[i]))];
};

describe("Pai Gow hand ranking", () => {
  test("the joker is an ace, or finishes a straight or flush", () => {
    assert.equal(rankHigh(C("JK", "Ah", "3c", "7d", "9s")).category, HAND_CATEGORY.pair);
    assert.equal(rankHigh(C("JK", "5h", "6c", "7d", "8s")).category, HAND_CATEGORY.straight);
    assert.equal(rankHigh(C("JK", "2h", "6h", "9h", "Kh")).category, HAND_CATEGORY.flush);
    // Not a wild card otherwise: joker + a pair of kings is just the kings (and an ace).
    assert.equal(rankHigh(C("JK", "Kh", "Kc", "3d", "8s")).category, HAND_CATEGORY.pair);
    assert.equal(rankHigh(C("JK", "Ah", "Ac", "Ad", "As")).category, HAND_CATEGORY.fiveAces);
  });
});

describe("The house way", () => {
  test("one pair: the pair high, the next two highest cards low, made hand laid out first", () => {
    assert.deepEqual(hw("9c", "8h", "Ad", "3s", "8s", "Kc", "5d"), [["8h", "8s", "9c", "5d", "3s"], ["Ad", "Kc"]]);
  });

  test("no pair: the highest card high, the next two low", () => {
    assert.deepEqual(hw("2c", "Ah", "Jd", "9s", "7c", "4d", "Qh"), [["Ah", "9s", "7c", "4d", "2c"], ["Qh", "Jd"]]);
  });

  test("two pair: big pairs split, small pairs stay together with an ace to play low", () => {
    // Jacks and fours: split, the jacks high.
    assert.deepEqual(hw("Jc", "Jh", "4d", "4s", "9c", "7d", "2h"), [["Jc", "Jh", "9c", "7d", "2h"], ["4d", "4s"]]);
    // Fives and threes with an ace: together, the ace low.
    assert.deepEqual(hw("5c", "5h", "3d", "3s", "Ac", "9d", "2h"), [["5c", "5h", "3d", "3s", "2h"], ["Ac", "9d"]]);
  });

  test("three aces: a pair of aces high, the other ace low", () => {
    const [high, low] = hw("Ac", "Ah", "Ad", "9s", "7c", "4d", "2h");
    assert.deepEqual(high.slice(0, 2).map((c) => c[0]), ["A", "A"]);
    assert.deepEqual(low, ["Ad", "9s"]);
  });

  test("full house: the pair goes low", () => {
    assert.deepEqual(hw("Qc", "Qh", "Qd", "6s", "6c", "9d", "2h"), [["Qc", "Qh", "Qd", "9d", "2h"], ["6s", "6c"]]);
  });

  test("a straight plays high, keeping the best low hand", () => {
    const [high, low] = hw("4c", "5h", "6d", "7s", "8c", "Kd", "Ah");
    assert.deepEqual(high, ["4c", "5h", "6d", "7s", "8c"]);
    assert.deepEqual(low, ["Ah", "Kd"]);
  });

  test("the high hand always beats the low hand", () => {
    for (let n = 0; n < 300; n++) {
      const deck = pgDeck().sort(() => Math.random() - 0.5).slice(0, 7);
      const { high, low } = houseWay(deck);
      assert.equal(high.length, 5);
      assert.equal(low.length, 2);
      assert.equal(new Set([...high, ...low]).size, 7);
      assert.ok(highBeatsLow(high.map((i) => deck[i]), low.map((i) => deck[i])), JSON.stringify(deck));
    }
  });
});

describe("Pai Gow round", () => {
  test("readying up deals 7 stacks of 7 from one deck, players set, then goes again", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      t.addBot();
      assert.equal(t.view(1).phase, "waiting");

      assert.equal(t.ready(1), null);
      const v = t.view(1);
      assert.equal(v.phase, "dealing");
      assert.ok(v.start! >= 1 && v.start! <= 7);
      // Every seat is dealt a stack, taken or not, plus the dealer.
      for (const h of v.hands) assert.equal(h.length, 7);
      assert.equal(v.dealer.length, 7);
      // You see your own cards; everyone else's (bots and open seats) are face down.
      assert.ok(v.hands[3].every((c) => c !== null));
      for (let i = 0; i < PG_RULES.seats; i++) if (i !== 3) assert.ok(v.hands[i].every((c) => c === null));
      // A spectator sees no one's cards but the dealer's.
      assert.ok(t.view(999).hands.every((h) => h.every((c) => c === null)));
      assert.equal(new Set([...v.hands[3], ...v.dealer].map(cardKey)).size, 14);

      // Setting: open seats' stacks are gone; you can't set until now.
      mock.timers.tick(dealDurationMs());
      const s = t.view(1);
      assert.equal(s.phase, "setting");
      assert.deepEqual(s.inRound, [false, false, true, true, false, false]);
      assert.deepEqual(s.hands[1], []);
      assert.equal(t.setHand(1, [0, 1, 2, 3], [4, 5, 6]), "Put 5 cards in your high hand and 2 in your low hand");

      // A couple of seconds in, the dealer lays out their hand, face up for everyone.
      assert.equal(s.dealerSet, null);
      mock.timers.tick(PG_TIMING.dealerSetMs);
      const ds = t.view(999).dealerSet!;
      assert.equal(ds.high.length, 5);
      assert.equal(ds.low.length, 2);
      assert.deepEqual(new Set([...ds.high, ...ds.low]), new Set(v.dealer));

      // The bot sets its own; once you end your turn the round's done.
      mock.timers.tick(PG_TIMING.botSetMs * 1.5);
      assert.ok(t.view(1).sets[2], "the bot has set");
      assert.ok(t.view(999).sets[2]!.high.every((c) => c !== null), "bots set face up");
      assert.equal(t.view(1).phase, "setting");
      const hw = houseWay(v.hands[3] as PgCard[]);
      assert.equal(t.setHand(1, hw.high, hw.low), null);
      const d = t.view(1);
      assert.equal(d.phase, "done");
      assert.deepEqual(d.sets[3]!.low, hw.low.map((i) => v.hands[3][i]));
      // Once the round's over, everyone's hand is turned up.
      assert.ok(t.view(999).sets[3]!.high.every((c) => c !== null));

      mock.timers.tick(PG_TIMING.doneMs + JACKPOT_EXTRA_MS); // longer if the bot hit a big side bet
      const next = t.view(1);
      assert.equal(next.phase, "waiting");
      assert.deepEqual(next.dealer, []);
      assert.equal(next.dealerSet, null);
      assert.equal(next.seats[3]!.ready, false, "everyone readies up afresh");
      assert.equal(next.seats[2]!.ready, true, "bots are always ready");
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("anyone who runs out of time has their hand set for them", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      sitAndBet(t, 2);
      assert.ok(t.view(1).timer, "the ready-up timer is running");
      mock.timers.tick(PG_TIMING.readyMs);
      mock.timers.tick(dealDurationMs());
      assert.equal(t.view(1).phase, "setting");
      assert.equal(setHouseWay(t, 2), null);
      mock.timers.tick(PG_TIMING.settingMs);
      const v = t.view(1);
      assert.equal(v.phase, "done");
      assert.equal(v.sets[3]!.high.length, 5);
      mock.timers.tick(PG_TIMING.doneMs);
      assert.ok(t.view(1).timer, "the ready-up timer is running again");
      t.leave(1);
      t.leave(2);
    } finally {
      mock.timers.reset();
    }
  });

  test("someone alone (bots aside) has no clock on readying up or setting", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      t.addBot();
      assert.equal(t.view(1).timer, null);
      mock.timers.tick(PG_TIMING.readyMs * 10);
      assert.equal(t.view(1).phase, "waiting");

      t.ready(1);
      mock.timers.tick(dealDurationMs());
      assert.equal(t.view(1).phase, "setting");
      assert.equal(t.view(1).timer, null);
      mock.timers.tick(PG_TIMING.settingMs * 10);
      assert.equal(t.view(1).phase, "setting");
      assert.equal(t.view(1).sets[3], null, "nothing's set for you");
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("the ready-up clock stops once everyone else leaves; the setting clock runs for someone who walked out", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      sitAndBet(t, 2);
      assert.ok(t.view(1).timer);
      t.leave(2);
      assert.equal(t.view(1).timer, null, "no ready-up clock");

      sitAndBet(t, 2);
      t.ready(1);
      t.ready(2);
      mock.timers.tick(dealDurationMs());
      assert.equal(t.view(1).phase, "setting");
      assert.ok(t.view(1).timer);
      assert.equal(setHouseWay(t, 1), null);
      t.leave(2);
      assert.ok(t.view(1).timer, "player 2's hand waits for them till time's up");
      mock.timers.tick(PG_TIMING.settingMs);
      assert.equal(t.view(1).phase, "done");
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("surrendering ends your turn, and you can't set after", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      sitAndBet(t, 2);
      assert.equal(t.surrender(1), "You can only surrender while setting your hand");
      mock.timers.tick(PG_TIMING.readyMs);
      mock.timers.tick(dealDurationMs());
      giveDealer(t, ...DULL);
      assert.equal(t.surrender(1), null);
      assert.deepEqual(t.view(2).surrendered.slice(2, 4), [false, true]);
      assert.equal(t.setHand(1, [0, 1, 2, 3, 4], [5, 6]), "You've already ended your turn");
      assert.equal(t.view(1).phase, "setting", "still waiting on player 2");
      assert.equal(setHouseWay(t, 2), null);
      assert.equal(t.view(1).phase, "done");
      assert.equal(t.view(1).sets[3], null, "a surrendered hand isn't set for them");
      t.leave(1);
      t.leave(2);
    } finally {
      mock.timers.reset();
    }
  });

  test("the cards go out as soon as everyone seated has readied up", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      sitAndBet(t, 2);
      t.addBot();
      assert.equal(t.ready(1), null);
      assert.equal(t.view(1).phase, "waiting", "still waiting on player 2");
      assert.equal(t.ready(2), null);
      assert.equal(t.view(1).phase, "dealing");
      assert.equal(t.ready(1), "The round's already under way");
      t.leave(1);
      t.leave(2);
    } finally {
      mock.timers.reset();
    }
  });

  test("when the one holding things up leaves, the deal goes ahead", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      sitAndBet(t, 2);
      t.ready(1);
      t.leave(2);
      assert.equal(t.view(1).phase, "dealing");
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("players can move to an open seat between rounds, not during one", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      t.addBot(); // seat 2
      assert.equal(t.moveSeat(1, 2), "That seat's taken");
      assert.equal(t.moveSeat(1, 9), "There's no such seat");
      assert.equal(t.moveSeat(1, 4), null);
      const seats = t.view(1).seats;
      assert.equal(seats[3], null);
      assert.equal(seats[4]?.userId, 1);
      t.ready(1);
      assert.equal(t.moveSeat(1, 5), "You can change seats between rounds");
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("bots alone don't get dealt to", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      t.addBot();
      assert.equal(t.view().timer, null);
      mock.timers.tick(PG_TIMING.readyMs * 2);
      assert.equal(t.view().phase, "waiting");
    } finally {
      mock.timers.reset();
    }
  });
});

/** Hands from codes: 5 high, then 2 low. */
const H = (high: string[], low: string[]) => ({ high: C(...high), low: C(...low) });

describe("Pai Gow against the dealer", () => {
  const dealer = H(["Kh", "9d", "7h", "5s", "3c"], ["As", "Kc"]);

  test("win both to win, one each pushes, lose both loses", () => {
    assert.equal(mainOutcome(H(["8c", "8h", "4s", "3d", "2h"], ["Ad", "Kd"]), dealer).outcome, "push"); // AK copies AK
    assert.equal(mainOutcome(H(["8c", "8h", "Jd", "3d", "2h"], ["4s", "4d"]), dealer).outcome, "win");
    assert.equal(mainOutcome(H(["Qc", "Jh", "4s", "3d", "2h"], ["8d", "6d"]), dealer).outcome, "lose");
  });

  test("copies go to the dealer", () => {
    const r = mainOutcome(H(["Kd", "9c", "7s", "5h", "3d"], ["2c", "2d"]), dealer);
    assert.equal(r.high, false, "a K-9-7-5-3 tie is the dealer's");
    assert.equal(r.low, true);
    assert.equal(r.outcome, "push");
  });

  test("the dealer's ace-high pai gow pushes everything", () => {
    const aceHigh = H(["Ah", "9d", "7c", "5s", "3h"], ["Kc", "Qd"]);
    assert.ok(aceHighPaiGow(aceHigh));
    assert.ok(aceHighPaiGow(H(["JK", "9d", "7c", "5s", "3h"], ["Kc", "Qd"])), "the joker plays the ace");
    assert.ok(!aceHighPaiGow(H(["Ah", "Ad", "7c", "5s", "3h"], ["Kc", "Qd"])));
    assert.equal(mainOutcome(H(["Qc", "Qh", "Qs", "3d", "2h"], ["Ad", "Ac"]), aceHigh).outcome, "push");
  });

  test("a low hand that outranks the high hand is a foul", () => {
    assert.ok(fouled(H(["Ad", "Kd", "9s", "3s", "2h"], ["4c", "4h"])));
    assert.ok(!fouled(H(["8c", "8h", "Ad", "Kd", "2h"], ["4s", "4d"])));
  });

  test("the best play finds a win the house way misses", () => {
    // Eights and fours with an ace: the house way keeps them together (A-K low copies
    // the dealer's, a push). Splitting the pairs wins both.
    const cards = C("8c", "8h", "4s", "4d", "Ad", "Kd", "2h");
    const best = bestPlay(cards, dealer);
    assert.equal(best.outcome, "win");
    assert.equal(best.houseWay, false);
    assert.deepEqual(best.split.low.map((i) => codeOf(cards[i])).sort(), ["4d", "4s"]);
  });

  test("the best play is the house way when that does as well as anything", () => {
    const cards = C("Qc", "Qh", "Qs", "Qd", "Ac", "Ah", "2c");
    const best = bestPlay(cards, dealer);
    assert.equal(best.outcome, "win");
    assert.equal(best.houseWay, true);
  });

  test("never a foul, and never worse than the house way", () => {
    for (let n = 0; n < 200; n++) {
      const deck = pgDeck().sort(() => Math.random() - 0.5);
      const mine = deck.slice(0, 7);
      const d = houseWay(deck.slice(7, 14));
      const dh = { high: d.high.map((i) => deck[7 + i]), low: d.low.map((i) => deck[7 + i]) };
      const best = bestPlay(mine, dh);
      const pick = (s: { high: number[]; low: number[] }) => ({ high: s.high.map((i) => mine[i]), low: s.low.map((i) => mine[i]) });
      assert.ok(!fouled(pick(best.split)));
      const score = { win: 2, push: 1, lose: 0 };
      assert.ok(score[best.outcome] >= score[mainOutcome(pick(houseWay(mine)), dh).outcome]);
    }
  });
});

describe("Pai Gow betting", () => {
  test("you can't ready up without a bet; bets stay between the limits", () => {
    const t = newTable();
    t.sit(human(1));
    t.sit(human(2));
    assert.match(t.ready(1)!, /Minimum bet/);
    assert.equal(t.addBet(1, 4000), null);
    assert.equal(t.addBet(1, 5000), null);
    assert.equal(t.view(1).seats[3]!.bets.main, PG_RULES.maxBet);
    assert.match(t.addBet(1, 10)!, /Max bet/);
    assert.equal(t.clearBet(1), null);
    assert.equal(t.view(1).seats[3]!.bets.main, 0);
    t.leave(1);
    t.leave(2);
  });

  test("when time's up, only those who've bet are dealt in", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      t.sit(human(2)); // no bet
      mock.timers.tick(PG_TIMING.readyMs);
      const v = t.view(1);
      assert.equal(v.phase, "dealing");
      assert.deepEqual(v.inRound, [false, false, false, true, false, false]);
      t.leave(1);
      t.leave(2);
    } finally {
      mock.timers.reset();
    }
  });

  test("the round settles every hand against the dealer's; Repeat bets it again", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const settled: { userId: number; net: number }[] = [];
      const t = newTable(settled);
      sitAndBet(t, 1);
      t.addBot();
      t.ready(1);
      mock.timers.tick(dealDurationMs());
      mock.timers.tick(PG_TIMING.dealerSetMs);
      assert.equal(setHouseWay(t, 1), null);
      mock.timers.tick(PG_TIMING.botSetMs * 1.5);
      const v = t.view(1);
      assert.equal(v.phase, "done");
      const r = v.results[3]!;
      const dealer = v.dealerSet!;
      const expected = mainOutcome({ high: v.sets[3]!.high as PgCard[], low: v.sets[3]!.low as PgCard[] }, dealer);
      assert.equal(r.outcome, expected.outcome);
      assert.equal(r.net, { win: 100, push: 0, lose: -100 }[expected.outcome]);
      assert.deepEqual(settled.find((x) => x.userId === 1), { userId: 1, net: r.net });
      assert.ok(v.results[2], "the bot's settled too");

      mock.timers.tick(PG_TIMING.doneMs + JACKPOT_EXTRA_MS); // longer if the bot hit a big side bet
      assert.equal(t.view(1).seats[3]!.bets.main, 0, "bets come off between rounds");
      assert.equal(t.repeatBet(1), null);
      assert.equal(t.view(1).seats[3]!.bets.main, 100);
      assert.equal(t.view(1).phase, "dealing", "repeating deals too, as at blackjack");
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("surrendering loses half the bet; walking out mid-round doesn't save it", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const settled: { userId: number; net: number }[] = [];
      const t = newTable(settled);
      sitAndBet(t, 1);
      sitAndBet(t, 2);
      t.ready(1);
      t.ready(2);
      mock.timers.tick(dealDurationMs());
      giveDealer(t, ...DULL);
      assert.equal(t.surrender(1), null);
      t.leave(2);
<<<<<<< HEAD
      assert.equal(t.view(1).phase, "setting", "player 2's hand is still played");
      assert.equal(settled.length, 0);
      mock.timers.tick(BJ_TIMING.leftAloneMs);
      assert.equal(t.view(1).phase, "done");
      assert.equal(settled.filter((x) => x.userId === 2).length, 1, "player 2 settled with everyone");
=======
      assert.equal(settled.length, 0, "player 2's hand stays in, in case they come back");
      assert.ok(t.view(1).seats[2], "their seat's kept");
      mock.timers.tick(PG_TIMING.settingMs);
      const v = t.view(1);
      assert.equal(v.phase, "done");
      assert.equal(v.sets[2]!.high.length, 5, "set the house way at the last moment");
>>>>>>> 586321c27c1844b0ac5421716cf87954fb374f1f
      assert.deepEqual(settled.find((x) => x.userId === 1), { userId: 1, net: -50 });
      assert.equal(settled.filter((x) => x.userId === 2).length, 1, "player 2 settled like anyone");
      mock.timers.tick(PG_TIMING.doneMs + JACKPOT_EXTRA_MS);
      assert.equal(t.view(1).seats[2], null, "and gone once the round's over");
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

<<<<<<< HEAD
  test("someone who leaves alone has their hand played the hint's way after a short wait", () => {
=======
  test("walking out alone mid-round: the hand plays out when time's up, unless they come back", () => {
>>>>>>> 586321c27c1844b0ac5421716cf87954fb374f1f
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const settled: { userId: number; net: number }[] = [];
      const t = newTable(settled);
      sitAndBet(t, 1);
<<<<<<< HEAD
      t.ready(1);
      mock.timers.tick(dealDurationMs());
      giveDealer(t, ...DULL);
      const cards = t.view(1).hands[3] as PgCard[];
      t.leave(1);
      let v = t.view();
      assert.equal(v.phase, "setting");
      assert.ok(v.seats[3]?.leaving, "still seated, marked as left");
      assert.equal(t.players().length, 0, "not counted as at the table");
      mock.timers.tick(BJ_TIMING.leftAloneMs - 1);
      assert.equal(t.view().sets[3], null, "not yet");
      mock.timers.tick(1);
      v = t.view(1);
      assert.equal(v.phase, "done");
      const best = bestPlay(cards, { high: v.dealerSet!.high, low: v.dealerSet!.low });
      assert.deepEqual(v.sets[3]!.high, best.split.high.map((i) => cards[i]), "set as the hint would");
      assert.equal(settled.filter((x) => x.userId === 1).length, 1);
      mock.timers.tick(PG_TIMING.doneMs + JACKPOT_EXTRA_MS);
      v = t.view();
      assert.equal(v.phase, "waiting");
      assert.equal(v.seats[3], null, "the seat frees after the round");
    } finally {
      mock.timers.reset();
    }
  });

  test("with others still playing, someone who leaves waits for the setting clock", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      sitAndBet(t, 2);
      sitAndBet(t, 3);
      t.ready(1);
      t.ready(2);
      t.ready(3);
      mock.timers.tick(dealDurationMs());
      const k = t.view(2).seats.findIndex((s) => s?.userId === 2);
      t.leave(2);
      assert.ok(t.view(1).timer, "the clock keeps running for those still here");
      mock.timers.tick(BJ_TIMING.leftAloneMs);
      assert.equal(t.view(1).sets[k], null, "no short wait while others have a clock");
      mock.timers.tick(PG_TIMING.settingMs - BJ_TIMING.leftAloneMs);
      const v = t.view(1);
      assert.equal(v.phase, "done");
      assert.ok(v.sets[k], "set once the clock ran out");
      for (const id of [1, 3]) t.leave(id);
    } finally {
      mock.timers.reset();
    }
  });

  test("a big hand still pays Envy after its player has left", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      assert.equal(t.addBet(1, 10, "fortuneBonus"), null);
      sitAndBet(t, 2);
      t.ready(1);
      t.ready(2);
      mock.timers.tick(dealDurationMs());
      giveDealer(t, ...DULL);
      const k = t.view(2).seats.findIndex((s) => s?.userId === 2);
      (t as unknown as { hands: PgCard[][] }).hands[k] = C("Ah", "Ad", "Ac", "As", "Kh", "Qd", "2c"); // four of a kind
      t.leave(2);
      assert.equal(setHouseWay(t, 1), null);
      mock.timers.tick(BJ_TIMING.leftAloneMs);
      const r = t.view(1).results[3]!;
      assert.deepEqual(r.envy, [{ username: "P2", kind: "fourOfAKind", won: FORTUNE_PAYS.fourOfAKind.envy }]);
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("coming back before your hand's played gives it back to you", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      t.ready(1);
      mock.timers.tick(dealDurationMs());
      t.leave(1);
      t.sit(human(1));
      assert.equal(t.view(1).seats[3]?.leaving, false);
      mock.timers.tick(BJ_TIMING.leftAloneMs * 2);
      assert.equal(t.view(1).sets[3], null, "nothing's set for you");
      assert.equal(setHouseWay(t, 1), null);
      t.leave(1);
=======
      t.addBet(1, 10, "fortuneBonus");
      t.ready(1);
      mock.timers.tick(dealDurationMs());
      assert.equal(t.view(1).timer, null, "alone: no clock");
      t.leave(1);
      assert.ok(t.view(1).timer, "walked out: the clock runs");
      t.sit(human(1));
      mock.timers.tick(PG_TIMING.settingMs);
      assert.equal(t.view(1).phase, "done", "the clock still ran out");
      assert.equal(settled.length, 1);
      mock.timers.tick(PG_TIMING.doneMs + JACKPOT_EXTRA_MS);
      assert.ok(t.view(1).seats[3], "came back, so they keep their seat");

      sitAndBet(t, 1);
      t.ready(1);
      mock.timers.tick(dealDurationMs());
      t.leave(1);
      mock.timers.tick(PG_TIMING.settingMs);
      assert.equal(settled.length, 2, "played out without them");
      mock.timers.tick(PG_TIMING.doneMs + JACKPOT_EXTRA_MS);
      assert.equal(t.view(1).seats[3], null, "then they're gone");
>>>>>>> 586321c27c1844b0ac5421716cf87954fb374f1f
    } finally {
      mock.timers.reset();
    }
  });

  test("a foul isn't allowed", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      t.ready(1);
      mock.timers.tick(dealDurationMs());
      const cards = t.view(1).hands[3] as PgCard[];
      // Some split of these seven fouls (the two highest low, unless they're the only pair...).
      const split = [...Array(21).keys()]
        .map((n) => {
          const pairs: [number, number][] = [];
          for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) pairs.push([a, b]);
          const low = pairs[n];
          return { high: [0, 1, 2, 3, 4, 5, 6].filter((i) => !low.includes(i)), low };
        })
        .find((s) => fouled({ high: s.high.map((i) => cards[i]), low: s.low.map((i) => cards[i]) }));
      if (split) assert.match(t.setHand(1, split.high, split.low)!, /has to beat/);
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });
});

describe("Pai Gow ace high", () => {
  const dealer = C(...ACE_HIGH);
  const dealerJoker = C("JK", "Qd", "9c", "7s", "5h", "3d", "2c");
  const pair = C("8c", "8h", "Ks", "Jd", "6s", "4h", "2d");

  test("ace high is seven cards with nothing made and an ace (or the joker) on top", () => {
    assert.ok(aceHighSeven(dealer));
    assert.ok(aceHighSeven(dealerJoker));
    assert.ok(!aceHighSeven(C(...DULL)), "king high");
    assert.ok(!aceHighSeven(pair));
    assert.ok(!aceHighSeven(C("Ah", "Kd", "Qc", "Js", "10h", "3d", "2c")), "a straight");
    assert.ok(!aceHighSeven(C("Ah", "Qh", "9h", "7h", "5h", "3d", "2c")), "a flush");
    assert.ok(!aceHighSeven(C("JK", "8h", "7d", "6c", "5s", "3d", "2c")), "the joker fills a straight");
  });

  test("the Ace High bet: dealer alone, dealer with the joker, or both hands", () => {
    assert.equal(aceHighKind(dealer, pair), "dealer");
    assert.equal(aceHighKind(dealerJoker, pair), "dealerJoker");
    const mine = C("As", "Kd", "10c", "8s", "6h", "4d", "3c");
    const mineJoker = C("JK", "Kd", "10c", "8s", "6h", "4d", "3c");
    assert.equal(aceHighKind(dealer, mine), "both");
    assert.equal(aceHighKind(dealerJoker, mine), "both", "whoever has the joker");
    assert.equal(aceHighKind(dealer, mineJoker), "both");
    assert.equal(aceHighKind(C(...DULL), mine), null, "the player's alone wins nothing");
  });

  /** A table with player 1 (seat 3) at the setting stage, 100 on the main bet and 10 on Ace High. */
  const atSetting = (settled: { userId: number; net: number }[]) => {
    const t = newTable(settled);
    sitAndBet(t, 1);
    assert.equal(t.addBet(1, 10, "aceHigh"), null);
    t.ready(1);
    mock.timers.tick(dealDurationMs());
    (t as unknown as { hands: PgCard[][] }).hands[3] = pair;
    return t;
  };

  test("everyone pushes, can't surrender, and can end their turn without setting; Ace High still pays", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const settled: { userId: number; net: number }[] = [];
      const t = atSetting(settled);
      giveDealer(t, ...ACE_HIGH);
      assert.match(t.surrender(1)!, /ace high/);
      assert.match(t.setHand(1, [], [])!, /Put 5 cards/, "not until the dealer's shown it");
      mock.timers.tick(PG_TIMING.dealerSetMs);
      assert.equal(t.setHand(1, [], []), null);
      const v = t.view(1);
      assert.equal(v.phase, "done");
      const r = v.results[3]!;
      assert.equal(r.outcome, "push");
      assert.equal(r.mainNet, 0);
      assert.deepEqual(r.aceHigh, { bet: 10, kind: "dealer", net: 50 });
      assert.deepEqual(settled, [{ userId: 1, net: 50 }]);
      mock.timers.tick(PG_TIMING.doneMs);
      t.repeatBet(1);
      assert.equal(t.view(1).seats[3]!.bets.aceHigh, 10);
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("with no ace high the side bet loses, and a hand still has to be set", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const settled: { userId: number; net: number }[] = [];
      const t = atSetting(settled);
      giveDealer(t, ...DULL);
      mock.timers.tick(PG_TIMING.dealerSetMs);
      assert.match(t.setHand(1, [], [])!, /Put 5 cards/);
      assert.equal(setHouseWay(t, 1), null);
      const r = t.view(1).results[3]!;
      assert.equal(r.aceHigh!.net, -10);
      assert.equal(r.net, r.mainNet - 10);
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("right-clicking a spot takes back the last chip placed there", () => {
    const t = newTable();
    sitAndBet(t, 1);
    t.addBet(1, 10);
    t.addBet(1, 500, "fortuneBonus");
    assert.equal(t.undoBet(1, "main"), null);
    assert.deepEqual(t.view(1).seats[3]!.bets, { aceHigh: 0, main: 100, fortuneBonus: 500 });
    assert.match(t.undoBet(1, "aceHigh")!, /Nothing/);
    t.clearBet(1);
    assert.match(t.undoBet(1, "main")!, /Nothing/);
    t.addBet(1, 10, "aceHigh");
    assert.match(t.ready(1)!, /Side bets need a main bet/);
    t.leave(1);
  });

  test("the side bet has its own limit", () => {
    const t = newTable();
    sitAndBet(t, 1);
    assert.equal(t.addBet(1, 5000, "aceHigh"), null);
    assert.equal(t.view(1).seats[3]!.bets.aceHigh, PG_RULES.sideBetMax);
    assert.match(t.addBet(1, 10, "aceHigh")!, /Max side bet/);
    assert.equal(t.addBet(1, 10, "nope"), "Invalid bet spot");
    t.leave(1);
  });

  test("the admin rig deals each kind, and goes when the admin leaves", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      for (const kind of ["dealer", "dealerJoker", "both"] as const) {
        const t = newTable();
        sitAndBet(t, 1);
        sitAndBet(t, 2);
        assert.equal(t.setRigs(1, { aceHigh: kind }), null);
        t.ready(1);
        t.ready(2);
        const v = t.view(1);
        assert.ok(aceHighSeven(v.dealer), kind);
        if (kind === "both") assert.equal(aceHighKind(v.dealer, v.hands[3] as PgCard[]), "both");
        else assert.equal(v.dealer.includes("joker"), kind === "dealerJoker");
        t.leave(1);
        mock.timers.tick(dealDurationMs());
        mock.timers.tick(PG_TIMING.settingMs);
        mock.timers.tick(PG_TIMING.doneMs + JACKPOT_EXTRA_MS);
        assert.deepEqual(t.rigsFor(2), { aceHigh: null, fortune: null });
        t.leave(2);
        mock.timers.reset();
        mock.timers.enable({ apis: ["setTimeout", "Date"] });
      }
      assert.equal(newTable().setRigs(1, { aceHigh: "toString" }), "Unknown ace high rig");
    } finally {
      mock.timers.reset();
    }
  });
});

describe("Fortune Bonus", () => {
  test("wins on the best paying hand anywhere in the seven cards", () => {
    const kind = (text: string) => fortuneKind(C(...text.split(" ")));
    assert.equal(kind("3h 4h 5h 6h 7h 8h 9h"), "sevenCardStraightFlush");
    assert.equal(kind("Ah 2h 3h 4h 5h 6h 7h"), "sevenCardStraightFlush", "ace low");
    assert.equal(kind("8h 9h 10h Jh Qh Kh Ah"), "sevenCardStraightFlush", "ace high");
    assert.equal(kind("3h 4h JK 6h 7h 8h 9h"), "sevenCardStraightFlushJoker", "joker in a gap");
    assert.equal(kind("JK 4h 5h 6h 7h 8h 9h"), "sevenCardStraightFlushJoker", "joker on the end");
    assert.equal(kind("10s Js Qs Ks As Kd Qd"), "royalFlushRoyalMatch");
    assert.equal(kind("10s Js Qs Ks JK Kd Qd"), "royalFlushRoyalMatch", "the joker in the royal");
    assert.equal(kind("10s Js Qs Ks As Kd Qh"), "royalFlush", "the king and queen have to be suited");
    assert.equal(kind("As Ah Ad Ac JK 2c 7d"), "fiveAces");
    assert.equal(kind("10s Js Qs Ks As 2d 7h"), "royalFlush");
    assert.equal(kind("3h 4h 5h 6h 7h 8h Kd"), "straightFlush", "six of them isn't seven");
    assert.equal(kind("3h 4h 5h 6h 7h 10h Kh"), "straightFlush", "all one suit, but not all in a row");
    assert.equal(kind("As Ah Ad JK 3c 7d 9h"), "fourOfAKind", "the joker's an ace");
    assert.equal(kind("8s 8h 8d 8c 3c 3d 3h"), "fourOfAKind");
    assert.equal(kind("8s 8h 8d 3c 3d 3h Kd"), "fullHouse");
    assert.equal(kind("2s 5s 9s Js Ks 8d 3c"), "flush");
    assert.equal(kind("8s 8h 8d 5c 6d 7h 9c"), "threeOfAKind", "which pays more than the straight");
    assert.equal(kind("5c 6d 7h 8s 9c Kd Kh"), "straight");
    assert.equal(kind("8s 8h 3d 3c Kd Kh 2c"), null, "three pair");
    assert.equal(kind("JK 8h 9d 2c 3s Kd 4h"), null);
  });

  test("pays the felt's odds, and envy to the others who bet it, for anyone's hand but their own", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const settled: { userId: number; net: number }[] = [];
      const t = newTable(settled);
      for (const id of [1, 2, 3]) sitAndBet(t, id);
      t.addBet(1, 10, "fortuneBonus");
      t.addBet(2, 20, "fortuneBonus"); // 3 doesn't bet it
      for (const id of [1, 2, 3]) t.ready(id);
      mock.timers.tick(dealDurationMs());
      giveDealer(t, ...ACE_HIGH); // everyone pushes the main bet, and the dealer's hand pays no envy
      const seat = (id: number) => t.view(id).seats.findIndex((s) => s?.userId === id);
      const hands = (t as unknown as { hands: PgCard[][] }).hands;
      hands[seat(1)] = C("8s", "8h", "8d", "8c", "Kd", "Qh", "2s"); // four of a kind
      hands[seat(2)] = C("3s", "3h", "Jd", "10c", "6d", "5h", "2d"); // nothing
      hands[seat(3)] = C("3c", "4c", "5c", "6c", "7c", "Ks", "Jh"); // a straight flush
      mock.timers.tick(PG_TIMING.dealerSetMs);
      for (const id of [1, 2, 3]) assert.equal(t.setHand(id, [], []), null);
      const r = (id: number) => t.view(id).results[seat(id)]!;
      assert.deepEqual(r(1).fortune, { bet: 10, kind: "fourOfAKind", net: 250 });
      assert.deepEqual(r(1).envy, [{ username: "P3", kind: "straightFlush", won: 20 }], "not for their own");
      assert.deepEqual(r(2).fortune, { bet: 20, kind: null, net: -20 });
      assert.equal(r(2).envy.length, 2, "both the others' hands pay");
      assert.equal(r(3).fortune, null);
      assert.deepEqual(r(3).envy, [], "no bet, no envy");
      const net = Object.fromEntries(settled.map((s) => [s.userId, s.net]));
      assert.deepEqual(net, { 1: 270, 2: 5, 3: 0 });
      for (const id of [1, 2, 3]) t.leave(id);
    } finally {
      mock.timers.reset();
    }
  });

  test("bots bet on the side bets now and then", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const seen = { aceHigh: new Set<number>(), fortuneBonus: new Set<number>() };
      for (let n = 0; n < 40; n++) {
        const t = newTable();
        sitAndBet(t, 1);
        for (let i = 0; i < 5; i++) t.addBot();
        t.ready(1);
        for (const s of t.view(1).seats) {
          if (!s!.bot) continue;
          assert.equal(s!.bets.main, 100);
          seen.aceHigh.add(s!.bets.aceHigh);
          seen.fortuneBonus.add(s!.bets.fortuneBonus);
        }
        t.leave(1);
      }
      for (const amounts of Object.values(seen)) assert.deepEqual([...amounts].sort(), [0, 10]);
    } finally {
      mock.timers.reset();
    }
  });

  test("five aces or better is a jackpot", () => {
    const kinds = Object.keys(FORTUNE_PAYS) as (keyof typeof FORTUNE_PAYS)[];
    assert.deepEqual(kinds.filter(fortuneJackpot), [
      "sevenCardStraightFlush",
      "royalFlushRoyalMatch",
      "sevenCardStraightFlushJoker",
      "fiveAces",
    ]);
  });

  test("the admin rig deals each hand, from one real deck", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      for (const kind of Object.keys(FORTUNE_PAYS) as (keyof typeof FORTUNE_PAYS)[]) {
        for (let n = 0; n < 50; n++) assert.equal(fortuneKind(fortuneHand(kind)), kind);
        const t = newTable();
        sitAndBet(t, 1);
        assert.equal(t.setRigs(1, { fortune: kind }), null);
        t.ready(1);
        assert.equal(fortuneKind(t.view(1).hands[3] as PgCard[]), kind);
        const all = (t as unknown as { hands: PgCard[][] }).hands.flat();
        assert.equal(all.length, 49);
        assert.equal(new Set(all.map(cardKey)).size, 49, "no card twice");
        t.leave(1);
      }
    } finally {
      mock.timers.reset();
    }
  });

  test("the two rigs work together, or the newer one wins when they can't", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      t.setRigs(1, { aceHigh: "dealerJoker" });
      t.setRigs(1, { fortune: "fourOfAKind" });
      assert.deepEqual(t.rigsFor(1), { aceHigh: "dealerJoker", fortune: "fourOfAKind" });
      t.ready(1);
      const v = t.view(1);
      assert.equal(aceHighKind(v.dealer, v.hands[3] as PgCard[]), "dealerJoker");
      assert.equal(fortuneKind(v.hands[3] as PgCard[]), "fourOfAKind");
      t.setRigs(1, { fortune: "fiveAces" });
      assert.deepEqual(t.rigsFor(1), { aceHigh: null, fortune: "fiveAces" });
      t.setRigs(1, { aceHigh: "both" });
      assert.deepEqual(t.rigsFor(1), { aceHigh: "both", fortune: null });
      assert.equal(t.setRigs(1, { fortune: "toString" }), "Unknown Fortune Bonus rig");
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  /** Player 1 alone, 100 on the main bet and 10 on the Fortune Bonus, dealt `cards` against a dull dealer. */
  const dealtWithFortune = (...cards: string[]) => {
    const t = newTable();
    sitAndBet(t, 1);
    t.addBet(1, 10, "fortuneBonus");
    t.ready(1);
    mock.timers.tick(dealDurationMs());
    giveDealer(t, ...DULL);
    (t as unknown as { hands: PgCard[][] }).hands[3] = C(...cards);
    return t;
  };

  test("envy needs a Fortune Bonus of at least the minimum", () => {
    assert.equal(PG_RULES.envyMinBet, 5);
    const t = newTable();
    const seats = (t as unknown as { seats: ({ bets: { fortuneBonus: number } } | null)[] }).seats;
    const envy = (bet: number) => {
      seats[3] = { userId: 1, username: "P1", bets: { main: 10, aceHigh: 0, fortuneBonus: bet } } as never;
      seats[2] = { userId: 2, username: "P2", bets: { main: 10, aceHigh: 0, fortuneBonus: 0 } } as never;
      const tt = t as unknown as { inRound: boolean[]; hands: PgCard[][]; settleEnvy(k: number): unknown[] };
      tt.inRound = [false, false, true, true, false, false];
      tt.hands[2] = C("9s", "9h", "9d", "9c", "Ks", "8d", "3c");
      return tt.settleEnvy(3).length;
    };
    assert.equal(envy(4), 0);
    assert.equal(envy(5), 1);
  });

  test("surrendering gives up the Fortune Bonus win too", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = dealtWithFortune("2s", "5s", "9s", "Js", "Ks", "8d", "3c");
      assert.match(t.setHand(1, [0], [])!, /Put 5 cards/, "ending early is a surrender, not an auto-set");
      assert.equal(t.surrender(1), null);
      const r = t.view(1).results[3]!;
      assert.equal(r.outcome, "surrender");
      assert.deepEqual(r.fortune, { bet: 10, kind: null, net: -10 });
      assert.equal(r.net, -50 - 10);
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("with no bonus hand surrendering loses half the main bet and the Fortune Bonus", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = dealtWithFortune("2s", "5h", "9s", "Jd", "Ks", "8d", "3c");
      assert.match(t.setHand(1, [0], [])!, /Put 5 cards/);
      assert.equal(t.surrender(1), null);
      const r = t.view(1).results[3]!;
      assert.equal(r.outcome, "surrender");
      assert.equal(r.net, -50 - 10);
      t.leave(1);
    } finally {
      mock.timers.reset();
    }
  });

  test("pays on the dealer's ace high, even if the player never sets their hand", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const t = newTable();
      sitAndBet(t, 1);
      sitAndBet(t, 2);
      t.addBet(1, 10, "fortuneBonus");
      mock.timers.tick(PG_TIMING.readyMs);
      mock.timers.tick(dealDurationMs());
      giveDealer(t, ...ACE_HIGH);
      (t as unknown as { hands: PgCard[][] }).hands[3] = C("9s", "9h", "9d", "9c", "Ks", "8d", "3c");
      assert.equal(setHouseWay(t, 2), null);
      mock.timers.tick(PG_TIMING.settingMs);
      const r = t.view(1).results[3]!;
      assert.equal(r.outcome, "push");
      assert.equal(r.mainNet, 0);
      assert.deepEqual(r.fortune, { bet: 10, kind: "fourOfAKind", net: 10 * FORTUNE_PAYS.fourOfAKind.pays });
      assert.equal(r.net, 10 * FORTUNE_PAYS.fourOfAKind.pays);
      t.leave(1);
      t.leave(2);
    } finally {
      mock.timers.reset();
    }
  });
});

describe("the order cards are laid out in", () => {
  const laid = (list: PgCard[]) => {
    const name = (c: PgCard) => (c === "joker" ? "joker" : c.rank);
    return rankHigh(list).order.map((i) => name(list[i])).join(" ");
  };
  const mk = (text: string) =>
    text.split(" ").map((t): PgCard =>
      t === "joker" ? "joker" : ({ rank: t.slice(0, -1), suit: { s: "spades", h: "hearts", d: "diamonds", c: "clubs" }[t.slice(-1)]! } as PgCard),
    );

  test("runs made hands first then high to low, but straights low to high", () => {
    assert.equal(laid(mk("4s 9h Kd 4h 7c")), "4 4 K 9 7");
    assert.equal(laid(mk("4s 9s Ks 2s 7s")), "K 9 7 4 2", "flush");
    assert.equal(laid(mk("8s 6h 7d 10h 9c")), "6 7 8 9 10", "straight");
    assert.equal(laid(mk("3s Ah 4d 2h 5c")), "A 2 3 4 5", "ace-low straight");
    assert.equal(laid(mk("8s joker 7d 10h 6c")), "6 7 8 joker 10", "joker fills the gap");
    assert.equal(laid(mk("Ks As Js 10s Qs")), "10 J Q K A", "royal flush");
    assert.equal(laid(mk("6h 5h 9h 7h 8h")), "5 6 7 8 9", "straight flush");
    // Hands still being set.
    assert.equal(laid(mk("3c")), "3");
    assert.equal(laid(mk("4c Jh 4h 3c")), "4 4 J 3");
    assert.equal(laid(mk("6h 5h 7h")), "7 6 5", "no straights or flushes till it's full");
    assert.equal(laid(mk("Kh joker Ah")), "joker A K", "the joker pairs the ace");
  });
});
