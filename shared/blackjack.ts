// Blackjack rules engine. Pure game logic: no timers, sockets or database.
// The server wraps it for multiplayer tables, and solo mode can run the same
// engine in the browser later.

import type { WonBet } from "./wins";

export const SUITS = ["clubs", "diamonds", "hearts", "spades"] as const;
export const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"] as const;
export type Suit = (typeof SUITS)[number];
export type Rank = (typeof RANKS)[number];
export interface Card {
  rank: Rank;
  suit: Suit;
}

export const BJ_RULES = {
  seats: 6,
  decks: 6,
  /** Reshuffle once this fraction of the shoe has been dealt. */
  penetration: 0.75,
  minBet: 10,
  maxBet: 5000,
  /** Blackjack pays 3:2. */
  blackjackPayout: 1.5,
  /** The dealer hits soft 17 (false = stands on all 17s). */
  dealerHitsSoft17: true,
  /** Max hands a player can have after splitting. */
  maxHands: 4,
  /** Largest bet on each side bet spot. */
  sideBetMax: 1000,
} as const;

/**
 * Push 22: wins when the dealer busts with exactly 22. Only the dealer's cards
 * count: all one suit, all one colour, or anything else.
 */
export const PUSH22_PAYS = { suited: 50, colored: 21, other: 8 } as const;
export type Push22Kind = keyof typeof PUSH22_PAYS;

/** Pot of Gold: paid by how many Free Bets the player ends up with (5 or more pays the top line). */
export const POT_OF_GOLD_PAYS = [
  { freeBets: 1, pays: 3 },
  { freeBets: 2, pays: 12 },
  { freeBets: 3, pays: 30 },
  { freeBets: 4, pays: 50 },
  { freeBets: 5, pays: 100 },
] as const;

/** Most Pot of Gold coins a player can collect in a round (the top pay line). */
export const MAX_COINS = 5;

/** What Pot of Gold pays (to 1) for this many coins; 0 = the bet loses. */
export function potOfGoldPays(coins: number): number {
  if (coins <= 0) return 0;
  return POT_OF_GOLD_PAYS[Math.min(coins, MAX_COINS) - 1].pays;
}

// ---------- Trilux Bonus ----------
// A three-card poker hand from the player's first two cards and the dealer's up card.

export const TRILUX_PAYS = { miniRoyal: 100, straightFlush: 35, trips: 33, straight: 10, flush: 5 } as const;
export type TriluxKind = keyof typeof TRILUX_PAYS;
export const TRILUX_NAMES: Record<TriluxKind, string> = {
  miniRoyal: "Mini Royal",
  straightFlush: "Straight Flush",
  trips: "3 of a Kind",
  straight: "Straight",
  flush: "Flush",
};

/** The best Trilux hand in three cards, or null. Aces count high or low (A-2-3, Q-K-A). */
export function triluxKind(cards: Card[]): TriluxKind | null {
  if (cards.length !== 3) return null;
  const order = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
  const r = cards.map((c) => order.indexOf(c.rank)).sort((a, b) => a - b);
  const flush = cards.every((c) => c.suit === cards[0].suit);
  const trips = r[0] === r[2];
  const ace = r[0] === 0;
  const royal = ace && r[1] === 11 && r[2] === 12; // A, Q, K
  const straight = royal || (r[1] === r[0] + 1 && r[2] === r[1] + 1);
  if (royal && flush) return "miniRoyal";
  if (straight && flush) return "straightFlush";
  if (trips) return "trips";
  if (straight) return "straight";
  if (flush) return "flush";
  return null;
}

const isRed = (c: Card) => c.suit === "hearts" || c.suit === "diamonds";

/** Each side bet's best odds (its top pay line): winning at these is a jackpot. */
export const SIDE_BET_TOP_PAYS: Record<SideBet, number> = {
  push22: Math.max(...Object.values(PUSH22_PAYS)),
  potOfGold: potOfGoldPays(MAX_COINS),
  trilux: Math.max(...Object.values(TRILUX_PAYS)),
};

/**
 * This round's settled bets, each on its own, for the big-win rules (shared/wins.ts).
 * Hands are paid evens (or 3 to 2), so in practice it's the side bets that count.
 */
export function wonBets(seats: (Seat | null)[]): WonBet[] {
  const out: WonBet[] = [];
  for (const s of seats) {
    if (!s || s.roundNet == null) continue;
    const add = (bet: number, net: number | null, top = false) => {
      if (bet > 0 && net != null) out.push({ userId: s.userId, username: s.username, bet, net, top });
    };
    for (const h of s.hands) add(h.bet + h.freeBet, h.net);
    for (const side of SIDE_BETS) {
      const { bet, net } = s.sides[side];
      add(bet, net, net === bet * SIDE_BET_TOP_PAYS[side]);
    }
    if (s.insurance) add(s.insurance.bet, s.insurance.net);
  }
  return out;
}

/** How the dealer's 22 qualifies for Push 22, or null if the dealer didn't end on 22. */
export function push22Kind(dealer: Card[]): Push22Kind | null {
  if (handValue(dealer).total !== 22) return null;
  if (dealer.every((c) => c.suit === dealer[0].suit)) return "suited";
  if (dealer.every((c) => isRed(c) === isRed(dealer[0]))) return "colored";
  return "other";
}

// ---------- Testing rigs (admin only) ----------

/** Force the dealer to end on 22: any suits, or a particular Push 22 line. */
export type Push22Rig = "any" | Push22Kind;

/** Deal the dealer an Ace up (for testing insurance), with or without blackjack underneath. */
export type DealerAceRig = "blackjack" | "noBlackjack";

export interface TestRigs {
  /** Players dealt endless pairs: every card they get this round is the same rank. */
  unlimitedSplits: number[];
  /** Dealer ends on 22 every round (null = off). */
  push22: Push22Rig | null;
  /** Dealer shows an Ace every round (null = off). The Push 22 rig wins if both are on. */
  dealerAce: DealerAceRig | null;
  /**
   * Players' first two cards, chosen by rank (null = dealt normally). These cards are
   * made up (random suit), not taken from the shoe: the shoe, its order and the count
   * are untouched. Keyed by user id.
   */
  fixedCards: Record<number, FixedCards>;
  /**
   * The dealer's up card, by rank (null = off). Made up like fixedCards, so the shoe
   * is untouched. The Push 22 and dealer Ace rigs win if they're on too.
   */
  dealerUp: Rank | null;
  /**
   * Trilux Bonus hand to deal every round (null = off): the dealer's up card and the
   * first two cards of everyone with a Trilux bet are made up to form it. Made up
   * like fixedCards, so the shoe is untouched. Wins over the other rigs.
   */
  trilux: TriluxKind | null;
}

/** Ranks for a player's first and second card (null = dealt normally). */
export type FixedCards = [Rank | null, Rank | null];

/** The betting spots in front of each seat, left to right as the player sees them. */
export const BET_SPOTS = ["push22", "main", "potOfGold", "trilux"] as const;
export type BetSpot = (typeof BET_SPOTS)[number];
export type SideBet = Exclude<BetSpot, "main">;
export const SIDE_BETS: SideBet[] = ["push22", "potOfGold", "trilux"];
export type Bets = Record<BetSpot, number>;

export const noBets = (): Bets => ({ push22: 0, main: 0, potOfGold: 0, trilux: 0 });
export const betTotal = (b: Bets) => b.push22 + b.main + b.potOfGold + b.trilux;
export const spotMax = (spot: BetSpot) => (spot === "main" ? BJ_RULES.maxBet : BJ_RULES.sideBetMax);

export interface SideBetState {
  bet: number;
  /** Won (+) or lost (−) once settled; 0 = returned. */
  net: number | null;
  /** The hand that won it, e.g. "Straight Flush" (Trilux Bonus). */
  hand?: string;
}

export type Phase = "waiting" | "betting" | "dealing" | "insurance" | "playing" | "dealer" | "settled";
export type HandResult = "blackjack" | "win" | "push" | "lose" | "bust";
export type Action = "hit" | "stand" | "double" | "split";

/**
 * Insurance: offered when the dealer shows an Ace. A side bet of half the main
 * bet that the dealer has blackjack; it pays 2 to 1. With a blackjack of your
 * own it's "even money": a guaranteed 1 to 1 win.
 */
export interface Insurance {
  /** Has the player answered yet (or run out of time)? */
  decided: boolean;
  /** 0 = declined. */
  bet: number;
  /** Won (+) or lost (−) once the dealer has peeked. */
  net: number | null;
}

/** Insurance pays 2 to 1. */
export const INSURANCE_PAYS = 2;

/** What insurance costs: half the main bet. */
export function insuranceCost(seat: Seat) {
  return Math.floor((seat.hands[0]?.bet ?? 0) / 2);
}

export interface Hand {
  cards: Card[];
  bet: number;
  doubled: boolean;
  done: boolean;
  fromSplit: boolean;
  splitAces: boolean;
  result: HandResult | null;
  /**
   * Free Bet chips the house put on this hand (free doubles, free splits).
   * They're paid if the hand wins, but cost nothing if it loses. `bet` is
   * only the player's own money.
   */
  freeBet: number;
  /** Chips won (+) or lost (−) on this hand once settled. */
  net: number;
}

export interface Seat {
  userId: number;
  username: string;
  /** Bets being placed for the next round. */
  bets: Bets;
  /** Previous round's bets, for "Repeat bet". */
  lastBets: Bets;
  /** Side bets in play this round (bet 0 = none). */
  sides: Record<SideBet, SideBetState>;
  ready: boolean;
  /** Hands this round (empty = sitting out). */
  hands: Hand[];
  roundNet: number | null;
  connected: boolean;
  /** Left mid-round; the seat is freed once the round settles. */
  leaving: boolean;
  /** A test bot controlled by the server. */
  bot?: boolean;
  /** Testing rig: every card this round is the same rank, and splits never run out. */
  unlimitedSplits?: boolean;
  /** Pot of Gold coins this round: one per free double or free split, up to MAX_COINS. */
  coins: number;
  /** This round's insurance, when the dealer showed an Ace (null = not offered). */
  insurance: Insurance | null;
}

/** What players and spectators are sent. The dealer's hole card is hidden. */
export interface BlackjackView {
  phase: Phase;
  seats: (Seat | null)[];
  dealer: (Card | null)[]; // null = face-down card
  dealerTotal: number | null;
  turn: { seat: number; hand: number } | null;
  timer: { remainingMs: number; totalMs: number } | null;
  shoe: ShoeInfo;
  /** Which table this is (its rules and side bets). */
  variant: BlackjackVariantId;
  /** How fast the table plays (the server sets the pace; see SPEEDS). */
  speed: Speed;
}

/** What a player at the table can see of the shoe: how much is left, and the Hi-Lo count. */
export interface ShoeInfo {
  /** Decks left in the shoe, to the nearest half deck (as judged from the discard tray). */
  decksLeft: number;
  /** Exact cards left in the shoe (for the deck icons, which fade card by card). */
  cardsLeft: number;
  /** Hi-Lo running count of every card seen since the shuffle. */
  runningCount: number;
  /** Running count per deck left (one decimal). */
  trueCount: number;
}

/** Hi-Lo: low cards (2-6) leaving the shoe help the player (+1), tens and aces hurt (-1). */
export function hiLo(c: Card): number {
  const p = cardPoints(c);
  return p <= 6 ? 1 : p >= 10 ? -1 : 0;
}

export interface RoundResult {
  userId: number;
  net: number;
}

// ---------- Hand math ----------

export function cardPoints(c: Card): number {
  if (c.rank === "A") return 11;
  if (c.rank === "J" || c.rank === "Q" || c.rank === "K") return 10;
  return Number(c.rank);
}

/** Best total for a hand; `soft` means an ace is still counted as 11. */
export function handValue(cards: Card[]): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    total += cardPoints(c);
    if (c.rank === "A") aces++;
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return { total, soft: aces > 0 };
}

export function isBlackjack(cards: Card[]) {
  return cards.length === 2 && handValue(cards).total === 21;
}

/** A natural blackjack (21 on a split hand doesn't count). */
export function isNatural(hand: Hand) {
  return !hand.fromSplit && isBlackjack(hand.cards);
}

/** How fast the table plays: 1 (slowest) to 4 (fastest). 3 is the normal pace. */
export const SPEEDS = [1, 2, 3, 4] as const;
export type Speed = (typeof SPEEDS)[number];
export const DEFAULT_SPEED: Speed = 3;

/** The blackjack tables: Free Bet, and plain blackjack at Trilux (for now). */
export type BlackjackVariantId = "free-bet" | "trilux";
export interface BlackjackVariant {
  /** Free doubles and splits, and a dealer 22 pushes every hand still standing. */
  freeBet: boolean;
  /** The side bets offered. */
  sideBets: SideBet[];
  /** The rules printed across the felt. */
  print: string;
  /** A house rule printed under the status ("\n" breaks a line). Free Bet prints its own pair of rules instead. */
  feltRule?: string;
  /** The pay tables printed either side of the dealer. */
  odds: [SideBet, SideBet] | null;
}
export const BJ_VARIANTS: Record<BlackjackVariantId, BlackjackVariant> = {
  "free-bet": {
    freeBet: true,
    sideBets: ["push22", "potOfGold"],
    print: "Dealer hits soft 17 and will push with a total of 22",
    odds: ["push22", "potOfGold"],
  },
  trilux: {
    freeBet: false,
    sideBets: ["trilux"],
    print: "Blackjack pays 3 to 2 · Dealer hits soft 17",
    feltRule: "First 2 player cards and dealer up card\nmake a 3-card hand",
    odds: ["trilux", "trilux"],
  },
};

/** Free double: any two-card hard 9, 10 or 11. */
export function isFreeDouble(hand: Hand | undefined) {
  if (!hand || hand.cards.length !== 2 || hand.splitAces) return false;
  const v = handValue(hand.cards);
  return !v.soft && v.total >= 9 && v.total <= 11;
}

/** Free split: any pair except 10-value cards. */
export function isFreeSplit(hand: Hand | undefined) {
  if (!hand || hand.cards.length !== 2) return false;
  const p = cardPoints(hand.cards[0]);
  return p === cardPoints(hand.cards[1]) && p !== 10;
}

/** Which actions the player may take on this hand right now. */
export function availableActions(seat: Seat | null | undefined, hand: Hand | undefined): Action[] {
  if (!seat || !hand || hand.done) return [];
  const actions: Action[] = ["hit", "stand"];
  // A freshly split hand has one card: the player chooses to hit it (or, oddly, stand).
  if (hand.cards.length < 2) return actions;
  if (hand.cards.length === 2 && !hand.splitAces) {
    actions.push("double");
    if (
      (seat.hands.length < BJ_RULES.maxHands || seat.unlimitedSplits) &&
      cardPoints(hand.cards[0]) === cardPoints(hand.cards[1])
    ) {
      actions.push("split");
    }
  }
  return actions;
}

const noSides = (): Record<SideBet, SideBetState> => ({
  push22: { bet: 0, net: null },
  potOfGold: { bet: 0, net: null },
  trilux: { bet: 0, net: null },
});

function newHand(bet: number, extra: Partial<Hand> = {}): Hand {
  return {
    cards: [],
    bet,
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

// ---------- The table ----------

export class BlackjackGame {
  phase: Phase = "waiting";
  seats: (Seat | null)[] = Array.from({ length: BJ_RULES.seats }, () => null);
  dealer: Card[] = [];
  holeHidden = true;
  turn: { seat: number; hand: number } | null = null;

  private shoe: Card[] = [];
  private readonly shoeSize = BJ_RULES.decks * 52;
  /** Hi-Lo count of every card dealt off the shoe since the last shuffle (hole card included). */
  private runningCount = 0;
  /** Whether the dealer's hole card came off this shoe (and so is in runningCount). */
  private holeFromShoe = false;

  /** Testing rigs, set by an admin. They take effect from the next deal. */
  rigs: TestRigs = { unlimitedSplits: [], push22: null, dealerAce: null, fixedCards: {}, dealerUp: null, trilux: null };
  /** This round's Trilux rig: the dealer's up card and two player cards that make the hand. */
  private triluxPlan: { up: Card; player: [Card, Card] } | null = null;
  /** This round's rigged rank for each unlimited-splits player. */
  private rigRanks = new Map<number, Rank>();
  /** This round's rigged dealer cards, dealt in order. */
  private rigDealer: Card[] = [];
  /** Who gets each card still to be dealt this round: a seat index, or the dealer. */
  private dealQueue: (number | "dealer")[] = [];
  private results: RoundResult[] | null = null;
  /**
   * Each player's bets in the order they were placed, so the last one can be
   * taken back: per spot, plus which spot each bet went on.
   */
  private betHistory = new Map<number, { spots: Record<BetSpot, number[]>; order: BetSpot[] }>();

  private history(userId: number) {
    let h = this.betHistory.get(userId);
    if (!h) this.betHistory.set(userId, (h = { spots: { push22: [], main: [], potOfGold: [], trilux: [] }, order: [] }));
    return h;
  }

  private readonly rules: BlackjackVariant;
  /** The table's pace, kept here so it's sent with the rest of the table. */
  speed: Speed = DEFAULT_SPEED;

  constructor(
    private random: () => number = Math.random,
    readonly variant: BlackjackVariantId = "free-bet",
  ) {
    this.rules = BJ_VARIANTS[variant];
    this.shuffle();
  }

  private shuffle() {
    const shoe: Card[] = [];
    for (let d = 0; d < BJ_RULES.decks; d++)
      for (const suit of SUITS) for (const rank of RANKS) shoe.push({ rank, suit });
    for (let i = shoe.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [shoe[i], shoe[j]] = [shoe[j], shoe[i]];
    }
    this.shoe = shoe;
    this.runningCount = 0;
    this.holeFromShoe = false;
  }

  /**
   * Testing (admin): move the count one step by taking a low card (2-6, +1) or high
   * card (10-A, -1) out of the shoe, as if it had been dealt. It comes from the
   * bottom of the shoe (mostly past the cut card), so the cards about to be dealt
   * don't change: only the count does.
   */
  adjustCount(dir: 1 | -1): string | null {
    // The shoe deals from the end of the array, so its bottom is the start.
    for (let i = 0; i < this.shoe.length; i++) {
      if (hiLo(this.shoe[i]) === dir) {
        this.shoe.splice(i, 1);
        this.runningCount += dir;
        return null;
      }
    }
    return `No ${dir > 0 ? "low" : "high"} cards left in the shoe`;
  }

  /** Testing (admin): a fresh shuffled shoe right now, count back to 0. Cards on the table stay. */
  reshuffle() {
    this.shuffle();
  }

  /** Reshuffle once the shoe is dealt down to the cut card. */
  private shuffleIfDue() {
    if (this.shoe.length < this.shoeSize * (1 - BJ_RULES.penetration)) this.shuffle();
  }

  private draw(): Card {
    if (this.shoe.length === 0) this.shuffle();
    const c = this.shoe.pop()!;
    this.runningCount += hiLo(c);
    return c;
  }

  /** Cards for a rigged Trilux hand: the dealer's up card and two player cards. */
  private planTrilux(kind: TriluxKind): { up: Card; player: [Card, Card] } {
    const suit = this.randomSuit();
    const other = (not: Suit[]) => this.randomSuit(SUITS.filter((x) => !not.includes(x)));
    const c = (rank: Rank, s: Suit = suit): Card => ({ rank, suit: s });
    switch (kind) {
      case "miniRoyal":
        return { up: c("Q"), player: [c("A"), c("K")] };
      case "straightFlush":
        return { up: c("9"), player: [c("7"), c("8")] };
      case "trips":
        return { up: c("7"), player: [c("7", other([suit])), c("7", other([suit]))] };
      case "straight": {
        const s2 = other([suit]);
        return { up: c("9"), player: [c("7", s2), c("8", other([s2]))] };
      }
      case "flush":
        return { up: c("K"), player: [c("2"), c("9")] };
    }
  }

  private randomSuit(from: readonly Suit[] = SUITS): Suit {
    return from[Math.floor(this.random() * from.length)];
  }

  /** A card for a player: their rigged rank if they have one, else off the shoe. */
  private drawFor(s: Seat): Card {
    const rank = this.rigRanks.get(s.userId);
    return rank ? { rank, suit: this.randomSuit() } : this.draw();
  }

  /** A card for the dealer: the rigged 22 if there is one, else off the shoe. */
  private drawDealer(): Card {
    const first = this.dealer.length === 0;
    const up = first && this.rigs.dealerUp;
    const rigged =
      (first && this.triluxPlan?.up) ||
      (this.rigDealer.shift() ?? (up ? { rank: up, suit: this.randomSuit() } : undefined));
    const c = rigged ?? this.draw();
    if (this.dealer.length === 1) this.holeFromShoe = !rigged; // after draw(): a reshuffle there clears it
    return c;
  }

  /**
   * A dealer hand that plays out to exactly 22 under the house rules
   * (no blackjack, draws to 17), with suits to match the Push 22 line asked for.
   */
  private riggedDealer22(rig: Push22Rig): Card[] {
    for (;;) {
      const cards: Card[] = [];
      for (;;) {
        const v = handValue(cards);
        const draws = cards.length < 2 || v.total < 17 || (v.total === 17 && v.soft && BJ_RULES.dealerHitsSoft17);
        if (!draws) break;
        cards.push({ rank: RANKS[Math.floor(this.random() * RANKS.length)], suit: "spades" });
      }
      if (handValue(cards).total !== 22 || isBlackjack(cards.slice(0, 2))) continue;

      if (rig === "suited") {
        const suit = this.randomSuit();
        for (const c of cards) c.suit = suit;
      } else if (rig === "colored") {
        const pair: Suit[] = this.random() < 0.5 ? ["hearts", "diamonds"] : ["clubs", "spades"];
        for (const c of cards) c.suit = this.randomSuit(pair);
        // Same colour but not all one suit (that would be the suited line).
        if (cards.every((c) => c.suit === cards[0].suit)) cards[1].suit = pair.find((x) => x !== cards[0].suit)!;
      } else if (rig === "other") {
        for (const c of cards) c.suit = this.randomSuit();
        // Mix the colours.
        cards[1].suit = isRed(cards[0]) ? this.randomSuit(["clubs", "spades"]) : this.randomSuit(["hearts", "diamonds"]);
      } else {
        for (const c of cards) c.suit = this.randomSuit();
      }
      return cards;
    }
  }

  /** The dealer's first two cards: an Ace up, and a hole card that does or doesn't make blackjack. */
  private riggedAceUp(rig: DealerAceRig): Card[] {
    const pick = (ranks: Rank[]) => ranks[Math.floor(this.random() * ranks.length)];
    const hole = rig === "blackjack" ? pick(["10", "J", "Q", "K"]) : pick(["2", "3", "4", "5", "6", "7", "8", "9", "A"]);
    return [
      { rank: "A", suit: this.randomSuit() },
      { rank: hole, suit: this.randomSuit() },
    ];
  }

  seatIndexOf(userId: number) {
    return this.seats.findIndex((s) => s?.userId === userId);
  }

  seatOf(userId: number) {
    const i = this.seatIndexOf(userId);
    return i < 0 ? null : this.seats[i];
  }

  /** Players currently at the table (not counting ones who've left mid-round). */
  players() {
    return this.seats.filter((s): s is Seat => !!s && !s.leaving);
  }

  // ----- Seating -----

  /** Take a seat (or reclaim your existing one). Returns the seat index or an error. */
  sit(userId: number, username: string): number | string {
    const existing = this.seatIndexOf(userId);
    if (existing >= 0) {
      const s = this.seats[existing]!;
      s.connected = true;
      s.leaving = false;
      return existing;
    }
    const free = this.seats.findIndex((s) => s === null);
    if (free < 0) return "The table is full";
    this.seats[free] = {
      userId,
      username,
      bets: noBets(),
      lastBets: noBets(),
      sides: noSides(),
      ready: false,
      hands: [],
      roundNet: null,
      connected: true,
      coins: 0,
      insurance: null,
      leaving: false,
    };
    return free;
  }

  /**
   * Leave the table. Mid-round the seat frees after settling, and the hands are still
   * played out: when their turn comes the clock runs as usual, then they stand (see
   * standAll). A bot's hands stand straight away.
   */
  leave(userId: number) {
    const i = this.seatIndexOf(userId);
    if (i < 0) return;
    const s = this.seats[i]!;
    if (s.hands.length > 0 && this.phase !== "waiting" && this.phase !== "betting") {
      s.leaving = true;
      if (s.bot) {
        for (const h of s.hands) h.done = true;
        if (this.phase === "playing" && this.turn?.seat === i) this.advance();
      }
    } else {
      this.seats[i] = null;
    }
    this.betHistory.delete(userId);
  }

  // ----- Betting -----

  private bettingSeat(userId: number): Seat | string {
    if (this.phase !== "waiting" && this.phase !== "betting") return "Bets are closed";
    return this.seatOf(userId) ?? "You're not seated";
  }

  addBet(userId: number, amount: number, spot: BetSpot = "main"): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    if (!BET_SPOTS.includes(spot)) return "Invalid bet spot";
    if (spot !== "main" && !this.rules.sideBets.includes(spot)) return "That side bet isn't offered at this table";
    if (!Number.isInteger(amount) || amount <= 0) return "Invalid bet";
    // Going over the limit bets up to the limit; only a spot already at the max refuses.
    const max = spotMax(spot);
    amount = Math.min(amount, max - s.bets[spot]);
    if (amount <= 0) return `Max ${spot === "main" ? "bet" : "side bet"} is ${max.toLocaleString()}`;
    s.bets[spot] += amount;
    const h = this.history(userId);
    h.spots[spot].push(amount);
    h.order.push(spot);
    s.ready = false;
    this.phase = "betting";
    return null;
  }

  /** Take back the last bet placed on a spot, or the last bet anywhere when no spot is given. */
  undoBet(userId: number, spot?: BetSpot): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    const h = this.history(userId);
    if (spot === undefined) {
      spot = h.order.at(-1) ?? BET_SPOTS.find((b) => s.bets[b] > 0);
      if (!spot) return "No bets to take back";
    }
    if (!BET_SPOTS.includes(spot)) return "Invalid bet spot";
    const last = h.spots[spot].pop() ?? s.bets[spot];
    if (!last) return "Nothing to take back there";
    const i = h.order.lastIndexOf(spot);
    if (i >= 0) h.order.splice(i, 1);
    s.bets[spot] = Math.max(0, s.bets[spot] - last);
    s.ready = false;
    return null;
  }

  /** Clear one spot, or every spot when none is given. */
  clearBet(userId: number, spot?: BetSpot): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    if (spot === undefined) {
      s.bets = noBets();
      this.betHistory.delete(userId);
    } else if (BET_SPOTS.includes(spot)) {
      s.bets[spot] = 0;
      const h = this.history(userId);
      h.spots[spot] = [];
      h.order = h.order.filter((b) => b !== spot);
    } else return "Invalid bet spot";
    s.ready = false;
    return null;
  }

  repeatBet(userId: number): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    if (!betTotal(s.lastBets)) return "No previous bet";
    s.bets = { ...s.lastBets };
    // A repeated bet counts as one bet per spot.
    const h = this.history(userId);
    h.order = BET_SPOTS.filter((b) => s.bets[b] > 0);
    for (const spot of BET_SPOTS) h.spots[spot] = s.bets[spot] ? [s.bets[spot]] : [];
    // Repeating counts as pressing Deal too (the last round's main bet always meets the minimum).
    s.ready = true;
    this.phase = "betting";
    return null;
  }

  setReady(userId: number): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    if (s.bets.main < BJ_RULES.minBet)
      return betTotal(s.bets) ? `Side bets need a main bet of at least ${BJ_RULES.minBet}` : `Minimum bet is ${BJ_RULES.minBet}`;
    s.ready = true;
    return null;
  }

  /** Everyone at the table has bet and pressed Deal, so the round can start early. */
  allReady() {
    const players = this.players().filter((s) => s.connected);
    return players.length > 0 && players.every((s) => s.ready);
  }

  // ----- Playing a round -----

  /** Deal a new round to everyone with a valid bet. Returns false if nobody bet. */
  startRound(): boolean {
    if (this.phase !== "waiting" && this.phase !== "betting") return false;
    const anyBets = this.players().some((s) => s.bets.main >= BJ_RULES.minBet);
    if (!anyBets) {
      this.phase = "waiting";
      return false;
    }

    this.shuffleIfDue();

    for (const s of this.seats) {
      if (!s) continue;
      s.sides = noSides();
      s.coins = 0;
      s.insurance = null;
      // Side bets only play alongside a main bet; without one, everything stays off the table.
      if (s.bets.main >= BJ_RULES.minBet && !s.leaving) {
        s.hands = [newHand(s.bets.main)];
        for (const side of SIDE_BETS) s.sides[side].bet = s.bets[side];
        s.lastBets = s.bets;
      } else {
        s.hands = [];
      }
      s.bets = noBets();
      s.ready = false;
      s.roundNet = null;
      this.betHistory.delete(s.userId);
    }

    // Testing rigs for this round. Aces are left out of the endless pairs:
    // split aces take one card each, which would end the run.
    this.rigRanks.clear();
    for (const s of this.seats) {
      if (!s) continue;
      s.unlimitedSplits = s.hands.length > 0 && this.rigs.unlimitedSplits.includes(s.userId);
      if (s.unlimitedSplits) this.rigRanks.set(s.userId, RANKS[Math.floor(this.random() * (RANKS.length - 1))]);
    }
    this.rigDealer = this.rigs.push22
      ? this.riggedDealer22(this.rigs.push22)
      : this.rigs.dealerAce
        ? this.riggedAceUp(this.rigs.dealerAce)
        : [];
    this.triluxPlan = this.rigs.trilux ? this.planTrilux(this.rigs.trilux) : null;
    // The Trilux rig picks the up card; the rest of the rigged dealer hand is dropped.
    if (this.triluxPlan) this.rigDealer = [];

    this.dealer = [];
    this.holeHidden = true;
    this.results = null;
    this.turn = null;

    // Cards go out one at a time like a real table: each player right to left
    // (seat order), then the dealer, twice round. dealNext() deals each one.
    this.dealQueue = [];
    for (let round = 0; round < 2; round++) {
      this.seats.forEach((s, i) => s?.hands.length && this.dealQueue.push(i));
      this.dealQueue.push("dealer");
    }
    this.phase = "dealing";
    return true;
  }

  /** Deal the next card of the opening deal. Once the last one is out, play begins. */
  dealNext() {
    if (this.phase !== "dealing") return;
    const to = this.dealQueue.shift();
    if (to === "dealer") this.dealer.push(this.drawDealer());
    else if (to !== undefined) {
      const s = this.seats[to];
      if (s?.hands.length) {
        const cards = s.hands[0].cards;
        // A rigged first or second card is made up rather than dealt, so the shoe is untouched.
        const fixed = this.rigs.fixedCards[s.userId]?.[cards.length];
        const tri = s.sides.trilux.bet ? this.triluxPlan?.player[cards.length] : undefined;
        cards.push(tri ? { ...tri } : fixed ? { rank: fixed, suit: this.randomSuit() } : this.drawFor(s));
      }
    }
    if (this.dealQueue.length === 0) this.finishDeal();
  }

  /** Deal the whole opening hand at once (tests and tools). */
  dealAll() {
    while (this.phase === "dealing") this.dealNext();
  }

  /** All cards are out: offer insurance if the dealer shows an Ace, else peek and play. */
  private finishDeal() {
    // The Trilux Bonus is decided by the opening cards, so it's paid (or lost) right away.
    for (const s of this.seats) {
      const t = s?.sides.trilux;
      if (!s || !t?.bet || !s.hands.length) continue;
      const kind = triluxKind([...s.hands[0].cards, this.dealer[0]]);
      t.net = kind ? t.bet * TRILUX_PAYS[kind] : -t.bet;
      if (kind) t.hand = TRILUX_NAMES[kind];
    }
    // Dealer shows an Ace: everyone in the hand is offered insurance before the peek.
    if (this.dealer[0].rank === "A") {
      this.phase = "insurance";
      for (const s of this.seats) if (s?.hands.length) s.insurance = { decided: false, bet: 0, net: null };
      return;
    }
    this.phase = "playing";
    this.peek();
  }

  /** Take (or turn down) insurance. */
  insure(userId: number, take: boolean): string | null {
    if (this.phase !== "insurance") return "Insurance isn't on offer";
    const s = this.seatOf(userId);
    if (!s?.insurance || s.leaving) return "You're not in this hand";
    if (s.insurance.decided) return "You've already decided";
    s.insurance.decided = true;
    s.insurance.bet = take ? insuranceCost(s) : 0;
    return null;
  }

  /** Everyone still at the table has answered the insurance offer. */
  allInsured() {
    return this.seats.every((s) => !s?.insurance || s.leaving || s.insurance.decided);
  }

  /** Insurance closes (anyone who didn't answer declines), then the dealer peeks. */
  closeInsurance() {
    if (this.phase !== "insurance") return;
    for (const s of this.seats) if (s?.insurance && !s.insurance.decided) s.insurance.decided = true;
    this.phase = "playing";
    this.peek();
  }

  /** Dealer peeks for blackjack when showing an ace or a 10: if so the round ends now. */
  private peek() {
    if (cardPoints(this.dealer[0]) >= 10 && isBlackjack(this.dealer)) {
      this.settle();
      return;
    }
    // No blackjack: insurance is lost straight away and play goes on.
    for (const s of this.seats) if (s?.insurance?.bet) s.insurance.net = -s.insurance.bet;
    this.advance();
  }

  /** Move the turn to the next hand that still needs to act, or hand over to the dealer. */
  private advance() {
    let si = this.turn?.seat ?? 0;
    let hi = this.turn?.hand ?? 0;
    for (; si < this.seats.length; si++, hi = 0) {
      const s = this.seats[si];
      if (!s) continue;
      for (; hi < s.hands.length; hi++) {
        const h = s.hands[hi];
        if ((s.leaving && s.bot) || handValue(h.cards).total >= 21) h.done = true;
        if (!h.done) {
          this.turn = { seat: si, hand: hi };
          return;
        }
      }
    }
    this.turn = null;
    this.phase = "dealer";
    this.holeHidden = false;
  }

  /**
   * `aimedAt` is the hand the player was looking at when they acted (its index and
   * card count). If the turn has moved on since, say a double-clicked Stand whose
   * second click lands after the first moved play to the next hand, the action is
   * dropped instead of being applied to a hand the player hasn't seen yet.
   */
  act(userId: number, action: Action, aimedAt?: { hand: number; cards: number }): string | null {
    if (this.phase !== "playing" || !this.turn) return "It's not your turn";
    const s = this.seats[this.turn.seat];
    if (!s || s.userId !== userId) return "It's not your turn";
    if (aimedAt && (aimedAt.hand !== this.turn.hand || aimedAt.cards !== s.hands[this.turn.hand]?.cards.length)) {
      return null; // stale: meant for a hand that's already been played
    }
    const h = s.hands[this.turn.hand];
    if (!availableActions(s, h).includes(action)) return "You can't do that right now";

    switch (action) {
      case "hit":
        h.cards.push(this.drawFor(s));
        // Split aces take one card each and no more.
        if (handValue(h.cards).total >= 21 || h.splitAces) h.done = true;
        break;
      case "stand":
        h.done = true;
        break;
      case "double": {
        // Doubling matches what's riding on the hand. A free double is the house's
        // money and earns a Pot of Gold coin; otherwise the player pays.
        const wager = h.bet + h.freeBet;
        if (this.rules.freeBet && isFreeDouble(h)) {
          h.freeBet += wager;
          this.addCoin(s);
        } else {
          h.bet += wager;
        }
        h.doubled = true;
        h.cards.push(this.drawFor(s));
        h.done = true;
        break;
      }
      case "split": {
        // The pair is pulled apart into two one-card hands. The new hand goes next
        // in play order (shown to the left). No cards are dealt: the player hits
        // (or stands) on each hand as they choose.
        // A free split puts the house's chips on the new hand and earns a coin;
        // splitting 10-values costs the player a matching bet.
        const aces = h.cards[0].rank === "A";
        const wager = h.bet + h.freeBet;
        const free = this.rules.freeBet && isFreeSplit(h);
        const second = newHand(free ? 0 : wager, {
          freeBet: free ? wager : 0,
          fromSplit: true,
          splitAces: aces,
          cards: [h.cards.pop()!],
        });
        if (free) this.addCoin(s);
        h.fromSplit = true;
        h.splitAces = aces;
        s.hands.splice(this.turn.hand + 1, 0, second);
        break;
      }
    }

    if (h.done) this.advance();
    return null;
  }

  /** A free double or split: one more Pot of Gold coin, up to the top pay line. */
  private addCoin(s: Seat) {
    s.coins = Math.min(MAX_COINS, s.coins + 1);
  }

  /** Turn timer ran out: stand the current hand. */
  autoStand() {
    if (this.phase !== "playing" || !this.turn) return;
    const h = this.seats[this.turn.seat]?.hands[this.turn.hand];
    if (h) h.done = true;
    this.advance();
  }

  /** Turn timer ran out on someone who's left: stand all their hands, not just this one. */
  standAll() {
    if (this.phase !== "playing" || !this.turn) return;
    for (const h of this.seats[this.turn.seat]?.hands ?? []) h.done = true;
    this.advance();
  }

  /** Whether the dealer must draw another card. */
  dealerNeedsCard(): boolean {
    if (this.phase !== "dealer") return false;
    // No need to draw if every player hand already busted or has a natural,
    // unless a Push 22 bet is riding on how the dealer's hand ends.
    const live = this.seats.some(
      (s) =>
        s?.sides.push22.bet ||
        s?.hands.some((h) => handValue(h.cards).total <= 21 && !isNatural(h)),
    );
    if (!live) return false;
    const v = handValue(this.dealer);
    return v.total < 17 || (v.total === 17 && v.soft && BJ_RULES.dealerHitsSoft17);
  }

  dealerDraw() {
    this.dealer.push(this.drawDealer());
  }

  /** Pay out every hand against the dealer. */
  settle(): RoundResult[] {
    this.holeHidden = false;
    const dealerTotal = handValue(this.dealer).total;
    const dealerBJ = isBlackjack(this.dealer);
    const results: RoundResult[] = [];

    for (const s of this.seats) {
      if (!s || s.hands.length === 0) continue;
      let net = 0;
      for (const h of s.hands) {
        const total = handValue(h.cards).total;
        const natural = isNatural(h);
        let r: HandResult;
        if (total > 21) r = "bust";
        else if (natural && !dealerBJ) r = "blackjack";
        else if (dealerBJ) r = natural ? "push" : "lose";
        // Free Bet's catch: a dealer 22 pushes every hand still standing (blackjacks are paid above).
        else if (dealerTotal === 22 && this.rules.freeBet) r = "push";
        else if (dealerTotal > 21 || total > dealerTotal) r = "win";
        else if (total === dealerTotal) r = "push";
        else r = "lose";

        h.result = r;
        h.done = true;
        h.net =
          r === "blackjack"
            ? Math.floor(h.bet * BJ_RULES.blackjackPayout)
            : r === "win"
              ? h.bet + h.freeBet // free chips are paid too
              : r === "push"
                ? 0
                : 0 - h.bet; // only the player's own chips are lost (0 - 0 avoids a -0)
        net += h.net;
      }
      // Side bets.
      const p22 = s.sides.push22;
      const kind = push22Kind(this.dealer);
      if (p22.bet) p22.net = kind ? p22.bet * PUSH22_PAYS[kind] : -p22.bet;
      // Pot of Gold pays on the coins collected, whatever happened to the hands.
      const pog = s.sides.potOfGold;
      if (pog.bet) pog.net = s.coins ? pog.bet * potOfGoldPays(s.coins) : -pog.bet;
      for (const side of SIDE_BETS) net += s.sides[side].net ?? 0;
      const ins = s.insurance;
      if (ins?.bet) {
        ins.net = dealerBJ ? ins.bet * INSURANCE_PAYS : -ins.bet;
        net += ins.net;
      }
      s.roundNet = net;
      results.push({ userId: s.userId, net });
    }

    this.phase = "settled";
    this.turn = null;
    this.results = results;
    return results;
  }

  /** Results from the last settle(), handed out once. */
  takeResults(): RoundResult[] | null {
    const r = this.results;
    this.results = null;
    return r;
  }

  /** Clear the table for the next round of betting. */
  resetRound() {
    for (let i = 0; i < this.seats.length; i++) {
      const s = this.seats[i];
      if (!s) continue;
      if (s.leaving) {
        this.seats[i] = null;
        continue;
      }
      s.hands = [];
      s.sides = noSides();
      s.coins = 0;
      s.insurance = null;
      s.roundNet = null;
      s.ready = false;
      s.unlimitedSplits = false;
    }
    this.rigRanks.clear();
    this.rigDealer = [];
    this.triluxPlan = null;
    this.dealer = [];
    this.turn = null;
    this.holeHidden = true;
    // Shuffle between rounds, so the count shown while betting is the one the next deal uses.
    this.shuffleIfDue();
    this.phase = this.players().some((s) => betTotal(s.bets) > 0) ? "betting" : "waiting";
  }

  view(timer: BlackjackView["timer"] = null): BlackjackView {
    const hidden = this.holeHidden && this.dealer.length >= 2;
    const dealer = hidden ? [this.dealer[0], null] : this.dealer;
    const shown = this.dealer.length ? (hidden ? [this.dealer[0]] : this.dealer) : null;
    return {
      phase: this.phase,
      seats: this.seats,
      dealer,
      dealerTotal: shown ? handValue(shown).total : null,
      turn: this.turn,
      timer,
      shoe: this.shoeInfo(hidden),
      variant: this.variant,
      speed: this.speed,
    };
  }

  private shoeInfo(holeHidden: boolean): ShoeInfo {
    // The hole card is counted once it's turned over, not before.
    const runningCount =
      this.runningCount - (holeHidden && this.holeFromShoe && this.dealer[1] ? hiLo(this.dealer[1]) : 0);
    const decksLeft = Math.round(this.shoe.length / 26) / 2;
    const trueCount = Math.round((runningCount / Math.max(0.5, decksLeft)) * 10) / 10;
    return { decksLeft, cardsLeft: this.shoe.length, runningCount, trueCount: trueCount || 0 };
  }
}
