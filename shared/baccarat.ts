// Baccarat: shared by the server (the table) and the client (drawing it).
//
// No-commission ("EZ") baccarat, dealt from an 8-deck shoe. Two hands are dealt, Player
// and Banker, and you bet on which comes closest to 9 (or on a tie). Nobody makes any
// choices once the cards go out: whether each hand takes a third card is fixed by the
// rules below. Banker bets pay even money, except a Banker win with three cards totalling
// 7, which pushes. Two side bets: Dragon 7 (Banker wins with three cards totalling 7)
// and Panda 8 (Player wins with three cards totalling 8).

import { RANKS, SUITS, type Card, type Rank } from "./blackjack.js";
import type { WonBet } from "./wins.js";

export const BAC_RULES = {
  /** A mini baccarat table: seven players round one dealer. */
  seats: 7,
  /** The shoe. */
  decks: 8,
  /** Reshuffle (before a coup) once fewer than this many cards are left: the cut card. */
  cutCard: 14 + 52,
  /** The main bets' limits (Player, Banker and Tie together must reach the minimum). */
  minBet: 10,
  maxBet: 5000,
  /** The most on the side bet. */
  sideBetMax: 1000,
};

/** What each bet pays, to 1 (Player and Banker at even money; see bacSettle for pushes). */
export const BAC_PAYS = { player: 1, banker: 1, tie: 8, dragon: 40, panda: 25 } as const;

/** Where chips go in each seat's wedge: the main bets, then the side bet. */
export const BAC_BET_SPOTS = ["player", "banker", "tie", "side"] as const;
export type BacBetSpot = (typeof BAC_BET_SPOTS)[number];
export type BacBets = Record<BacBetSpot, number>;
export const BAC_SPOT_NAMES: Record<BacBetSpot, string> = {
  player: "Player",
  banker: "Banker",
  tie: "Tie",
  side: "Side bet",
};
/**
 * The side bets a seat can choose between (the side bet box shows one at a time, with
 * arrows to switch). Chips on the box count toward whichever is chosen.
 */
export const BAC_SIDE_BETS = ["dragon", "panda"] as const;
export type BacSideBet = (typeof BAC_SIDE_BETS)[number];
export const BAC_SIDE_BET_INFO: Record<BacSideBet, { name: string; art: string; wins: string }> = {
  dragon: { name: "Dragon 7", art: "/assets/bets/dragon_bonus.webp", wins: "Banker wins with three cards totalling 7" },
  panda: { name: "Panda 8", art: "/assets/bets/panda8.webp", wins: "Player wins with three cards totalling 8" },
};
/** The one chosen on sitting down. */
export const BAC_DEFAULT_SIDE_BET: BacSideBet = "dragon";

export const bacNoBets = (): BacBets => ({ player: 0, banker: 0, tie: 0, side: 0 });
export const bacBetTotal = (bets: BacBets) => BAC_BET_SPOTS.reduce((sum, b) => sum + bets[b], 0);
/** Player, Banker and Tie together: what has to reach the minimum (a side bet needs one). */
export const bacMainTotal = (bets: BacBets) => bets.player + bets.banker + bets.tie;

/**
 * The number printed by each seat, left to right as the players see the table: seat 1
 * is on the dealer's left (the players' right), as on a real table. There's no 4 (it
 * sounds like "death" in Chinese).
 */
export const BAC_SEAT_NUMBERS = [8, 7, 6, 5, 3, 2, 1];

/** Seats are filled from the middle out: 3 is the middle of seven. */
export const BAC_SEAT_ORDER = [3, 2, 4, 1, 5, 0, 6];

// ---------- The cards ----------

/** A fresh shoe, in order. */
export function bacShoe(decks = BAC_RULES.decks): Card[] {
  const shoe: Card[] = [];
  for (let d = 0; d < decks; d++) for (const suit of SUITS) for (const rank of RANKS) shoe.push({ rank, suit });
  return shoe;
}

/** A card's baccarat value: aces 1, 2-9 face value, tens and pictures 0. */
export function cardValue(rank: Rank): number {
  if (rank === "A") return 1;
  if (rank === "10" || rank === "J" || rank === "Q" || rank === "K") return 0;
  return Number(rank);
}

/** A hand's total: its cards added up, keeping only the last digit (7 + 8 = 15 counts as 5). */
export const handTotal = (cards: Card[]) => cards.reduce((sum, c) => sum + cardValue(c.rank), 0) % 10;

/** Does Player take a third card? On 0-5 yes, on 6 or 7 no. (Naturals are dealt with first.) */
export const playerDraws = (playerTotal: number) => playerTotal <= 5;

/**
 * Does Banker take a third card? If Player stood, Banker plays the same way (draws on 0-5).
 * If Player drew, it depends on Banker's total and the value of Player's third card:
 *   0-2: always draws
 *   3: draws unless Player's third card was an 8
 *   4: draws if it was 2-7
 *   5: draws if it was 4-7
 *   6: draws if it was 6 or 7
 *   7: stands
 */
export function bankerDraws(bankerTotal: number, playerThird: number | null): boolean {
  if (playerThird === null) return bankerTotal <= 5;
  if (bankerTotal <= 2) return true;
  if (bankerTotal === 3) return playerThird !== 8;
  if (bankerTotal === 4) return playerThird >= 2 && playerThird <= 7;
  if (bankerTotal === 5) return playerThird >= 4 && playerThird <= 7;
  if (bankerTotal === 6) return playerThird === 6 || playerThird === 7;
  return false;
}

/** The Banker drawing table for the rules page: for each Banker total, the Player third cards it draws against. */
export const BANKER_DRAWS_AGAINST: { total: string; draws: string; stands: string }[] = [
  { total: "0, 1, 2", draws: "Always", stands: "Never" },
  { total: "3", draws: "Anything but an 8", stands: "8" },
  { total: "4", draws: "2, 3, 4, 5, 6, 7", stands: "A, 8, 9, 10" },
  { total: "5", draws: "4, 5, 6, 7", stands: "A, 2, 3, 8, 9, 10" },
  { total: "6", draws: "6, 7", stands: "A, 2, 3, 4, 5, 8, 9, 10" },
  { total: "7", draws: "Never", stands: "Always" },
];

export type BacWinner = "player" | "banker" | "tie";

/** One round's cards ("a coup"), and how it came out. */
export interface BacCoup {
  player: Card[];
  banker: Card[];
  playerTotal: number;
  bankerTotal: number;
  winner: BacWinner;
  /** A two-card 8 or 9 for either hand: nobody draws. */
  natural: boolean;
  /** Banker won with three cards totalling 7: Banker bets push, Dragon 7 wins. */
  dragon7: boolean;
  /** Player won with three cards totalling 8: Panda 8 wins. */
  panda8: boolean;
}

/**
 * Play a coup, taking cards off the top of the shoe with `draw`. Dealt in order:
 * Player, Banker, Player, Banker, then Player's third card (if any), then Banker's.
 */
export function playCoup(draw: () => Card): BacCoup {
  const player = [draw()];
  const banker = [draw()];
  player.push(draw());
  banker.push(draw());
  const natural = handTotal(player) >= 8 || handTotal(banker) >= 8;
  if (!natural) {
    let playerThird: number | null = null;
    if (playerDraws(handTotal(player))) {
      const c = draw();
      player.push(c);
      playerThird = cardValue(c.rank);
    }
    if (bankerDraws(handTotal(banker), playerThird)) banker.push(draw());
  }
  const [playerTotal, bankerTotal] = [handTotal(player), handTotal(banker)];
  const winner: BacWinner = playerTotal > bankerTotal ? "player" : bankerTotal > playerTotal ? "banker" : "tie";
  return {
    player,
    banker,
    playerTotal,
    bankerTotal,
    winner,
    natural,
    dragon7: winner === "banker" && banker.length === 3 && bankerTotal === 7,
    panda8: winner === "player" && player.length === 3 && playerTotal === 8,
  };
}

/**
 * The order the cards are put out in (Player, Banker, Player, Banker, then the third
 * cards): each as [hand, index in that hand].
 */
export function dealSequence(coup: Pick<BacCoup, "player" | "banker">): ["player" | "banker", number][] {
  const seq: ["player" | "banker", number][] = [
    ["player", 0],
    ["banker", 0],
    ["player", 1],
    ["banker", 1],
  ];
  if (coup.player.length === 3) seq.push(["player", 2]);
  if (coup.banker.length === 3) seq.push(["banker", 2]);
  return seq;
}

/** One round, as the scoreboard remembers it. */
export type BacHand = Pick<BacCoup, "winner" | "natural" | "dragon7" | "panda8">;
export const bacHand = ({ winner, natural, dragon7, panda8 }: BacCoup): BacHand => ({ winner, natural, dragon7, panda8 });

// ---------- The scoreboard ----------
// As casinos show it, in two grids of six rows. The bead plate: every round in order,
// down each column then on to the next. The big road: each streak down a column of its
// own, a new column whenever the other side wins.

export const ROAD_ROWS = 6;

/** Where a round goes on the board (column, row from the top). */
export interface RoadCell {
  col: number;
  row: number;
  hand: BacHand;
}

/** The bead plate: every round in order, down a column of six, then the next column. */
export const beadPlate = (history: BacHand[]): RoadCell[] =>
  history.map((hand, i) => ({ col: Math.floor(i / ROAD_ROWS), row: i % ROAD_ROWS, hand }));

/**
 * The big road. Each streak runs down its own column; when the other side wins, it
 * starts at the top of the next column. A streak longer than the column turns right
 * along the bottom (or along the row above anything already in the way), the "dragon
 * tail". A tie doesn't break the streak: it goes in the current column like another win
 * for the side that's on a run (a tie first thing starts the first column).
 */
export function bigRoad(history: BacHand[]): RoadCell[] {
  const cells: RoadCell[] = [];
  const taken = new Set<string>();
  const key = (col: number, row: number) => `${col},${row}`;
  let side: "player" | "banker" | null = null; // whose streak it is
  let streakCol = -1; // the column the streak started in
  let pos: { col: number; row: number } | null = null;
  let tail = false; // the streak has turned right
  for (const hand of history) {
    const w = hand.winner;
    if (!pos || (w !== "tie" && side !== null && w !== side)) {
      // A new streak (or the very first round): the top of the next column.
      streakCol++;
      pos = { col: streakCol, row: 0 };
      tail = false;
      side = w === "tie" ? null : w;
    } else {
      if (w !== "tie") side = w;
      // Carry on down, or right once there's no more room down.
      const down = pos.row + 1 < ROAD_ROWS && !taken.has(key(pos.col, pos.row + 1));
      if (tail || !down) {
        tail = true;
        pos = { col: pos.col + 1, row: pos.row };
      } else pos = { col: pos.col, row: pos.row + 1 };
    }
    taken.add(key(pos.col, pos.row));
    cells.push({ ...pos, hand });
  }
  return cells;
}

/** The scoreboard's tallies. */
export function roadStats(history: BacHand[]) {
  const count = (f: (h: BacHand) => boolean) => history.filter(f).length;
  return {
    hands: history.length,
    banker: count((h) => h.winner === "banker"),
    player: count((h) => h.winner === "player"),
    tie: count((h) => h.winner === "tie"),
    natural: count((h) => h.natural),
    dragon7: count((h) => h.dragon7),
    panda8: count((h) => h.panda8),
  };
}

// ---------- Paying out ----------

/** How one bet did: what was on it and what it won (+) or lost (-). 0 is a push. */
export interface BacBetResult {
  bet: number;
  net: number;
}

/** How a seat's round went. */
export interface BacResult {
  player: BacBetResult | null;
  banker: BacBetResult | null;
  tie: BacBetResult | null;
  /** The side bet, if they made one, and which one it was. */
  side: (BacBetResult & { kind: BacSideBet }) | null;
  /** Won (+) or lost (-) on the round, everything together. */
  net: number;
}

/**
 * Pay a seat's bets on a coup.
 * Player: wins even money; pushes on a tie.
 * Banker: wins even money, but pushes on a Banker win with three cards totalling 7; pushes on a tie.
 * Tie: wins 8 to 1.
 * Dragon 7 / Panda 8: 40 / 25 to 1 when they hit.
 */
export function bacSettle(bets: BacBets, sideBet: BacSideBet, coup: BacCoup): BacResult {
  const tie = coup.winner === "tie";
  const one = (bet: number, net: number): BacBetResult | null => (bet ? { bet, net } : null);
  const player = one(bets.player, tie ? 0 : coup.winner === "player" ? bets.player * BAC_PAYS.player : -bets.player);
  const banker = one(
    bets.banker,
    tie || coup.dragon7 ? 0 : coup.winner === "banker" ? bets.banker * BAC_PAYS.banker : -bets.banker,
  );
  const tieBet = one(bets.tie, tie ? bets.tie * BAC_PAYS.tie : -bets.tie);
  const hit = sideBet === "dragon" ? coup.dragon7 : coup.panda8;
  const side = bets.side ? { kind: sideBet, bet: bets.side, net: hit ? bets.side * BAC_PAYS[sideBet] : -bets.side } : null;
  const net = [player, banker, tieBet, side].reduce((sum, r) => sum + (r?.net ?? 0), 0);
  return { player, banker, tie: tieBet, side, net };
}

/** A settled round's side bets, for the big-win pauses and jackpots (shared/wins.ts). */
export function bacWonBets(seats: (BaccaratSeat | null)[], results: (BacResult | null)[]): WonBet[] {
  return seats.flatMap((s, k) => {
    const r = results[k];
    if (!s || !r) return [];
    const who = { userId: s.userId, username: s.username };
    const won: WonBet[] = [];
    if (r.tie) won.push({ ...who, ...r.tie });
    // Each side bet only has the one pay line: hitting it is the jackpot.
    if (r.side) won.push({ ...who, bet: r.side.bet, net: r.side.net, top: true });
    return won;
  });
}

/** Admin testing: how every coup can be made to come out. */
export const BAC_RIGS = {
  player: "Player wins",
  banker: "Banker wins",
  tie: "Tie",
  natural: "A natural",
  dragon7: "Dragon 7",
  panda8: "Panda 8",
} as const;
export type BacRig = keyof typeof BAC_RIGS;

// ---------- Timing ----------

export const BAC_TIMING = {
  /**
   * Between rounds, the cards go out as soon as everyone seated has readied up, or
   * when this runs out (so one player can't hold up the table).
   */
  readyMs: 20_000,
  /** Before the first card, and between each of the first four. */
  cardMs: 650,
  /** The pause before a third card, so you can take in the first two. */
  thirdCardMs: 1_100,
  /** After the last card, before the result. */
  afterDealMs: 700,
  /** How long the result stays up before the table opens for the next round. */
  doneMs: 5_000,
};

/** When (ms into the deal) each card in the deal sequence is turned up. */
export function cardTimes(coup: Pick<BacCoup, "player" | "banker">): number[] {
  const times: number[] = [];
  let t = 0;
  dealSequence(coup).forEach((_, i) => {
    t += i < 4 ? BAC_TIMING.cardMs : BAC_TIMING.thirdCardMs;
    times.push(t);
  });
  return times;
}

/** How long the deal takes, from the first card to the result. */
export const bacDealMs = (coup: Pick<BacCoup, "player" | "banker">) => cardTimes(coup).at(-1)! + BAC_TIMING.afterDealMs;

// ---------- The table ----------

export interface BaccaratSeat {
  userId: number;
  username: string;
  /** False while their connection has dropped (their seat is held for a while). */
  connected: boolean;
  /** Left mid-round: their bets still play out, then the seat frees. */
  leaving?: boolean;
  /** A server-controlled test player. */
  bot?: boolean;
  /** Readied up for the next deal (bots always are). */
  ready: boolean;
  /** Their bets (for the coming round, or the one being played). */
  bets: BacBets;
  /** Last round's bets, for Repeat. */
  lastBets: BacBets;
  /** Which side bet their side bet box is on. */
  sideBet: BacSideBet;
}

/**
 * waiting: between rounds: players bet and ready up; the deal starts once they're all
 *   ready, or the timer runs out.
 * dealing: the cards are turned up one at a time (the coup is already decided).
 * done: the result's up and the bets are paid.
 */
export type BaccaratPhase = "waiting" | "dealing" | "done";

export interface BaccaratView {
  phase: BaccaratPhase;
  /** Counts up each deal, so clients can tell one round from the next. */
  round: number;
  /** Seat 0 is the far left as the players see the table. */
  seats: (BaccaratSeat | null)[];
  /** Which seats had a bet down when the cards went out: only they play the round. */
  inRound: boolean[];
  /**
   * This round's cards and result, once dealing has begun. It's all decided at the deal:
   * clients turn the cards up on the schedule (cardTimes), so don't give the result away early.
   */
  coup: BacCoup | null;
  /** Once the round's over: how each seat in it did. */
  results: (BacResult | null)[];
  /** Every round since the shoe was shuffled, oldest first: for the scoreboard. */
  history: BacHand[];
  /** Cards left in the shoe before the cut card comes out. */
  shoeLeft: number;
  /** Time left to ready up before the deal starts anyway, or how long the current step has left. */
  timer: { remainingMs: number; totalMs: number } | null;
}
