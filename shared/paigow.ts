// Pai Gow: shared by the server (the table) and the client (drawing it).
// Face-up Pai Gow: the dealer's hand is laid out face up, there's no commission, and
// the dealer's ace-high pai gow pushes every hand. Besides the main bet there are two side
// bets: Ace High and the Fortune Bonus.

import { RANKS, SUITS, type Card } from "./blackjack.js";
import type { WonBet } from "./wins.js";

export const PG_RULES = {
  /** One deck of 53 (with the joker) deals seven 7-card hands: six players and the dealer. */
  seats: 6,
  cardsPerHand: 7,
  /** The high hand holds 5 cards, the low hand 2. */
  highCards: 5,
  lowCards: 2,
  /** The main bet's limits. */
  minBet: 10,
  maxBet: 5000,
  /** The most on a side bet. */
  sideBetMax: 1000,
  /** The least on the Fortune Bonus that also gets envy (and the envy token). */
  envyMinBet: 5,
  /** Surrendering gives up this share of the main bet (the rest comes back). */
  surrenderLoss: 0.5,
};

/** Where bets go, left to right. */
export const PG_BET_SPOTS = ["aceHigh", "main", "fortuneBonus"] as const;
export type PgBetSpot = (typeof PG_BET_SPOTS)[number];
export type PgBets = Record<PgBetSpot, number>;
export const PG_SPOT_NAMES: Record<PgBetSpot, string> = {
  aceHigh: "Ace High",
  main: "Main bet",
  fortuneBonus: "Fortune Bonus",
};
export const pgNoBets = (): PgBets => ({ aceHigh: 0, main: 0, fortuneBonus: 0 });
export const pgBetTotal = (bets: PgBets) => PG_BET_SPOTS.reduce((sum, b) => sum + bets[b], 0);

/**
 * The Ace High bet's odds (to 1), by whose hand is ace-high pai gow:
 * dealer: the dealer's, without the joker. dealerJoker: the dealer's, with it.
 * both: the dealer's and the player's, joker or not.
 */
export const ACE_HIGH_PAYS = { dealer: 5, dealerJoker: 15, both: 40 } as const;
export type AceHighKind = keyof typeof ACE_HIGH_PAYS;
export const ACE_HIGH_NAMES: Record<AceHighKind, string> = {
  dealer: "Dealer, no joker",
  dealerJoker: "Dealer, with joker",
  both: "Player and dealer",
};

/**
 * The Fortune Bonus, as printed on the felt, best first: it's won on the best of these
 * in the player's seven cards, however they set them. `pays` is the odds (to 1);
 * `envy` is the flat amount paid to everyone else who bet the Fortune Bonus.
 */
export const FORTUNE_PAYS = {
  sevenCardStraightFlush: { name: "7 card straight flush", pays: 8000, envy: 5000 },
  royalFlushRoyalMatch: { name: "Royal flush + royal match", pays: 2000, envy: 1000 },
  sevenCardStraightFlushJoker: { name: "7 card straight flush with joker", pays: 1000, envy: 500 },
  fiveAces: { name: "Five aces", pays: 400, envy: 250 },
  royalFlush: { name: "Royal flush", pays: 150, envy: 50 },
  straightFlush: { name: "Straight flush", pays: 50, envy: 20 },
  fourOfAKind: { name: "Four of a kind", pays: 25, envy: 5 },
  fullHouse: { name: "Full house", pays: 5, envy: 0 },
  flush: { name: "Flush", pays: 4, envy: 0 },
  threeOfAKind: { name: "Three of a kind", pays: 3, envy: 0 },
  straight: { name: "Straight", pays: 2, envy: 0 },
} as const;
export type FortuneKind = keyof typeof FORTUNE_PAYS;
/** Five aces or better is announced as a jackpot. */
export const fortuneJackpot = (kind: FortuneKind) => FORTUNE_PAYS[kind].pays >= FORTUNE_PAYS.fiveAces.pays;

export const PG_TIMING = {
  /**
   * Between rounds, the cards go out as soon as everyone seated has readied up, or
   * when this runs out (so one player can't hold up the table).
   */
  readyMs: 20_000,
  /** The starting number flashes in the middle of the table for this long before the stacks go out. */
  flashMs: 1_500,
  /** Between one stack of seven landing and the next. */
  stackStepMs: 350,
  /** After the last stack, before the empty seats fade away. */
  afterDealMs: 500,
  /** How long players get to set their hands (anyone not done is set for them). */
  settingMs: 60_000,
  /** Once the players have their cards, the dealer lays out their high and low hands this long after. */
  dealerSetMs: 2_000,
  /** Bots take this long (give or take) to set theirs. */
  botSetMs: 2_000,
  /** Once everyone's set, how long the results stay up before the table opens for the next round. */
  doneMs: 4_875,
};

/** A Pai Gow card: one of the 52, or the joker. */
export type PgCard = Card | "joker";

/** A fresh 53-card deck, in order. */
export function pgDeck(): PgCard[] {
  const deck: PgCard[] = [];
  for (const suit of SUITS) for (const rank of RANKS) deck.push({ rank, suit });
  deck.push("joker");
  return deck;
}

/** The dealer's hand comes after the six seats' (hands 0-5 are seats 0-5). */
export const DEALER_HAND = PG_RULES.seats;

/**
 * The seven positions, as numbered for the deal: 1 is the far left seat (as the
 * players see the table; seat 5), 2 the next one to its right, on to 6 (seat 0, far
 * right), and 7 the dealer. Returns which hand that position is.
 */
export const handAtPosition = (position: number) => (position === 7 ? DEALER_HAND : PG_RULES.seats - position);

/**
 * Who gets a stack, in order, when the round's number is `start` (1-7): that
 * position first, then on round to the right, the dealer, and back to the left.
 */
export function dealOrder(start: number): number[] {
  return Array.from({ length: 7 }, (_, j) => handAtPosition(((start - 1 + j) % 7) + 1));
}

/** When (ms into the deal) a hand's stack lands, for the round's starting number. */
export function stackLandsAt(start: number, hand: number) {
  return PG_TIMING.flashMs + dealOrder(start).indexOf(hand) * PG_TIMING.stackStepMs;
}

/** How long dealing takes, from the number flashing to the last stack landing (and a beat after). */
export const dealDurationMs = () => PG_TIMING.flashMs + 7 * PG_TIMING.stackStepMs + PG_TIMING.afterDealMs;

/**
 * Where people and bots sit, in order of preference: as near the middle as they can, left of
 * centre first. Seat 0 is on the players' right, seat 5 on their left.
 */
export const SEAT_ORDER = [3, 2, 4, 1, 5, 0];

/** Is this a proper split of a 7-card hand into 5 high and 2 low (by card index)? */
export function validSet(high: unknown, low: unknown): high is number[] {
  if (!Array.isArray(high) || !Array.isArray(low)) return false;
  if (high.length !== PG_RULES.highCards || low.length !== PG_RULES.lowCards) return false;
  const all = [...high, ...low];
  return (
    all.every((i) => Number.isInteger(i) && i >= 0 && i < PG_RULES.cardsPerHand) &&
    new Set(all).size === PG_RULES.cardsPerHand
  );
}

export interface PaiGowSeat {
  userId: number;
  username: string;
  /** False while their connection has dropped (their seat is held for a while). */
  connected: boolean;
  /** Left mid-round: their hand's still played out (set for them once their clock runs out), then the seat frees. */
  leaving?: boolean;
  /** A server-controlled test player. */
  bot?: boolean;
  /** Readied up for the next deal (bots always are). */
  ready: boolean;
  /** Their bets (for the coming round, or the one being played). */
  bets: PgBets;
  /** Last round's bets, for Repeat. */
  lastBets: PgBets;
}

/** How a seat's round went. */
export interface PgResult {
  /** surrender: gave the hand up (losing part of the bet). */
  outcome: "win" | "push" | "lose" | "surrender";
  /** Won the high hand / the low hand against the dealer's (null when surrendered). */
  high: boolean | null;
  low: boolean | null;
  /** The dealer's ace-high pai gow pushed it. */
  acePush: boolean;
  /** Won (+) or lost (-) on the main bet. */
  mainNet: number;
  /** The Ace High side bet, if they made one (kind: what it won on, null if it lost). */
  aceHigh: { bet: number; net: number; kind: AceHighKind | null } | null;
  /** The Fortune Bonus side bet, if they made one (kind: what it won on, null if it lost). */
  fortune: { bet: number; net: number; kind: FortuneKind | null } | null;
  /** Envy paid to them (they bet the Fortune Bonus) for other players' hands, one entry each. */
  envy: { username: string; kind: FortuneKind; won: number }[];
  /** Won (+) or lost (-) on the round: the main bet, the side bets and any envy together. */
  net: number;
}

/** A settled round's side bets, for the big-win pauses and jackpots (shared/wins.ts). */
export function pgWonBets(seats: (PaiGowSeat | null)[], results: (PgResult | null)[]): WonBet[] {
  return seats.flatMap((s, k) => {
    const r = results[k];
    if (!s || !r) return [];
    const who = { userId: s.userId, username: s.username };
    const won: WonBet[] = [];
    if (r.aceHigh) won.push({ ...who, bet: r.aceHigh.bet, net: r.aceHigh.net, top: r.aceHigh.kind === "both" });
    if (r.fortune)
      won.push({ ...who, bet: r.fortune.bet, net: r.fortune.net, top: !!r.fortune.kind && fortuneJackpot(r.fortune.kind) });
    return won;
  });
}

/** All the envy someone was paid this round. */
export const envyTotal = (r: PgResult | null | undefined) => (r ? r.envy.reduce((sum, e) => sum + e.won, 0) : 0);

/**
 * waiting: between rounds: players ready up (or change seats); the deal starts
 *   once they're all ready, or the timer runs out.
 * dealing: the number flashes, then the stacks go out.
 * setting: players split their cards into the high and low hands.
 * done: everyone's set; every hand's turned up against the dealer's and the bets paid.
 */
export type PaiGowPhase = "waiting" | "dealing" | "setting" | "done";

/** A hand split into high (5) and low (2). Cards you aren't allowed to see are null. */
export interface PgSetHand {
  high: (PgCard | null)[];
  low: (PgCard | null)[];
}

/** What one person watching the table sees. */
export interface PaiGowView {
  phase: PaiGowPhase;
  /** Counts up each deal, so clients can tell one round from the next. */
  round: number;
  /** This round's starting number (1-7: see dealOrder), once the deal's begun. */
  start: number | null;
  /** Seat 0 is on the players' right ("first base"), as at the blackjack tables. */
  seats: (PaiGowSeat | null)[];
  /** Which seats were taken when the cards went out: only they play the round. */
  inRound: boolean[];
  /**
   * Each seat's seven cards. While dealing, every seat's stack (taken or not); after
   * that, only the seats in the round. Only your own are shown: anyone else's come as
   * null (face down).
   */
  hands: (PgCard | null)[][];
  /** Each seat's hand once its player has set it (ended their turn). Face down to others until the round's over (bots' are face up). */
  sets: (PgSetHand | null)[];
  /** Seats whose player gave up their hand this round (it counts as a loss). */
  surrendered: boolean[];
  /** The dealer's cards, face up. */
  dealer: PgCard[];
  /**
   * The dealer's hand split high and low, face up, once they've laid it out (a couple
   * of seconds into the setting), the house way (see paigowHands.ts), each hand in
   * the order a dealer lays it out.
   */
  dealerSet: { high: PgCard[]; low: PgCard[] } | null;
  /** Once the round's over: how each seat in it did. */
  results: (PgResult | null)[];
  /** Time left to ready up before the deal starts anyway, or how long the current step has left. */
  timer: { remainingMs: number; totalMs: number } | null;
}
