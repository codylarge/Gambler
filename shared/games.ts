// The list of games on the floor. Shared by the client (to draw the buttons)
// and the server (to know which public tables exist).
export const GAMES = [
  { id: "free-bet", name: "Free Bet", live: true },
  { id: "trilux", name: "Trilux", live: false },
  { id: "pai-gow", name: "Pai Gow", live: false },
  { id: "baccarat", name: "Baccarat", live: false },
  { id: "craps", name: "Craps", live: false },
  { id: "roulette", name: "Roulette", live: false },
] as const;

export type GameId = (typeof GAMES)[number]["id"];

export function getGame(id: string | undefined) {
  return GAMES.find((g) => g.id === id);
}

/** A player (logged in, or a guest) shown at a table or in the online list. */
export interface PlayerSummary {
  id: number; // guests get negative ids
  username: string;
  guest?: boolean;
}

/** What the server tells each connection about itself. */
export interface SessionInfo {
  id: number;
  guest: boolean;
  /** Gets the testing tools (bots, rigged deals). */
  admin: boolean;
}

/** Guest seats are named Guest1, Guest2, ... so these can't be registered. */
export const GUEST_NAME = /^guest\d*$/i;

/** Testing tool: lets a seated admin add server-controlled bot players to a table. */
export const ENABLE_TEST_BOTS = true;

/** Number of seated players at each game's table, for the floor. */
export type FloorCounts = Record<GameId, number>;
