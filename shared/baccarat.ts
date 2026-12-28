// Baccarat: shared by the server (the table) and the client (drawing it).
// So far the table itself: seats to join, and bets to place on them. The game comes next.

export const BAC_RULES = {
  /** A mini baccarat table: seven players round one dealer. */
  seats: 7,
  /** The main bets' limits (Player, Banker and Tie together must reach the minimum). */
  minBet: 10,
  maxBet: 5000,
  /** The most on the side bet. */
  sideBetMax: 1000,
};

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
export const BAC_SIDE_BET_INFO: Record<BacSideBet, { name: string; art: string }> = {
  dragon: { name: "Dragon Bonus", art: "/assets/bets/dragon_bonus.webp" },
  panda: { name: "Panda 8", art: "/assets/bets/panda8.webp" },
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

export interface BaccaratSeat {
  userId: number;
  username: string;
  /** False while their connection has dropped (their seat is held for a while). */
  connected: boolean;
  /** A server-controlled test player. */
  bot?: boolean;
  /** Their bets for the coming round. */
  bets: BacBets;
  /** Which side bet their side bet box is on. */
  sideBet: BacSideBet;
}

export type BaccaratPhase = "waiting";

export interface BaccaratView {
  phase: BaccaratPhase;
  /** Seat 0 is the far left as the players see the table. */
  seats: (BaccaratSeat | null)[];
}
