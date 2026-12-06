// Basic strategy hints. Run with `npm test`. Print the full charts with:
//   npx tsx test/print-chart.ts   (from server/)

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Card, Hand, Seat } from "../../shared/blackjack.js";
import { chartCell, deviationApplies, deviationWhen, hint } from "../../shared/strategy.js";

const c = (r: string): Card => ({ rank: r as Card["rank"], suit: "clubs" });

/** chartCell for "a,b vs up", e.g. cell("10,6", "10"). */
const cell = (hand: string, up: string) => chartCell(hand.split(",").map(c), c(up));

function handOf(cards: string[], extra: Partial<Hand> = {}): Hand {
  return {
    cards: cards.map(c),
    bet: 100,
    freeBet: 0,
    doubled: false,
    done: false,
    fromSplit: false,
    splitAces: false,
    result: null,
    net: 0,
    ...extra,
  };
}
const seatWith = (...hands: Hand[]) => ({ hands, unlimitedSplits: false }) as unknown as Seat;

describe("the chart (basic-strategy.png)", () => {
  const UPS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "A"];
  // Each row as the chart shows it, dealer 2 through Ace (P = split).
  const chart: [string, string][] = [
    ["2,6", "HHHHHHHHHH"],
    ["2,7", "HDDDDHHHHH"],
    ["2,8", "DDDDDDDDHH"],
    ["2,9", "DDDDDDDDDD"],
    ["10,2", "HHSSSHHHHH"],
    ["10,3", "SSSSSHHHHH"],
    ["10,6", "SSSSSHHHHH"],
    ["10,7", "SSSSSSSSSS"],
    ["A,2", "HHHDDHHHHH"],
    ["A,4", "HHDDDHHHHH"],
    ["A,6", "HDDDDHHHHH"],
    ["A,7", "DDDDDSSHHH"],
    ["A,8", "SSSSDSSSSS"],
    ["A,9", "SSSSSSSSSS"],
    ["2,2", "PPPPPPHHHH"],
    ["4,4", "HHHPPHHHHH"],
    ["5,5", "DDDDDDDDHH"],
    ["6,6", "PPPPPHHHHH"],
    ["7,7", "PPPPPPHHHH"],
    ["8,8", "PPPPPPPPPP"],
    ["9,9", "PPPPPSPPSS"],
    ["10,10", "SSSSSSSSSS"],
    ["A,A", "PPPPPPPPPP"],
  ];
  for (const [h, want] of chart) test(h, () => assert.equal(UPS.map((u) => cell(h, u)).join(""), want));
});

describe("hint", () => {
  test("names the hand and flags free plays", () => {
    const h = hint(seatWith(handOf(["8", "8"])), handOf(["8", "8"]), c("10"))!;
    assert.equal(h.action, "split");
    assert.equal(h.free, true);
    assert.equal(h.situation, "Pair of 8s vs 10");
    const d = hint(seatWith(handOf(["6", "5"])), handOf(["6", "5"]), c("K"))!;
    assert.deepEqual([d.action, d.free, d.situation], ["double", true, "Hard 11 vs 10"]);
  });

  test("only suggests plays that are allowed", () => {
    // Three cards: no doubling, even on 11.
    const three = handOf(["2", "4", "5"]);
    assert.equal(hint(seatWith(three), three, c("6"))!.action, "hit");
    // Out of hands: 8s can't be split again, so hit the 16.
    const full = [1, 2, 3].map(() => handOf(["10", "9"]));
    const eights = handOf(["8", "8"], { fromSplit: true });
    assert.equal(hint(seatWith(eights, ...full), eights, c("10"))!.action, "hit");
  });

  test("a fresh one-card split hand takes a card", () => {
    const one = handOf(["8"], { fromSplit: true });
    assert.equal(hint(seatWith(one), one, c("6"))!.action, "hit");
  });

  test("a double that isn't allowed falls back to the chart's hit or stand", () => {
    const soft18 = handOf(["A", "3", "4"]);
    assert.equal(hint(seatWith(soft18), soft18, c("3"))!.action, "stand", "Ds: double, else stand");
    const soft17 = handOf(["A", "2", "4"]);
    assert.equal(hint(seatWith(soft17), soft17, c("4"))!.action, "hit", "D: double, else hit");
  });
});

describe("deviations", () => {
  const dev = (cards: string[], up: string, extra: Partial<Hand> = {}, others: Hand[] = []) => {
    const h = handOf(cards, extra);
    return hint(seatWith(h, ...others), h, c(up))!;
  };

  test("A,8: double v 4 and v 5 at true count 3+ / 1+, stand v 6 below 0", () => {
    assert.equal(dev(["A", "8"], "4").action, "stand");
    assert.deepEqual(dev(["A", "8"], "6").deviations, [{ action: "stand", free: false, when: "Count 0-" }]);
    assert.deepEqual(dev(["A", "8"], "4").deviations, [{ action: "double", free: false, when: "Count 3+" }]);
    assert.deepEqual(dev(["A", "8"], "5").deviations, [{ action: "double", free: false, when: "Count 1+" }]);
  });

  test("16 v 10: stand on any positive running count", () => {
    const h = dev(["10", "6"], "10");
    assert.equal(h.action, "hit");
    assert.deepEqual(h.deviations, [{ action: "stand", free: false, when: "Count 0+" }]);
    // Same for a three-card 16.
    assert.equal(dev(["10", "4", "2"], "10").deviations[0]?.action, "stand");
  });

  test("10s v 6: split at true count 4+ (a paid split)", () => {
    const h = dev(["10", "K"], "6");
    assert.equal(h.action, "stand");
    assert.deepEqual(h.deviations, [{ action: "split", free: false, when: "Count 4+" }]);
  });

  test("left out when the play isn't allowed, or is already the hint", () => {
    assert.deepEqual(dev(["A", "4", "4"], "4").deviations, [], "soft 19 with 3 cards can't double");
    assert.deepEqual(dev(["2", "9"], "A").deviations, [], "11 v A already doubles");
    assert.deepEqual(dev(["10", "2"], "4").deviations, [{ action: "hit", free: false, when: "Count 0-" }]);
    assert.deepEqual(dev(["8", "4"], "7").deviations, [], "no deviation for 12 v 7");
    assert.deepEqual(dev(["6", "6"], "3").deviations, [], "6s are split, not played as hard 12");
    const full = [1, 2, 3].map(() => handOf(["10", "9"]));
    assert.equal(dev(["6", "6"], "3", { fromSplit: true }, full).deviations[0]?.action, "stand", "can't split: it's a 12");
  });

  test("given the true count, only deviations it calls for are shown", () => {
    const a8 = handOf(["A", "8"]);
    const at = (tc: number) => hint(seatWith(a8), a8, c("4"), tc)!;
    assert.equal(at(2.9).deviations.length, 0, "A,8 v 4 needs 3+");
    assert.equal(at(3).deviations[0]?.action, "double");
    const sixteen = handOf(["10", "6"]);
    const vs10 = (tc: number) => hint(seatWith(sixteen), sixteen, c("10"), tc)!.deviations;
    assert.equal(vs10(0).length, 0, "0+ means above 0");
    assert.equal(vs10(0.1)[0]?.action, "stand");
    assert.equal(vs10(-2).length, 0);
  });

  test("deviationApplies", () => {
    assert.ok(deviationApplies({ index: -1, dir: "-" }, -1));
    assert.ok(!deviationApplies({ index: -1, dir: "-" }, -0.5));
    assert.ok(deviationApplies({ index: 0, dir: "-", strict: true }, -0.2));
    assert.ok(!deviationApplies({ index: 0, dir: "-", strict: true }, 0));
  });

  test("labels use the chart's shorthand", () => {
    assert.equal(deviationWhen({ index: -1, dir: "-" }), "Count -1-");
    assert.equal(deviationWhen({ index: 0, dir: "-" }), "Count 0-");
  });
});
