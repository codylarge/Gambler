// Big wins, for every game: a bet won at 10 to 1 or better holds the end of the
// round a little longer. Hitting a bet's top pay line (the best odds it offers,
// e.g. Suited at Push 22) is a JACKPOT: announced on screen, and held longer still.

export const BIG_WIN_ODDS = 10;
/** Extra time at the end of the round (only the biggest win counts, not one per win). */
export const BIG_WIN_EXTRA_MS = 2_000;
export const JACKPOT_EXTRA_MS = 5_000;

/** One settled bet: what was staked and what it won (net, so 10 at 50 to 1 won 500). */
export interface WonBet {
  userId: number;
  username: string;
  bet: number;
  net: number;
  /** Paid at the bet's top pay line: a jackpot. */
  top?: boolean;
}

/** The odds a bet was paid at, e.g. 50 for 50 to 1 (0 if it didn't win). */
export const oddsOf = (b: Pick<WonBet, "bet" | "net">) => (b.bet > 0 && b.net > 0 ? b.net / b.bet : 0);

/** How much longer the end of the round lasts for these results. */
export function bigWinExtraMs(bets: Pick<WonBet, "bet" | "net" | "top">[]): number {
  if (bets.some(isJackpot)) return JACKPOT_EXTRA_MS;
  return bets.some((b) => oddsOf(b) >= BIG_WIN_ODDS) ? BIG_WIN_EXTRA_MS : 0;
}

const isJackpot = (b: Pick<WonBet, "bet" | "net" | "top">) => !!b.top && b.net > 0;

/** The jackpots to announce: one per player, with everything they won on top pay lines. */
export function jackpots(bets: WonBet[]): { userId: number; username: string; won: number }[] {
  const byPlayer = new Map<number, { userId: number; username: string; won: number }>();
  for (const b of bets) {
    if (!isJackpot(b)) continue;
    const j = byPlayer.get(b.userId) ?? { userId: b.userId, username: b.username, won: 0 };
    j.won += b.net;
    byPlayer.set(b.userId, j);
  }
  return [...byPlayer.values()];
}
