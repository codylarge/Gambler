// Pai Gow hands: ranking them (with the joker), and the house way: how the dealer
// (and the bots) split seven cards into a high hand of 5 and a low hand of 2.
//
// The joker counts as an ace, or as any card it takes to finish a straight, a flush
// or a straight flush. Four aces and the joker are five aces, the best hand there is.

import { RANKS, SUITS, type Suit } from "./blackjack.js";
import { FORTUNE_PAYS, type AceHighKind, type FortuneKind, type PgCard } from "./paigow.js";

const ACE = 14;

/** A card's value, 2-14 (ace high). The joker counts as an ace. */
export function cardValue(c: PgCard) {
  return c === "joker" ? ACE : RANKS.indexOf(c.rank) + 2;
}

/** Hand categories, worst to best. */
export const HAND_CATEGORY = {
  highCard: 0,
  pair: 1,
  twoPair: 2,
  trips: 3,
  straight: 4,
  flush: 5,
  fullHouse: 6,
  quads: 7,
  straightFlush: 8,
  fiveAces: 9,
} as const;

export const HAND_NAMES = [
  "High card",
  "Pair",
  "Two pair",
  "Three of a kind",
  "Straight",
  "Flush",
  "Full house",
  "Four of a kind",
  "Straight flush",
  "Five aces",
];

export interface HandRank {
  category: number;
  /** Tie-breakers, most important first. */
  ranks: number[];
  /** The cards (indices into the hand given) in the order a dealer lays them out: the made hand first, highest first, then the rest high to low. Straights (straight flushes too) run low to high instead. */
  order: number[];
}

/** Positive if a beats b, negative if b beats a, 0 for a tie. */
export function compareRanks(a: HandRank, b: HandRank) {
  if (a.category !== b.category) return a.category - b.category;
  for (let i = 0; i < Math.max(a.ranks.length, b.ranks.length); i++) {
    const d = (a.ranks[i] ?? 0) - (b.ranks[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** A card as the evaluator sees it: its value and suit (null: matches no suit, as the joker playing an ace). */
type Slot = { v: number; s: Suit | null; i: number };

/** Ranks five cards (or fewer, for a hand still being set) with every card's value and suit fixed. */
function rankFixed(slots: Slot[]): HandRank {
  const counts = new Map<number, number>();
  for (const c of slots) counts.set(c.v, (counts.get(c.v) ?? 0) + 1);
  // Groups: biggest first, then highest.
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const flush = slots.length === 5 && slots.every((c) => c.s !== null && c.s === slots[0].s);
  const values = [...new Set(slots.map((c) => c.v))].sort((a, b) => b - a);
  let straightHigh = 0;
  if (values.length === 5) {
    if (values[0] - values[4] === 4) straightHigh = values[0];
    else if (values.join() === "14,5,4,3,2") straightHigh = 5; // A-2-3-4-5: the ace plays low
  }
  const byGroups = () =>
    [...slots].sort((a, b) => (counts.get(b.v)! - counts.get(a.v)!) || b.v - a.v).map((c) => c.i);
  const byStraight = () =>
    [...slots]
      .sort((a, b) => {
        const av = straightHigh === 5 && a.v === ACE ? 1 : a.v;
        const bv = straightHigh === 5 && b.v === ACE ? 1 : b.v;
        return av - bv;
      })
      .map((c) => c.i);

  if (groups[0][1] === 5) return { category: HAND_CATEGORY.fiveAces, ranks: [groups[0][0]], order: byGroups() };
  if (straightHigh && flush) return { category: HAND_CATEGORY.straightFlush, ranks: [straightHigh], order: byStraight() };
  if (groups[0][1] === 4) return { category: HAND_CATEGORY.quads, ranks: groups.map((g) => g[0]), order: byGroups() };
  if (groups[0][1] === 3 && groups[1]?.[1] === 2)
    return { category: HAND_CATEGORY.fullHouse, ranks: groups.map((g) => g[0]), order: byGroups() };
  if (flush) return { category: HAND_CATEGORY.flush, ranks: values, order: byGroups() };
  if (straightHigh) return { category: HAND_CATEGORY.straight, ranks: [straightHigh], order: byStraight() };
  if (groups[0][1] === 3) return { category: HAND_CATEGORY.trips, ranks: groups.map((g) => g[0]), order: byGroups() };
  if (groups[0][1] === 2 && groups[1]?.[1] === 2)
    return { category: HAND_CATEGORY.twoPair, ranks: groups.map((g) => g[0]), order: byGroups() };
  if (groups[0][1] === 2) return { category: HAND_CATEGORY.pair, ranks: groups.map((g) => g[0]), order: byGroups() };
  return { category: HAND_CATEGORY.highCard, ranks: values, order: byGroups() };
}

/** Ranks a five-card hand (or part of one: no straights or flushes yet), the joker playing whatever's best for it. */
export function rankHigh(cards: PgCard[]): HandRank {
  const j = cards.indexOf("joker");
  const slots = cards.map((c, i): Slot => (c === "joker" ? { v: ACE, s: null, i } : { v: cardValue(c), s: c.suit, i }));
  if (j < 0) return rankFixed(slots);
  // As an ace...
  let best = rankFixed(slots);
  // ...or as any card that makes a straight, flush or straight flush.
  for (const s of SUITS)
    for (let v = 2; v <= ACE; v++) {
      const r = rankFixed(slots.map((c) => (c.i === j ? { v, s, i: j } : c)));
      const wild =
        r.category === HAND_CATEGORY.straight ||
        r.category === HAND_CATEGORY.flush ||
        r.category === HAND_CATEGORY.straightFlush;
      if (wild && compareRanks(r, best) > 0) best = r;
    }
  return best;
}

/** Ranks a two-card low hand: a pair, or the two cards high to low (the joker is an ace). */
export function rankLow(cards: PgCard[]): HandRank {
  const [a, b] = cards.map(cardValue);
  const order = a >= b ? [0, 1] : [1, 0];
  if (a === b) return { category: HAND_CATEGORY.pair, ranks: [a], order };
  return { category: HAND_CATEGORY.highCard, ranks: [Math.max(a, b), Math.min(a, b)], order };
}

/** Does this high hand beat (or tie) that low hand, as the rules require? */
export function highBeatsLow(high: PgCard[], low: PgCard[]) {
  const h = rankHigh(high);
  const l = rankLow(low);
  if (h.category !== l.category) return h.category > l.category;
  // Same category (high card or one pair): compare the top cards.
  return compareRanks({ ...h, ranks: h.ranks.slice(0, l.ranks.length) }, l) >= 0;
}

/** A hand split into high and low, as card indices in the order they're laid out. */
export interface PgSplit {
  high: number[];
  low: number[];
}

/** The split, with each hand's cards put in the order a dealer lays them out. */
function laidOut(cards: PgCard[], high: number[], low: number[]): PgSplit {
  const h = rankHigh(high.map((i) => cards[i]));
  const l = rankLow(low.map((i) => cards[i]));
  return { high: h.order.map((k) => high[k]), low: l.order.map((k) => low[k]) };
}

/** Every way to pick 5 of the 7 cards (by index). */
function fiveOfSeven(): number[][] {
  const out: number[][] = [];
  for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) out.push([0, 1, 2, 3, 4, 5, 6].filter((i) => i !== a && i !== b));
  return out;
}

/**
 * The house way: how the dealer sets a hand (bots and timed-out players use it too).
 * The usual casino rules, in short:
 * - No pair: the highest card high, the next two low (unless there's a straight or flush to play).
 * - One pair: the pair high, the next two highest cards low (a straight or flush plays
 *   instead if it leaves an ace, a king or a pair for the low hand).
 * - Two pair: split them (higher pair high, lower pair low), except small pairs kept
 *   together when there's an ace (or, with both pairs 6 or under, a king) to play low.
 * - Three pair: the highest pair low.
 * - Three of a kind: kept high, except three aces: a pair of aces high, an ace low.
 * - Two threes of a kind: a pair from the higher three goes low.
 * - Full house: the pair low.
 * - Four of a kind: 2-6 kept together; 7-10 kept together with an ace to play low,
 *   otherwise split; jacks and up split. Any other pair goes low.
 * - Straights and flushes: played high, picking the one that leaves the best low hand.
 */
export function houseWay(cards: PgCard[]): PgSplit {
  const v = cards.map(cardValue);
  const idx = [0, 1, 2, 3, 4, 5, 6];
  // Cards grouped by value (the joker counts as an ace), biggest groups first, then highest.
  const byValue = new Map<number, number[]>();
  for (const i of idx) byValue.set(v[i], [...(byValue.get(v[i]) ?? []), i]);
  const groups = [...byValue.entries()]
    .map(([value, members]) => ({ value, members }))
    .sort((a, b) => b.members.length - a.members.length || b.value - a.value);
  const ofSize = (n: number) => groups.filter((g) => g.members.length === n);
  const singles = ofSize(1)
    .map((g) => g.members[0])
    .sort((a, b) => v[b] - v[a]); // highest first
  const pairs = ofSize(2);
  const trips = ofSize(3);
  const quads = groups.filter((g) => g.members.length >= 4);
  const rest = (taken: number[]) => idx.filter((i) => !taken.includes(i)).sort((a, b) => v[b] - v[a]);
  const split = (low: number[]) => laidOut(cards, rest(low), low);
  /** Highest two of these go low, the rest high. */
  const topTwoLow = (from: number[]) => split([...from].sort((a, b) => v[b] - v[a]).slice(0, 2));

  // Straights and flushes on offer, each with the low hand it leaves (best low first).
  const sf = fiveOfSeven()
    .map((high) => ({ high, low: rest(high), rank: rankHigh(high.map((i) => cards[i])) }))
    .filter((o) => o.rank.category >= HAND_CATEGORY.straight && o.rank.category <= HAND_CATEGORY.straightFlush)
    .map((o) => ({ ...o, lowRank: rankLow(o.low.map((i) => cards[i])) }))
    .sort((a, b) => compareRanks(b.lowRank, a.lowRank) || compareRanks(b.rank, a.rank));
  const playSf = (o: (typeof sf)[number]) => laidOut(cards, o.high, o.low);
  const sfWithLowPair = sf.find((o) => o.lowRank.category === HAND_CATEGORY.pair);

  const decide = (): PgSplit => {
    // Five aces, or four of a kind.
    if (quads.length) {
      const q = quads[0];
      if (q.members.length === 5) return split(rest(q.members));
      const otherPair = groups.find((g) => g !== q && g.members.length >= 2);
      if (otherPair) return split(otherPair.members.slice(0, 2));
      const keep = () => topTwoLow(singles);
      const breakUp = () => split(q.members.slice(2)); // a pair each way
      if (q.value <= 6) return keep();
      if (q.value <= 10) return singles.some((i) => v[i] === ACE) ? keep() : breakUp();
      return breakUp();
    }
    // Two threes of a kind: a pair from the higher one goes low.
    if (trips.length === 2) return split(trips[0].members.slice(0, 2));
    // Full house: the (highest) pair goes low.
    if (trips.length === 1 && pairs.length) return split(pairs[0].members);
    // Three pair: the highest pair goes low.
    if (pairs.length === 3) return split(pairs[0].members);
    // Three of a kind.
    if (trips.length === 1) {
      if (sfWithLowPair) return playSf(sfWithLowPair);
      const t = trips[0];
      if (t.value === ACE) return split([t.members[2], singles[0]]); // pair of aces high, an ace low
      return topTwoLow(singles);
    }
    // Two pair.
    if (pairs.length === 2) {
      if (sfWithLowPair) return playSf(sfWithLowPair);
      const [hi, lo] = pairs;
      const top = v[singles[0]];
      const keepTogether = hi.value <= 6 ? top >= 13 : hi.value <= 10 ? top === ACE : false;
      return keepTogether ? topTwoLow(singles) : split(lo.members);
    }
    // One pair.
    if (pairs.length === 1) {
      const good = sf.find((o) => o.lowRank.category === HAND_CATEGORY.pair || o.lowRank.ranks[0] >= 13);
      if (good) return playSf(good);
      return topTwoLow(singles);
    }
    // No pair.
    if (sf.length) return playSf(sf[0]);
    return split([singles[1], singles[2]]); // the highest card stays high
  };

  const chosen = decide();
  // The high hand must beat the low hand; if a rule ever got that wrong, fall back to pai gow.
  if (!highBeatsLow(chosen.high.map((i) => cards[i]), chosen.low.map((i) => cards[i]))) {
    const order = [...idx].sort((a, b) => v[b] - v[a]);
    return laidOut(cards, [order[0], ...order.slice(3)], [order[1], order[2]]);
  }
  return chosen;
}

// ---------- Settling against the dealer (face up, ace-high pai gow pushes) ----------

/** A set hand's cards: 5 high, 2 low. */
export interface PgHands {
  high: PgCard[];
  low: PgCard[];
}

/**
 * The dealer has "ace-high pai gow": nothing in the high hand (no pair, straight or
 * flush) and an ace (or the joker, playing one) on top. Every hand pushes.
 */
export function aceHighPaiGow(dealer: PgHands) {
  const r = rankHigh(dealer.high);
  return r.category === HAND_CATEGORY.highCard && r.ranks[0] === ACE;
}

/** Are these seven cards ace-high pai gow, however they're set? (The house way never hides a made hand.) */
export function aceHighSeven(cards: PgCard[]) {
  // Quick answer for most hands: it takes seven different values, one an ace (or the joker).
  const values = new Set(cards.map(cardValue));
  if (values.size < cards.length || !values.has(ACE)) return false;
  const { high, low } = houseWay(cards);
  return aceHighPaiGow({ high: high.map((i) => cards[i]), low: low.map((i) => cards[i]) });
}

/** What an Ace High bet wins on, given the dealer's seven cards and the player's (null: it loses). */
export function aceHighKind(dealer: PgCard[], player: PgCard[]): AceHighKind | null {
  if (!aceHighSeven(dealer)) return null;
  if (aceHighSeven(player)) return "both";
  return dealer.includes("joker") ? "dealerJoker" : "dealer";
}

/** Are these seven cards one straight flush (the joker filling any gap, or either end)? */
function sevenCardStraightFlush(cards: PgCard[]) {
  const real = cards.filter((c) => c !== "joker");
  if (!real.every((c) => c.suit === real[0].suit)) return false;
  // One suit, so every value's different: they just have to fit in a run of seven.
  const fits = (values: number[]) => Math.max(...values) - Math.min(...values) < 7;
  const values = real.map(cardValue);
  return fits(values) || fits(values.map((v) => (v === ACE ? 1 : v))); // the ace plays high or low
}

const FORTUNE_BY_CATEGORY: Partial<Record<number, FortuneKind>> = {
  [HAND_CATEGORY.trips]: "threeOfAKind",
  [HAND_CATEGORY.straight]: "straight",
  [HAND_CATEGORY.flush]: "flush",
  [HAND_CATEGORY.fullHouse]: "fullHouse",
  [HAND_CATEGORY.quads]: "fourOfAKind",
  [HAND_CATEGORY.straightFlush]: "straightFlush",
  [HAND_CATEGORY.fiveAces]: "fiveAces",
};

/** Suited king and queen. */
const royalMatch = (cards: PgCard[]) => {
  const [a, b] = cards;
  return a !== "joker" && b !== "joker" && a.suit === b.suit && [a.rank, b.rank].sort().join() === "K,Q";
};

/** What a Fortune Bonus bet wins on: the best paying hand anywhere in the seven cards (null: it loses). */
export function fortuneKind(cards: PgCard[]): FortuneKind | null {
  const found = new Set<FortuneKind>();
  if (sevenCardStraightFlush(cards))
    found.add(cards.includes("joker") ? "sevenCardStraightFlushJoker" : "sevenCardStraightFlush");
  for (const five of fiveOfSeven()) {
    const r = rankHigh(five.map((i) => cards[i]));
    const kind = FORTUNE_BY_CATEGORY[r.category];
    if (!kind) continue;
    found.add(kind);
    if (kind === "straightFlush" && r.ranks[0] === ACE) {
      found.add("royalFlush");
      if (royalMatch(cards.filter((_, i) => !five.includes(i)))) found.add("royalFlushRoyalMatch");
    }
  }
  // By what they pay, not poker rank: three of a kind pays more than a straight here.
  return (Object.keys(FORTUNE_PAYS) as FortuneKind[]).find((k) => found.has(k)) ?? null;
}

/** A foul: the low hand outranks the high one. Not allowed. */
export const fouled = (hands: PgHands) => !highBeatsLow(hands.high, hands.low);

export type PgOutcome = "win" | "push" | "lose";

/**
 * One hand (high or low) against the dealer's: the player has to beat it outright.
 * A tie ("copy") goes to the dealer.
 */
export function handBeats(mine: PgCard[], dealers: PgCard[], which: "high" | "low") {
  const rank = which === "high" ? rankHigh : rankLow;
  return compareRanks(rank(mine), rank(dealers)) > 0;
}

/**
 * The main bet: win both hands to win (even money, no commission); win one, lose
 * one to push; lose both to lose. The dealer's ace-high pai gow pushes everyone.
 */
export function mainOutcome(player: PgHands, dealer: PgHands): { outcome: PgOutcome; high: boolean; low: boolean } {
  const high = handBeats(player.high, dealer.high, "high");
  const low = handBeats(player.low, dealer.low, "low");
  if (aceHighPaiGow(dealer)) return { outcome: "push", high, low };
  return { outcome: high && low ? "win" : high || low ? "push" : "lose", high, low };
}

const OUTCOME_SCORE: Record<PgOutcome, number> = { win: 2, push: 1, lose: 0 };

export interface BestPlay {
  /** The split, by card index, each hand in laid-out order. */
  split: PgSplit;
  outcome: PgOutcome;
  /** It's the house way (when the house way does as well as anything). */
  houseWay: boolean;
}

/**
 * The best way to set these seven cards against the dealer's laid-out hand. There are
 * only 21 ways to choose the low hand's two cards, so every one is tried. Of those
 * that do best (win, else push), the house way is picked if it's one of them; then
 * the strongest high hand, then the strongest low hand.
 */
export function bestPlay(cards: PgCard[], dealer: PgHands): BestPlay {
  const house = houseWay(cards);
  const key = (s: PgSplit) => [...s.low].sort().join();
  const hands = (s: PgSplit): PgHands => ({ high: s.high.map((i) => cards[i]), low: s.low.map((i) => cards[i]) });
  let best: { split: PgSplit; outcome: PgOutcome; high: HandRank; low: HandRank } | null = null;
  for (const high of fiveOfSeven()) {
    const low = [0, 1, 2, 3, 4, 5, 6].filter((i) => !high.includes(i));
    const split = laidOut(cards, high, low);
    const h = hands(split);
    if (fouled(h)) continue;
    const candidate = { split, outcome: mainOutcome(h, dealer).outcome, high: rankHigh(h.high), low: rankLow(h.low) };
    if (!best) {
      best = candidate;
      continue;
    }
    const d = OUTCOME_SCORE[candidate.outcome] - OUTCOME_SCORE[best.outcome];
    if (d > 0 || (d === 0 && (compareRanks(candidate.high, best.high) || compareRanks(candidate.low, best.low)) > 0))
      best = candidate;
  }
  // The house way, if nothing does better.
  const houseOutcome = mainOutcome(hands(house), dealer).outcome;
  if (!best || OUTCOME_SCORE[houseOutcome] >= OUTCOME_SCORE[best.outcome])
    return { split: house, outcome: houseOutcome, houseWay: true };
  return { split: best.split, outcome: best.outcome, houseWay: key(best.split) === key(house) };
}
