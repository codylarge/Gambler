// Basic strategy: the standard multi-deck chart (basic-strategy.png in the repo root),
// played as at a normal blackjack table with no special rules. The same chart is used
// at every blackjack table, Free Bet included; a free double or split is just flagged
// as free when the chart's double or split happens to be one.
//
// The chart assumes doubling after a split is allowed (so its "Y/N" pairs are split).
// This table has no surrender, so the chart's surrender cells use the hit/stand play.

import { availableActions, cardPoints, handValue, type Action, type Card, type Hand, type Seat } from "./blackjack";

/**
 * A chart cell. H hit, S stand, D double (else hit), Ds double (else stand),
 * P split. One string per row, dealer 2 through Ace.
 */
type Cell = "H" | "S" | "D" | "Ds";
const row = (cells: string) => cells.split(" ") as Cell[];

/** Hard totals 8 to 16; 7 and below hit, 17 and up stand. */
const HARD: Record<number, Cell[]> = {
  9: row("H D D D D H H H H H"),
  10: row("D D D D D D D D H H"),
  11: row("D D D D D D D D D D"),
  12: row("H H S S S H H H H H"),
  13: row("S S S S S H H H H H"),
  14: row("S S S S S H H H H H"),
  15: row("S S S S S H H H H H"),
  16: row("S S S S S H H H H H"),
};

/** Soft totals 13 (A,2) to 20 (A,9); soft 12 hits and soft 21 stands. */
const SOFT: Record<number, Cell[]> = {
  13: row("H H H D D H H H H H"),
  14: row("H H H D D H H H H H"),
  15: row("H H D D D H H H H H"),
  16: row("H H D D D H H H H H"),
  17: row("H D D D D H H H H H"),
  18: row("Ds Ds Ds Ds Ds S S H H H"),
  19: row("S S S S Ds S S S S S"),
  20: row("S S S S S S S S S S"),
};

/** Pairs to split, by card value (11 = Aces): Y split, N play the total. */
const SPLIT: Record<number, string> = {
  2: "Y Y Y Y Y Y N N N N",
  3: "Y Y Y Y Y Y N N N N",
  4: "N N N Y Y N N N N N",
  5: "N N N N N N N N N N",
  6: "Y Y Y Y Y N N N N N",
  7: "Y Y Y Y Y Y N N N N",
  8: "Y Y Y Y Y Y Y Y Y Y",
  9: "Y Y Y Y Y N Y Y N N",
  10: "N N N N N N N N N N",
  11: "Y Y Y Y Y Y Y Y Y Y",
};

/** Column for a dealer up card value (2-11). */
const col = (up: number) => up - 2;

function totalCell(total: number, soft: boolean, up: number): Cell {
  if (soft) return total >= 21 ? "S" : total <= 12 ? "H" : SOFT[total][col(up)];
  return total >= 17 ? "S" : total <= 8 ? "H" : HARD[total][col(up)];
}

// ---------- Count-based deviations ----------
// From the Blackjack Apprenticeship H17 deviation chart (BJA_H17.pdf in the repo
// root): at these counts the chart's play changes. Surrender and insurance are left
// out (this table has no surrender, and hints don't cover insurance).

/** A hand on the chart: a pair (P + card value), or a soft or hard total. */
type ChartHand = `P${number}` | `S${number}` | `H${number}`;

interface DeviationRule {
  hand: ChartHand;
  /** Dealer up card, 2-11 (11 = Ace). */
  up: number;
  action: Action;
  /** The count to meet: at or above it (+), or at or below it (-). */
  index: number;
  dir: "+" | "-";
  /**
   * The chart's 0+ and 0-: any positive / negative count (strictly above or below 0).
   * The chart words these as the running count, but the true count always has the
   * same sign, so the true count is used for every deviation.
   */
  strict?: boolean;
}

const r = (hand: ChartHand, up: number, action: Action, index: number, dir: "+" | "-", strict = false): DeviationRule => ({
  hand,
  up,
  action,
  index,
  dir,
  strict,
});

/** Whether the true count is far enough to make this deviation. */
export function deviationApplies(d: Pick<DeviationRule, "index" | "dir" | "strict">, trueCount: number): boolean {
  if (d.dir === "+") return d.strict ? trueCount > d.index : trueCount >= d.index;
  return d.strict ? trueCount < d.index : trueCount <= d.index;
}

export const DEVIATIONS: DeviationRule[] = [
  // Pairs: split 10s against 4-6 at high counts.
  r("P10", 4, "split", 6, "+"),
  r("P10", 5, "split", 5, "+"),
  r("P10", 6, "split", 4, "+"),
  // Soft totals.
  r("S19", 4, "double", 3, "+"),
  r("S19", 5, "double", 1, "+"),
  r("S19", 6, "stand", 0, "-", true), // chart doubles A,8 v 6; stand on a negative count
  r("S17", 2, "double", 1, "+"),
  // Hard totals.
  r("H16", 9, "stand", 4, "+"),
  r("H16", 10, "stand", 0, "+", true),
  r("H16", 11, "stand", 3, "+"),
  r("H15", 10, "stand", 4, "+"),
  r("H15", 11, "stand", 5, "+"),
  r("H13", 2, "hit", -1, "-"),
  r("H12", 2, "stand", 3, "+"),
  r("H12", 3, "stand", 2, "+"),
  r("H12", 4, "hit", 0, "-", true),
  r("H10", 10, "double", 4, "+"),
  r("H10", 11, "double", 3, "+"),
  r("H9", 2, "double", 1, "+"),
  r("H9", 7, "double", 3, "+"),
  r("H8", 6, "double", 2, "+"),
];

/**
 * When a deviation applies, in the chart's shorthand: "Count 3+" (true count 3 or
 * more), "Count -1-" (−1 or less). "Count 0+" / "Count 0-" mean any positive /
 * negative count. These are all true counts.
 */
export function deviationWhen(d: Pick<DeviationRule, "index" | "dir">): string {
  return `Count ${d.index}${d.dir}`;
}

export interface Deviation {
  action: Action;
  free: boolean;
  when: string;
}

export interface Hint {
  action: Action;
  /** Whether the double or split recommended is a free one. */
  free: boolean;
  /**
   * Plays the deviation chart makes instead (only ones that differ from `action`):
   * those the true count calls for, or every one if no count was given.
   */
  deviations: Deviation[];
  /** The hand in words, e.g. "Hard 16 vs 10" or "Pair of 8s vs A". */
  situation: string;
}

const label = (v: number) => (v === 11 ? "A" : String(v));

/**
 * The chart's play for a hand against the dealer's up card, from the plays allowed
 * right now (so Split is only suggested when the player may split, and a double the
 * player can't make falls back to the chart's hit or stand). Give the true count to
 * get only the deviations it calls for.
 */
export function hint(seat: Seat, hand: Hand, dealerUp: Card, trueCount?: number): Hint | null {
  const allowed = availableActions(seat, hand);
  if (!allowed.length) return null;
  const up = cardPoints(dealerUp);
  const vs = ` vs ${label(up)}`;

  // A fresh one-card split hand: take a card.
  if (hand.cards.length < 2) {
    return { action: "hit", free: false, situation: `${label(cardPoints(hand.cards[0]))} after a split${vs}`, deviations: [] };
  }

  const { total, soft } = handValue(hand.cards);
  const p = cardPoints(hand.cards[0]);
  const pair = hand.cards.length === 2 && p === cardPoints(hand.cards[1]);
  const freeDouble = hand.cards.length === 2 && !soft && total >= 9 && total <= 11;
  const freeSplit = pair && p !== 10;
  const splitting = pair && allowed.includes("split");

  let action: Action;
  if (splitting && SPLIT[p].split(" ")[col(up)] === "Y") action = "split";
  else {
    const cell = totalCell(total, soft, up);
    const canDouble = allowed.includes("double");
    action = cell === "H" ? "hit" : cell === "S" ? "stand" : canDouble ? "double" : cell === "D" ? "hit" : "stand";
  }

  // Deviations: the pair row (when splitting is allowed) and the total's row, keeping
  // only plays that are allowed now and differ from the hint. A pair the hint splits
  // isn't played as its total, so the total's row doesn't apply to it.
  const rows: ChartHand[] = splitting && action === "split" ? [] : [`${soft ? "S" : "H"}${total}`];
  if (splitting) rows.push(`P${p}`);
  const deviations: Deviation[] = DEVIATIONS.filter(
    (d) =>
      d.up === up &&
      rows.includes(d.hand) &&
      d.action !== action &&
      allowed.includes(d.action) &&
      (trueCount === undefined || deviationApplies(d, trueCount)),
  ).map((d) => ({
    action: d.action,
    free: (d.action === "double" && freeDouble) || (d.action === "split" && freeSplit),
    when: deviationWhen(d),
  }));

  const situation = pair
    ? `Pair of ${p === 11 ? "Aces" : p === 10 ? "10s" : `${p}s`}${vs}`
    : `${soft ? "Soft" : "Hard"} ${total}${vs}`;
  return {
    action,
    free: (action === "double" && freeDouble) || (action === "split" && freeSplit),
    situation,
    deviations,
  };
}

/** The chart's play as a single letter (H, S, D, P) for a fresh two-card hand, for printing and tests. */
export function chartCell(cards: Card[], dealerUp: Card): string {
  const hand: Hand = {
    cards,
    bet: 1,
    freeBet: 0,
    doubled: false,
    done: false,
    fromSplit: false,
    splitAces: false,
    result: null,
    net: 0,
  };
  const seat = { hands: [hand], unlimitedSplits: false } as unknown as Seat;
  return { hit: "H", stand: "S", double: "D", split: "P" }[hint(seat, hand, dealerUp)!.action];
}
