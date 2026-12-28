// Rules-engine tests for blackjack (Free Bet, Push 22, Pot of Gold, insurance, rigs).
// Run with `npm test` from the project root.

import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import type { Server } from "socket.io";
import { BJ_TIMING, BlackjackTable } from "../src/tables/blackjackTable.js";
import {
  availableActions,
  BlackjackGame,
  handValue,
  hiLo,
  isBlackjack,
  isFreeDouble,
  isFreeSplit,
  potOfGoldPays,
  push22Kind,
  type Card,
  type Hand,
  triluxKind,
  TRILUX_NAMES,
  type BlackjackVariantId,
} from "../../shared/blackjack.js";

// ---------- Helpers ----------

const SUIT = { c: "clubs", d: "diamonds", h: "hearts", s: "spades" } as const;
/** "10h" -> ten of hearts. */
const card = (s: string): Card => ({
  rank: s.slice(0, -1) as Card["rank"],
  suit: SUIT[s.slice(-1) as keyof typeof SUIT],
});
const cards = (...cs: string[]) => cs.map(card);

/**
 * Stack the shoe so cards come out in this order. Deal order is each player's
 * first card, the dealer's up card, each player's second card, the dealer's hole card.
 */
function stack(g: BlackjackGame, order: string[]) {
  const internals = g as unknown as { shoe: Card[]; shoeSize: number };
  internals.shoe = order.map(card).reverse();
  internals.shoeSize = 0; // never reshuffle mid-test
}

/** A table with these players seated, each with a main bet. */
function table(players: number[], bet = 100, variant: BlackjackVariantId = "free-bet") {
  const g = new BlackjackGame(Math.random, variant);
  for (const u of players) {
    g.sit(u, `p${u}`);
    g.addBet(u, bet);
  }
  return g;
}

/** Deal, and if the dealer shows an Ace, decline insurance for everyone. */
function deal(g: BlackjackGame) {
  g.startRound();
  g.dealAll();
  if (g.phase === "insurance") g.closeInsurance();
}

/** The dealer draws out and the round settles. */
function playOut(g: BlackjackGame) {
  while (g.dealerNeedsCard()) g.dealerDraw();
  if (g.phase === "dealer") g.settle();
}

const hand = (...cs: string[]): Hand => ({
  cards: cards(...cs),
  bet: 100,
  freeBet: 0,
  doubled: false,
  done: false,
  fromSplit: false,
  splitAces: false,
  result: null,
  net: 0,
});

// ---------- Core rules ----------

describe("core rules", () => {
  test("hole card is hidden; 17 v 17 pushes", () => {
    const g = table([1]);
    stack(g, ["10h", "9c", "7d", "8s"]);
    deal(g);
    assert.equal(g.view().dealer[1], null);
    assert.equal(g.view().dealerTotal, 9);
    g.act(1, "stand");
    assert.equal(g.phase, "dealer");
    playOut(g);
    assert.equal(g.seats[0]!.hands[0].result, "push");
    assert.equal(g.seats[0]!.roundNet, 0);
  });

  test("cards are dealt one at a time: players right to left (seat order), then the dealer, twice", () => {
    const g = table([1, 2]);
    stack(g, ["2h", "3h", "4h", "5h", "6h", "7h"]);
    g.startRound();
    assert.equal(g.phase, "dealing");
    assert.notEqual(g.act(1, "hit"), null, "no acting mid-deal");
    const counts = () => [g.seats[0]!.hands[0].cards.length, g.seats[1]!.hands[0].cards.length, g.dealer.length];
    const seen = [counts()];
    while (g.phase === "dealing") {
      g.dealNext();
      seen.push(counts());
    }
    assert.deepEqual(seen, [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [2, 1, 1],
      [2, 2, 1],
      [2, 2, 2],
    ]);
    assert.equal(g.phase, "playing", "play starts after the last card");
  });

  test("dealer 10 up with blackjack settles straight away", () => {
    const g = table([1]);
    stack(g, ["10h", "Kc", "9d", "As"]);
    g.startRound();
    g.dealAll();
    assert.equal(g.phase, "settled");
    assert.equal(g.seats[0]!.roundNet, -100);
  });

  test("player blackjack pays 3:2 and the dealer doesn't draw against it", () => {
    const g = table([1]);
    stack(g, ["Ah", "9c", "Kd", "7s"]);
    deal(g);
    assert.equal(g.phase, "dealer");
    assert.equal(g.dealerNeedsCard(), false);
    playOut(g);
    assert.equal(g.seats[0]!.roundNet, 150);
  });

  test("dealer 26 is a bust: player wins", () => {
    const g = table([1]);
    stack(g, ["10h", "6c", "8d", "10s", "Kc"]);
    deal(g);
    g.act(1, "stand");
    playOut(g);
    assert.equal(g.seats[0]!.hands[0].result, "win");
  });

  test("turn order, out-of-turn actions, busting and leaving mid-turn", () => {
    const g = table([1, 2, 3], 50);
    stack(g, ["10h", "10c", "10d", "6s", "5h", "6c", "7d", "10s", "Kc"]);
    deal(g);
    assert.equal(g.turn?.seat, 0);
    assert.notEqual(g.act(2, "hit"), null, "out-of-turn action is rejected");
    g.act(1, "hit"); // 15 + K = bust
    assert.ok(g.seats[0]!.hands[0].done);
    assert.equal(g.turn?.seat, 1);
    g.leave(2);
    assert.equal(g.turn?.seat, 1, "leaving on your turn waits for your clock");
    assert.ok(g.seats[1]!.leaving);
    g.standAll(); // the clock ran out
    assert.ok(g.seats[1]!.hands.every((h) => h.done));
    assert.equal(g.turn?.seat, 2);
    g.act(3, "stand");
    playOut(g);
    g.resetRound();
    assert.equal(g.seats[1], null, "the leaver's seat frees after the round");
    assert.ok(g.seats[0] && g.seats[2]);
  });

  test("betting limits and a full table", () => {
    const g = new BlackjackGame();
    g.sit(1, "a");
    assert.notEqual(g.setReady(1), null, "can't deal with no bet");
    assert.equal(g.addBet(1, 4000), null);
    assert.equal(g.addBet(1, 4000), null, "going over the max bets up to it");
    assert.equal(g.seats[0]!.bets.main, 5000);
    assert.notEqual(g.addBet(1, 10), null, "nothing more once at the max");
    g.undoBet(1);
    assert.equal(g.seats[0]!.bets.main, 4000, "undo takes back only what was actually added");
    g.clearBet(1);
    g.addBet(1, 10);
    assert.equal(g.setReady(1), null);
    assert.ok(g.allReady());
    for (let i = 2; i <= 6; i++) g.sit(i, "x");
    assert.equal(typeof g.sit(7, "late"), "string", "seventh player is refused");
  });
});

// ---------- Splitting ----------

describe("splitting", () => {
  test("split 8s into one-card hands, hit each, free double on the second", () => {
    const g = table([1]);
    stack(g, ["8h", "6c", "8d", "10s", "3c", "7h", "2d", "9s", "10c"]);
    deal(g);
    const s = g.seats[0]!;
    assert.ok(availableActions(s, s.hands[0]).includes("split"));
    g.act(1, "split");
    assert.equal(s.hands.length, 2);
    assert.ok(
      s.hands.every((h) => h.cards.length === 1),
      "the pair is pulled apart",
    );
    assert.deepEqual(availableActions(s, s.hands[0]), ["hit", "stand"], "one-card hand: hit or stand only");

    g.act(1, "hit");
    assert.equal(s.hands[0].cards.length, 2);
    assert.equal(s.hands[1].cards.length, 1, "the second hand waits for its turn");
    g.act(1, "hit");
    g.act(1, "stand");
    assert.equal(g.turn?.hand, 1);

    g.act(1, "hit");
    assert.ok(availableActions(s, s.hands[1]).includes("double"), "double after split");
    g.act(1, "double");
    assert.equal(s.hands[1].bet, 0);
    assert.equal(s.hands[1].freeBet, 200, "free split hand doubled for free");
    assert.equal(s.hands[1].cards.length, 3);

    playOut(g);
    assert.equal(handValue(g.dealer).total, 26);
    assert.ok(s.hands.every((h) => h.result === "win"));
    assert.equal(s.roundNet, 300, "100 + 200 in free chips");
  });

  test("you can stand straight after splitting", () => {
    const g = table([1]);
    stack(g, ["8h", "6c", "8d", "10s", "Kc", "9c"]);
    deal(g);
    g.act(1, "split");
    g.act(1, "stand");
    g.act(1, "stand");
    const s = g.seats[0]!;
    assert.equal(g.phase, "dealer");
    assert.ok(s.hands.every((h) => h.cards.length === 1));
    playOut(g);
    assert.ok(s.hands.every((h) => h.result === "win"));
  });

  test("split aces take one card each, and 21 isn't blackjack", () => {
    const g = table([1]);
    stack(g, ["Ah", "9c", "As", "8s", "Kd", "5c"]);
    deal(g);
    g.act(1, "split");
    g.act(1, "hit");
    g.act(1, "hit");
    assert.equal(g.phase, "dealer");
    playOut(g);
    const h = g.seats[0]!.hands[0];
    assert.equal(h.result, "win");
    assert.equal(h.net, 100, "pays 1:1, not 3:2");
  });
});

// ---------- Free Bet and Pot of Gold ----------

describe("Free Bet", () => {
  test("which hands double and split for free", () => {
    for (const h of [hand("5h", "4c"), hand("6h", "4c"), hand("9h", "2c")]) assert.ok(isFreeDouble(h));
    for (const h of [hand("Ah", "8c"), hand("Ah", "9c"), hand("4h", "4c"), hand("6h", "6c"), hand("2h", "3c", "4d")])
      assert.ok(!isFreeDouble(h), "soft totals, hard 8 and 12, and three-card hands pay");
    for (const h of [hand("8h", "8c"), hand("Ah", "Ac"), hand("2h", "2c")]) assert.ok(isFreeSplit(h));
    for (const h of [hand("Kh", "Qc"), hand("10h", "10c")]) assert.ok(!isFreeSplit(h), "10-values pay to split");
  });

  test("Pot of Gold pays by coins, topping out at 5", () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(potOfGoldPays), [0, 3, 12, 30, 50, 100, 100]);
  });

  test("a losing free double costs only the player's bet, and earns a coin", () => {
    const g = table([1]);
    g.addBet(1, 10, "potOfGold");
    stack(g, ["6h", "10c", "4d", "9s", "2c"]);
    deal(g);
    const s = g.seats[0]!;
    g.act(1, "double");
    assert.equal(s.hands[0].bet, 100);
    assert.equal(s.hands[0].freeBet, 100);
    assert.equal(s.coins, 1);
    playOut(g);
    assert.equal(s.hands[0].net, -100);
    assert.equal(s.sides.potOfGold.net, 30, "1 coin pays 3:1 even though the hand lost");
    assert.equal(s.roundNet, -70);
  });

  test("a winning free double pays the bet and the free chips", () => {
    const g = table([1]);
    stack(g, ["6h", "10c", "5d", "7s", "10d", "Kc"]);
    deal(g);
    g.act(1, "double");
    playOut(g);
    assert.equal(g.seats[0]!.hands[0].net, 200);
  });

  test("doubling a soft hand is paid, no coin", () => {
    const g = table([1]);
    stack(g, ["Ah", "10c", "7d", "7s", "2c", "Kc"]);
    deal(g);
    const s = g.seats[0]!;
    g.act(1, "double");
    assert.equal(s.hands[0].bet, 200);
    assert.equal(s.hands[0].freeBet, 0);
    assert.equal(s.coins, 0);
  });

  test("a free split hand costs nothing if it loses", () => {
    const g = table([1]);
    g.addBet(1, 10, "potOfGold");
    stack(g, ["8h", "10c", "8d", "9s", "10h", "9d"]);
    deal(g);
    const s = g.seats[0]!;
    g.act(1, "split");
    assert.equal(s.hands[1].bet, 0);
    assert.equal(s.hands[1].freeBet, 100);
    assert.equal(s.coins, 1);
    g.act(1, "hit"); // 18
    g.act(1, "stand");
    g.act(1, "hit"); // 17
    g.act(1, "stand");
    playOut(g); // dealer 19
    assert.equal(s.hands[0].net, -100);
    assert.equal(s.hands[1].net, 0);
  });

  test("splitting 10s is paid, no coin", () => {
    const g = table([1]);
    stack(g, ["Kh", "10c", "Qd", "9s"]);
    deal(g);
    const s = g.seats[0]!;
    assert.ok(availableActions(s, s.hands[0]).includes("split"));
    assert.ok(!isFreeSplit(s.hands[0]));
    g.act(1, "split");
    assert.equal(s.hands[1].bet, 100);
    assert.equal(s.hands[1].freeBet, 0);
    assert.equal(s.coins, 0);
  });

  test("coins cap at 5 and Pot of Gold pays on them", () => {
    let max = 0;
    for (let i = 0; i < 50; i++) {
      const g = table([1]);
      g.rigs.unlimitedSplits = [1];
      g.addBet(1, 10, "potOfGold");
      deal(g);
      const s = g.seats[0]!;
      if (g.phase !== "playing") continue;
      for (let n = 0; g.turn && n < 40; n++) {
        const h = s.hands[g.turn.hand];
        if (h.cards.length === 1) g.act(1, "hit");
        else if (availableActions(s, h).includes("split") && s.hands.length < 8) g.act(1, "split");
        else g.act(1, "stand");
      }
      playOut(g);
      max = Math.max(max, s.coins);
      if (s.coins) assert.equal(s.sides.potOfGold.net, 10 * potOfGoldPays(s.coins));
    }
    assert.equal(max, 5);
  });

  test("dealer 22 pushes standing hands; blackjacks are paid and busts lose", () => {
    const g = table([1, 2, 3]);
    stack(g, ["10h", "Ah", "10c", "6c", "8d", "Kh", "6s", "6d", "9s", "Kc"]);
    deal(g);
    g.act(1, "stand");
    g.act(3, "hit");
    playOut(g);
    const [a, b, c] = [g.seats[0]!, g.seats[1]!, g.seats[2]!];
    assert.equal(a.hands[0].result, "push");
    assert.equal(a.hands[0].net, 0);
    assert.equal(b.hands[0].result, "blackjack");
    assert.equal(b.hands[0].net, 150);
    assert.equal(c.hands[0].result, "bust");
    assert.equal(c.hands[0].net, -100);
  });
});

// ---------- Push 22 ----------

describe("Push 22", () => {
  test("kinds of 22", () => {
    assert.equal(push22Kind(cards("6h", "6h", "Kh")), "suited");
    assert.equal(push22Kind(cards("6h", "6d", "Kh")), "colored");
    assert.equal(push22Kind(cards("6c", "6s", "Kc")), "colored");
    assert.equal(push22Kind(cards("6h", "6s", "Kh")), "other");
    assert.equal(push22Kind(cards("6h", "6h", "9h")), null);
    assert.equal(push22Kind(cards("Ah", "5h", "6h", "Kh")), "suited");
  });

  test("suited pays 50:1, same colour 21:1, other 8:1", () => {
    for (const [dealer, pays] of [
      [["6h", "6h", "Kh"], 500],
      [["6c", "6s", "Kc"], 210],
      [["6h", "6s", "Kh"], 80],
    ] as const) {
      const g = table([1]);
      g.addBet(1, 10, "push22");
      stack(g, ["10c", dealer[0], "9c", dealer[1], dealer[2]]);
      deal(g);
      g.act(1, "stand");
      playOut(g);
      assert.equal(g.seats[0]!.sides.push22.net, pays);
    }
  });

  test("the dealer draws for a live Push 22 bet even after the player busts", () => {
    const g = table([1]);
    g.addBet(1, 10, "push22");
    stack(g, ["10h", "6c", "6d", "5s", "Kc", "9h"]);
    deal(g);
    g.act(1, "hit");
    playOut(g);
    assert.equal(g.dealer.length, 3);
    assert.equal(g.seats[0]!.sides.push22.net, -10);
    assert.equal(g.seats[0]!.roundNet, -110);
  });

  test("without Push 22 the dealer skips drawing once everyone busts", () => {
    const g = table([1]);
    stack(g, ["10h", "6c", "6d", "5s", "Kc", "9h"]);
    deal(g);
    g.act(1, "hit");
    playOut(g);
    assert.equal(g.dealer.length, 2);
  });

  test("Pot of Gold loses with no coins; last bets are remembered and repeat", () => {
    const g = table([1]);
    g.addBet(1, 10, "push22");
    g.addBet(1, 25, "potOfGold");
    stack(g, ["10h", "6c", "9d", "6s", "Kc"]);
    deal(g);
    g.act(1, "stand");
    playOut(g);
    const s = g.seats[0]!;
    assert.equal(s.sides.potOfGold.net, -25);
    assert.equal(s.hands[0].result, "push");
    assert.equal(s.roundNet, 210 - 25);
    g.resetRound();
    assert.equal(g.repeatBet(1), null);
    assert.deepEqual(s.bets, { push22: 10, main: 100, potOfGold: 25, trilux: 0 });
    assert.ok(s.ready, "repeat also deals");
    assert.ok(g.allReady());
  });

  test("dealer blackjack: Push 22 loses", () => {
    const g = table([1]);
    g.addBet(1, 10, "push22");
    stack(g, ["10h", "Kc", "9d", "As"]);
    g.startRound();
    g.dealAll();
    assert.equal(g.phase, "settled");
    assert.equal(g.seats[0]!.sides.push22.net, -10);
  });
});

// ---------- Insurance ----------

describe("insurance", () => {
  test("offered only when the dealer shows an Ace", () => {
    const g = table([1]);
    stack(g, ["10h", "Kc", "9d", "7s"]);
    g.startRound();
    g.dealAll();
    assert.equal(g.phase, "playing");
    assert.equal(g.seats[0]!.insurance, null);
  });

  test("insured against a dealer blackjack: breaks even", () => {
    const g = table([1, 2]);
    stack(g, ["10h", "9h", "Ac", "9d", "9c", "Ks"]);
    g.startRound();
    g.dealAll();
    assert.equal(g.phase, "insurance");
    assert.notEqual(g.act(1, "stand"), null, "no playing during insurance");
    g.insure(1, true);
    assert.notEqual(g.insure(1, false), null, "can't change your mind");
    assert.ok(!g.allInsured());
    g.insure(2, false);
    assert.ok(g.allInsured());
    g.closeInsurance();
    assert.equal(g.phase, "settled");
    const [a, b] = [g.seats[0]!, g.seats[1]!];
    assert.equal(a.insurance!.bet, 50);
    assert.equal(a.insurance!.net, 100);
    assert.equal(a.roundNet, 0, "lose 100, insurance wins 100");
    assert.equal(b.roundNet, -100);
  });

  test("insured with no dealer blackjack: insurance lost, play goes on", () => {
    const g = table([1]);
    stack(g, ["10h", "Ac", "9d", "7s"]);
    g.startRound();
    g.dealAll();
    g.insure(1, true);
    g.closeInsurance();
    const s = g.seats[0]!;
    assert.equal(g.phase, "playing");
    assert.equal(s.insurance!.net, -50, "lost as soon as the dealer peeks");
    g.act(1, "stand"); // 19 v 18
    playOut(g);
    assert.equal(s.roundNet, 100 - 50);
  });

  test("anyone who doesn't answer in time declines", () => {
    const g = table([1]);
    stack(g, ["10h", "Ac", "9d", "Ks"]);
    g.startRound();
    g.dealAll();
    g.closeInsurance();
    const s = g.seats[0]!;
    assert.deepEqual(s.insurance, { decided: true, bet: 0, net: null });
    assert.equal(s.roundNet, -100);
  });

  test("even money: a blackjack with insurance wins 1:1 either way", () => {
    for (const hole of ["Ks", "7s"]) {
      const g = table([1]);
      stack(g, ["Ah", "Ac", "Kd", hole]);
      g.startRound();
      g.dealAll();
      g.insure(1, true);
      g.closeInsurance();
      playOut(g);
      assert.equal(g.seats[0]!.roundNet, 100, `dealer hole card ${hole}`);
    }
  });

  test("a player who leaves during insurance doesn't hold up the table", () => {
    const g = table([1, 2]);
    stack(g, ["10h", "9h", "Ac", "9d", "9c", "7s"]);
    g.startRound();
    g.dealAll();
    g.insure(1, false);
    g.leave(2);
    assert.ok(g.allInsured());
  });
});

// ---------- Leaving mid-round (the live table's clock) ----------

describe("leaving mid-round", () => {
  /** Just enough of socket.io for the table: nobody watching. */
  const fakeIo = { to: () => ({ emit() {} }) } as unknown as Server;
  /** Run the clock on, a little at a time (each step can start the next timer). */
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 100) mock.timers.tick(Math.min(100, ms - t));
  };
  /** A live table with these players betting 100, the shoe stacked, dealt and on the first player's turn. */
  function liveTable(players: number[], order: string[], settled: { userId: number; net: number }[] = []) {
    const t = new BlackjackTable(fakeIo, "free-bet", { onSettle: (r) => settled.push(...r), onSeatsChanged: () => {} });
    const g = (t as unknown as { game: BlackjackGame }).game;
    for (const id of players) {
      t.sit({ id, username: `p${id}` });
      t.addBet(id, 100);
    }
    stack(g, order);
    for (const id of players) t.ready(id);
    run(5_000);
    assert.equal(g.phase, "playing");
    return { t, g };
  }

  test("alone: the hand waits a short while, then stands", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const settled: { userId: number; net: number }[] = [];
      const { t, g } = liveTable([1], ["10h", "9c", "6d", "8s", "2c", "2d"], settled);
      t.leave(1);
      run(BJ_TIMING.leftAloneMs - 200);
      assert.equal(g.phase, "playing", "still their turn");
      assert.equal(g.seats[0]!.hands[0].done, false);
      run(400);
      assert.ok(g.seats[0]!.hands[0].done, "stood once the clock ran out");
      run(5_000);
      assert.deepEqual(settled, [{ userId: 1, net: -100 }], "16 against the dealer's 17");
    } finally {
      mock.timers.reset();
    }
  });

  test("with others at the table, the hand gets the usual clock", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const { t, g } = liveTable([1, 2], ["10h", "10c", "9c", "6d", "7d", "8s", "2c", "2d"]);
      t.leave(1);
      run(BJ_TIMING.leftAloneMs + 1_000);
      assert.equal(g.turn?.seat, 0, "no short wait while others are playing");
      run(BJ_TIMING.turnMs - BJ_TIMING.leftAloneMs);
      assert.equal(g.turn?.seat, 1, "on to the next player once the clock ran out");
      assert.ok(g.seats[0]!.hands[0].done);
      t.leave(2);
    } finally {
      mock.timers.reset();
    }
  });
});

// ---------- Bet undo ----------

describe("undo", () => {
  test("undo by spot, and not once the cards are out", () => {
    const g = new BlackjackGame();
    g.sit(1, "a");
    const s = g.seats[0]!;
    g.addBet(1, 10);
    g.addBet(1, 500);
    g.addBet(1, 100, "push22");
    assert.equal(g.undoBet(1, "main"), null);
    assert.equal(s.bets.main, 10);
    assert.equal(g.undoBet(1, "main"), null);
    assert.equal(s.bets.main, 0);
    assert.notEqual(g.undoBet(1, "main"), null);
    assert.equal(s.bets.push22, 100, "other spots untouched");

    g.addBet(1, 100);
    g.setReady(1);
    g.undoBet(1, "push22");
    assert.ok(!s.ready, "undo un-readies");
    assert.equal(s.bets.push22, 0);

    g.addBet(1, 10, "push22");
    g.startRound();
    g.dealAll();
    assert.notEqual(g.undoBet(1, "main"), null);
    if (g.phase === "insurance") g.closeInsurance();
    g.autoStand();
    playOut(g);
    g.resetRound();

    g.repeatBet(1);
    g.addBet(1, 10);
    assert.equal(g.undoBet(1, "main"), null);
    assert.equal(s.bets.main, 100, "undo after repeat removes the new chip");
    assert.equal(g.undoBet(1, "main"), null);
    assert.equal(s.bets.main, 0, "then the whole repeated bet");
  });

  test("undo with no spot takes back the latest bet anywhere", () => {
    const g = new BlackjackGame();
    g.sit(1, "a");
    const s = g.seats[0]!;
    g.addBet(1, 100);
    g.addBet(1, 10, "push22");
    g.addBet(1, 500);
    g.undoBet(1);
    assert.deepEqual([s.bets.main, s.bets.push22], [100, 10]);
    g.undoBet(1);
    assert.deepEqual([s.bets.main, s.bets.push22], [100, 0]);
    g.addBet(1, 10, "potOfGold");
    g.undoBet(1, "potOfGold");
    assert.equal(g.undoBet(1), null);
    assert.equal(s.bets.main, 0, "spot undo keeps the order in sync");
    assert.notEqual(g.undoBet(1), null);
  });

  test("side bet rules", () => {
    const g = new BlackjackGame();
    g.sit(1, "a");
    g.addBet(1, 50, "push22");
    assert.match(g.setReady(1) ?? "", /main bet/, "side bets alone can't deal");
    g.addBet(1, 1000, "push22");
    assert.equal(g.seats[0]!.bets.push22, 1000, "side bet capped at its max");
    assert.notEqual(g.addBet(1, 10, "bogus" as never), null);
    g.clearBet(1, "push22");
    assert.equal(g.seats[0]!.bets.push22, 0);
    g.addBet(1, 100);
    g.addBet(1, 10, "potOfGold");
    g.clearBet(1);
    assert.deepEqual(g.seats[0]!.bets, { push22: 0, main: 0, potOfGold: 0, trilux: 0 });
  });
});

// ---------- Admin rigs ----------

describe("test rigs", () => {
  test("unlimited splits: pairs of one rank (never aces), past the 4-hand limit", () => {
    let maxHands = 0;
    for (let i = 0; i < 300; i++) {
      const g = table([1, 2]);
      g.rigs.unlimitedSplits = [1];
      deal(g);
      const me = g.seats[0]!;
      if (g.phase !== "playing") continue; // dealer blackjack
      const rank = me.hands[0].cards[0].rank;
      assert.ok(me.unlimitedSplits);
      assert.notEqual(rank, "A");
      assert.equal(me.hands[0].cards[1].rank, rank);
      assert.ok(!g.seats[1]!.unlimitedSplits, "other players aren't rigged");
      for (let n = 0; g.turn && g.seats[g.turn.seat]!.userId === 1 && n < 30; n++) {
        const h = me.hands[g.turn.hand];
        if (h.cards.length === 1) g.act(1, "hit");
        else if (availableActions(me, h).includes("split") && me.hands.length < 12) g.act(1, "split");
        else g.act(1, "stand");
      }
      maxHands = Math.max(maxHands, me.hands.length);
      assert.ok(me.hands.every((h) => h.cards.every((c) => c.rank === rank)));
      while (g.turn) g.act(g.seats[g.turn.seat]!.userId, "stand");
      playOut(g);
      g.resetRound();
      assert.ok(!me.unlimitedSplits, "cleared after the round");
    }
    assert.ok(maxHands > 4, `split to ${maxHands} hands`);
  });

  test("Push 22 rigs end the dealer on the 22 asked for", () => {
    for (const rig of ["any", "suited", "colored", "other"] as const) {
      for (let i = 0; i < 300; i++) {
        const g = table([1]);
        g.addBet(1, 10, "push22");
        g.rigs.push22 = rig;
        deal(g);
        assert.notEqual(g.phase, "settled", "no dealer blackjack");
        while (g.turn) g.act(1, "stand");
        playOut(g);
        assert.equal(handValue(g.dealer).total, 22);
        assert.ok(!isBlackjack(g.dealer.slice(0, 2)));
        if (rig !== "any") assert.equal(push22Kind(g.dealer), rig);
      }
    }
  });

  test("rigs combine: endless pairs and a suited 22", () => {
    const g = new BlackjackGame();
    g.sit(1, "a");
    g.rigs.unlimitedSplits = [1];
    g.rigs.push22 = "suited";
    g.addBet(1, 100);
    g.addBet(1, 10, "push22");
    deal(g);
    while (g.turn) g.act(1, "hit");
    playOut(g);
    assert.equal(g.seats[0]!.sides.push22.net, 500);
  });

  test("dealer Ace rigs: Ace up, with or without blackjack", () => {
    for (let i = 0; i < 100; i++) {
      for (const rig of ["blackjack", "noBlackjack"] as const) {
        const g = table([1]);
        g.rigs.dealerAce = rig;
        g.startRound();
        g.dealAll();
        assert.equal(g.phase, "insurance");
        assert.equal(g.dealer[0].rank, "A");
        g.closeInsurance();
        assert.equal(isBlackjack(g.dealer), rig === "blackjack");
        assert.equal((g.phase as string) === "settled", rig === "blackjack");
      }
    }
  });
});

// ---------- Fuzz ----------

test("fuzz: 20,000 rounds of random play at a full table", () => {
  const g = new BlackjackGame();
  const players = [1, 2, 3, 4, 5, 6];
  for (const u of players) g.sit(u, `p${u}`);
  let rounds = 0;
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)];

  for (let r = 0; r < 20_000; r++) {
    for (const u of players) {
      if (Math.random() < 0.85) g.addBet(u, pick([10, 100, 500]));
      if (Math.random() < 0.3) g.addBet(u, 10, pick(["push22", "potOfGold"] as const));
    }
    g.startRound();
    g.dealAll();
    if (g.phase === "insurance") {
      for (const u of players) if (Math.random() < 0.5) g.insure(u, Math.random() < 0.5);
      g.closeInsurance();
    }
    for (let guard = 0; g.phase === "playing" && guard < 100; guard++) {
      const s = g.seats[g.turn!.seat]!;
      const err = g.act(s.userId, pick(availableActions(s, s.hands[g.turn!.hand])));
      assert.equal(err, null);
    }
    assert.notEqual(g.phase, "playing", "stuck in playing");
    playOut(g);
    assert.ok(g.phase === "settled" || g.phase === "waiting", `bad phase ${g.phase}`);

    if (g.phase === "settled") {
      rounds++;
      g.takeResults();
      const liveHand = g.seats.some((s) =>
        s?.hands.some((h) => handValue(h.cards).total <= 21 && !(isBlackjack(h.cards) && !h.fromSplit)),
      );
      if (liveHand && !isBlackjack(g.dealer)) assert.ok(handValue(g.dealer).total >= 17, "dealer stood under 17");
      for (const s of g.seats) {
        for (const h of s?.hands ?? []) assert.ok(h.result, "every hand settled");
        if (s?.insurance) assert.ok(s.insurance.decided);
      }
    }
    g.resetRound();
  }
  assert.ok(rounds > 19_000, `${rounds} rounds settled`);
});

describe("card counting", () => {
  test("Hi-Lo values", () => {
    for (const c of ["2h", "3c", "4d", "5s", "6h"]) assert.equal(hiLo(card(c)), 1);
    for (const c of ["7h", "8c", "9d"]) assert.equal(hiLo(card(c)), 0);
    for (const c of ["10h", "Jc", "Qd", "Ks", "Ah"]) assert.equal(hiLo(card(c)), -1);
  });

  test("a fresh shoe: 6 decks, count 0", () => {
    assert.deepEqual(new BlackjackGame().view().shoe, { decksLeft: 6, cardsLeft: 312, runningCount: 0, trueCount: 0 });
  });

  test("counts cards as they're seen; the hole card only once it's turned over", () => {
    const g = table([1]);
    stack(g, ["5h", "Kc", "6d", "3s", "10h", "9c"]);
    g.startRound();
    g.dealNext(); // 5
    assert.equal(g.view().shoe.runningCount, 1);
    g.dealAll(); // K up, 6, hole 3
    assert.equal(g.view().shoe.runningCount, 1, "5 + K + 6, hole not counted yet");
    g.act(1, "hit"); // 10: 21, dealer's turn, hole turned over
    assert.equal(g.view().shoe.runningCount, 1, "+10 -1, hole 3 +1");
    playOut(g); // 9
    assert.equal(g.view().shoe.runningCount, 1);
  });

  test("true count is per half-deck left", () => {
    const g = new BlackjackGame();
    const internals = g as unknown as { shoe: Card[]; runningCount: number };
    internals.shoe = internals.shoe.slice(0, 130); // 2.5 decks
    internals.runningCount = 7;
    assert.deepEqual(g.view().shoe, { decksLeft: 2.5, cardsLeft: 130, runningCount: 7, trueCount: 2.8 });
    internals.shoe = internals.shoe.slice(0, 90); // 1.73 -> 1.5 decks
    internals.runningCount = -4;
    assert.deepEqual(g.view().shoe, { decksLeft: 1.5, cardsLeft: 90, runningCount: -4, trueCount: -2.7 });
  });

  test("reshuffles between rounds once past the cut card, and the count starts over", () => {
    const g = table([1]);
    deal(g);
    while (g.phase === "playing") g.act(1, "stand");
    playOut(g);
    const internals = g as unknown as { shoe: Card[]; runningCount: number };
    internals.shoe = internals.shoe.slice(0, 60);
    internals.runningCount = 5;
    g.resetRound();
    assert.deepEqual(g.view().shoe, { decksLeft: 6, cardsLeft: 312, runningCount: 0, trueCount: 0 });
  });

  test("admin count nudge takes low/high cards from the bottom, so the deal doesn't change", () => {
    const g = table([1]);
    stack(g, ["10h", "3c", "9d", "7h", "Kc", "5s", "8c", "2d"]);
    assert.equal(g.adjustCount(1), null); // the 2 (bottom card)
    assert.equal(g.adjustCount(1), null); // then the 5
    assert.equal(g.adjustCount(-1), null); // then the K
    assert.equal(g.view().shoe.runningCount, 1);
    deal(g);
    assert.deepEqual(g.seats[0]!.hands[0].cards, cards("10h", "9d"));
    assert.deepEqual(g.dealer, cards("3c", "7h"));
    assert.equal(g.adjustCount(-1), "No high cards left in the shoe");
  });

  test("admin reshuffle: a full shoe and the count back to 0", () => {
    const g = table([1]);
    deal(g);
    g.adjustCount(1);
    g.reshuffle();
    assert.deepEqual(g.view().shoe, { decksLeft: 6, cardsLeft: 312, runningCount: 0, trueCount: 0 });
  });

  test("over a whole shoe the count comes back to 0", () => {
    const g = new BlackjackGame();
    const internals = g as unknown as { draw(): Card; runningCount: number };
    for (let i = 0; i < 312; i++) internals.draw();
    assert.equal(internals.runningCount, 0);
  });
});

describe("fixed cards rig", () => {
  test("deals the chosen ranks without touching the shoe or the count", () => {
    const g = table([1, 2]);
    stack(g, ["9c", "8d", "7s", "2h", "3c", "4d", "Kh", "Qs"]);
    g.rigs.fixedCards[1] = ["A", "6"];
    deal(g);
    const mine = g.seats[0]!.hands[0].cards.map((c) => c.rank);
    assert.deepEqual(mine, ["A", "6"]);
    // Everyone else gets exactly what the shoe had for them: player 2's first card is
    // the shoe's first card, as if player 1's cards had never been drawn.
    assert.deepEqual(g.seats[1]!.hands[0].cards, cards("9c", "7s"));
    assert.deepEqual(g.dealer, cards("8d", "2h"));
    assert.equal(g.view().shoe.cardsLeft, 4);
    assert.equal(g.view().shoe.runningCount, 0, "9, 8, 7 count 0; the made-up cards aren't counted, hole hidden");
  });

  test("dealer up card: made up, the rest dealt from the shoe as before", () => {
    const g = table([1]);
    stack(g, ["9c", "8d", "7s", "2h", "Kh"]);
    g.rigs.dealerUp = "6";
    deal(g);
    assert.equal(g.dealer[0].rank, "6");
    // The player's cards are the shoe's first two; the hole card is the shoe's third.
    assert.deepEqual(g.seats[0]!.hands[0].cards, cards("9c", "8d"));
    assert.deepEqual(g.dealer[1], card("7s"));
    assert.equal(g.view().shoe.cardsLeft, 2);
  });

  test("one card fixed, the other dealt", () => {
    const g = table([1]);
    stack(g, ["5c", "Kd", "9s"]);
    g.rigs.fixedCards[1] = [null, "A"];
    deal(g);
    assert.deepEqual(g.seats[0]!.hands[0].cards.map((c) => c.rank), ["5", "A"]);
    assert.deepEqual(g.dealer, cards("Kd", "9s"));
  });
});

describe("stale actions", () => {
  test("a double-clicked Stand doesn't spill onto the next split hand", () => {
    const g = table([1]);
    stack(g, ["3h", "9c", "3d", "7s", "10c", "7d"]);
    deal(g);
    g.act(1, "split", { hand: 0, cards: 2 });
    g.act(1, "hit", { hand: 0, cards: 1 }); // 3 + 10
    g.act(1, "hit", { hand: 0, cards: 2 }); // + 7 = 20
    assert.equal(g.act(1, "stand", { hand: 0, cards: 3 }), null);
    assert.deepEqual(g.turn, { seat: 0, hand: 1 });
    // The second click of the double-click, still aimed at the first hand.
    assert.equal(g.act(1, "stand", { hand: 0, cards: 3 }), null);
    assert.deepEqual(g.turn, { seat: 0, hand: 1 }, "the other 3 still gets played");
    assert.equal(g.seats[0]!.hands[1].done, false);
  });

  test("a double-clicked Hit doesn't take a second card", () => {
    const g = table([1]);
    stack(g, ["5h", "9c", "4d", "7s", "2c", "3d"]);
    deal(g);
    g.act(1, "hit", { hand: 0, cards: 2 });
    g.act(1, "hit", { hand: 0, cards: 2 });
    assert.equal(g.seats[0]!.hands[0].cards.length, 3);
  });
});

describe("Trilux (plain blackjack)", () => {
  test("a dealer 22 is a bust: standing hands win", () => {
    const g = table([1], 100, "trilux");
    stack(g, ["10c", "6h", "8c", "6s", "Kd"]);
    deal(g);
    g.act(1, "stand");
    playOut(g);
    assert.equal(handValue(g.dealer).total, 22);
    assert.equal(g.seats[0]!.hands[0].result, "win");
    assert.equal(g.seats[0]!.roundNet, 100);
  });

  test("doubles and splits are paid by the player, with no coins", () => {
    const g = table([1], 100, "trilux");
    stack(g, ["6c", "10h", "5c", "7s", "9d"]);
    deal(g);
    g.act(1, "double");
    const h = g.seats[0]!.hands[0];
    assert.deepEqual([h.bet, h.freeBet, g.seats[0]!.coins], [200, 0, 0]);
    const s = table([2], 100, "trilux");
    stack(s, ["8c", "10h", "8d", "7s"]);
    deal(s);
    s.act(2, "split");
    assert.deepEqual(s.seats[0]!.hands.map((x) => [x.bet, x.freeBet]), [[100, 0], [100, 0]]);
  });

  test("only the Trilux Bonus side bet", () => {
    const g = table([1], 100, "trilux");
    assert.match(g.addBet(1, 10, "push22") ?? "", /isn't offered/);
    assert.equal(g.addBet(1, 10, "trilux"), null);
    assert.match(table([2]).addBet(2, 10, "trilux") ?? "", /isn't offered/, "not at Free Bet");
    assert.equal(g.view().variant, "trilux");
  });

  test("Trilux hands: two player cards and the dealer's up card", () => {
    const k = (...cs: string[]) => triluxKind(cards(...cs));
    assert.equal(k("Ah", "Kh", "Qh"), "miniRoyal");
    assert.equal(k("Ah", "Kc", "Qh"), "straight", "Q-K-A unsuited");
    assert.equal(k("Ah", "2h", "3h"), "straightFlush", "aces play low too");
    assert.equal(k("9s", "Js", "10s"), "straightFlush");
    assert.equal(k("7c", "7d", "7c"), "trips");
    assert.equal(k("Kd", "Ac", "2s"), null, "no wrapping round the ace");
    assert.equal(k("2d", "9d", "Kd"), "flush");
    assert.equal(k("2d", "9c", "Kd"), null);
  });

  test("the Trilux rig deals the chosen hand to Trilux bettors, without touching the shoe", () => {
    for (const kind of ["miniRoyal", "straightFlush", "trips", "straight", "flush"] as const) {
      const g = table([1, 2], 100, "trilux");
      g.addBet(1, 10, "trilux"); // player 2 has no Trilux bet
      g.rigs.trilux = kind;
      const shoeBefore = (g as unknown as { shoe: Card[] }).shoe.length;
      deal(g);
      const [p1, p2] = g.seats;
      assert.equal(triluxKind([...p1!.hands[0].cards, g.dealer[0]]), kind);
      assert.equal(p1!.sides.trilux.hand, TRILUX_NAMES[kind]);
      // Made-up cards: player 1's two and the up card came from nowhere.
      assert.equal(shoeBefore - (g as unknown as { shoe: Card[] }).shoe.length, 2 + 1);
      assert.equal(p2!.hands[0].cards.length, 2);
    }
  });

  test("the Trilux Bonus is paid as soon as the cards are out", () => {
    const g = table([1], 100, "trilux");
    g.addBet(1, 10, "trilux");
    // Player 9h, 10h; dealer up Jh: a straight flush (35 to 1).
    stack(g, ["9h", "Jh", "10h", "7s", "8c"]);
    deal(g);
    assert.equal(g.seats[0]!.sides.trilux.net, 350);
    g.act(1, "stand");
    playOut(g);
    assert.equal(g.seats[0]!.roundNet, 350 + 100, "19 beats the dealer's 17");
    const l = table([2], 100, "trilux");
    l.addBet(2, 10, "trilux");
    stack(l, ["9h", "2c", "10s", "7s", "8c"]);
    deal(l);
    assert.equal(l.seats[0]!.sides.trilux.net, -10);
  });
});
