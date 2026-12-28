import type { Server } from "socket.io";
import type { GameId, PlayerSummary } from "../../../shared/games.js";
import {
  BAC_BET_SPOTS,
  BAC_DEFAULT_SIDE_BET,
  BAC_RULES,
  BAC_SIDE_BETS,
  bacNoBets,
  type BacBetSpot,
  type BacSideBet,
  type BaccaratSeat,
  type BaccaratView,
} from "../../../shared/baccarat.js";
import { BJ_TIMING } from "./blackjackTable.js";

interface Hooks {
  /** Bets settled: apply each player's win/loss. (Nothing's played yet.) */
  onSettle: (results: { userId: number; net: number }[]) => void;
  onSeatsChanged: () => void;
}

/** Seats are filled from the middle out, as at Pai Gow: 3 is the middle of seven. */
const SEAT_ORDER = [3, 2, 4, 1, 5, 0, 6];

/**
 * The public Baccarat table. So far it's just seating: people (and test bots) take a
 * seat, keep it through a dropped connection for a little while, and leave. The game
 * itself comes next.
 */
export class BaccaratTable {
  readonly channel: string;
  /** The event its state goes out on. */
  readonly stateEvent = "bac:state";
  private seats: (BaccaratSeat | null)[] = Array(BAC_RULES.seats).fill(null);
  private graceTimers = new Map<number, NodeJS.Timeout>();
  /** The bets each player has placed, in order, for taking them back one at a time. */
  private placed = new Map<number, { spot: BacBetSpot; amount: number }[]>();
  private nextBotId = -3_000_000; // bots get their own negative id range (guests count down from -1)

  constructor(
    private io: Server,
    readonly gameId: GameId,
    private hooks: Hooks,
  ) {
    this.channel = `table:${gameId}`;
  }

  view(): BaccaratView {
    return { phase: "waiting", seats: this.seats.map((s) => (s ? { ...s, bets: { ...s.bets } } : null)) };
  }

  players(): PlayerSummary[] {
    return this.seats.flatMap((s) => (s ? [{ id: s.userId, username: s.username }] : []));
  }

  private broadcast() {
    this.io.to(this.channel).emit(this.stateEvent, this.view());
  }

  private seatIndex(userId: number) {
    return this.seats.findIndex((s) => s?.userId === userId);
  }

  private humans() {
    return this.seats.filter((s) => s && !s.bot);
  }

  // ---------- Seating ----------

  sit(user: PlayerSummary): string | null {
    const k = this.seatIndex(user.id);
    if (k >= 0) {
      // Back again (another tab, or after a reconnect).
      this.seats[k]!.connected = true;
    } else {
      const free = SEAT_ORDER.find((i) => !this.seats[i]) ?? -1;
      if (free < 0) return "The table is full";
      let name = user.username;
      // Guests get the lowest free "GuestN" name at this table.
      if (user.guest) {
        const taken = new Set(this.seats.map((s) => s?.username));
        let n = 1;
        while (taken.has(`Guest${n}`)) n++;
        name = `Guest${n}`;
      }
      this.seats[free] = { userId: user.id, username: name, connected: true, bets: bacNoBets(), sideBet: BAC_DEFAULT_SIDE_BET };
    }
    this.clearGrace(user.id);
    this.broadcast();
    this.hooks.onSeatsChanged();
    return null;
  }

  leave(userId: number) {
    this.clearGrace(userId);
    const k = this.seatIndex(userId);
    if (k < 0) return;
    this.seats[k] = null;
    this.placed.delete(userId); // nothing's played yet, so their chips just come off the table
    // Bots only play alongside people: once the last person leaves, they go too.
    if (this.humans().length === 0) this.seats = this.seats.map(() => null);
    this.broadcast();
    this.hooks.onSeatsChanged();
  }

  /** All of a player's connections dropped: hold their seat for a little while. */
  disconnected(userId: number) {
    const k = this.seatIndex(userId);
    if (k < 0) return;
    this.seats[k]!.connected = false;
    this.clearGrace(userId);
    this.graceTimers.set(
      userId,
      setTimeout(() => this.leave(userId), BJ_TIMING.reconnectGraceMs),
    );
    this.broadcast();
  }

  private clearGrace(userId: number) {
    const t = this.graceTimers.get(userId);
    if (t) clearTimeout(t);
    this.graceTimers.delete(userId);
  }

  // ---------- Betting ----------
  // Bets go on and come off as at the other tables. There's no deal yet, so they just
  // stay on the table (and come off with the player when they leave).

  /** Add chips to one of your bets (up to its max). */
  addBet(userId: number, amount: unknown, spot: unknown): string | null {
    const k = this.seatIndex(userId);
    if (k < 0) return "You're not seated";
    if (!BAC_BET_SPOTS.includes(spot as BacBetSpot)) return "Invalid bet spot";
    if (!Number.isInteger(amount) || (amount as number) <= 0) return "Invalid bet";
    const s = this.seats[k]!;
    const b = spot as BacBetSpot;
    const max = b === "side" ? BAC_RULES.sideBetMax : BAC_RULES.maxBet;
    // Going over the limit bets up to the limit; only a spot already at the max refuses.
    const added = Math.min(amount as number, max - s.bets[b]);
    if (added <= 0) return `Max ${b === "side" ? "side bet" : "bet"} is ${max.toLocaleString()}`;
    s.bets[b] += added;
    this.placed.set(userId, [...(this.placed.get(userId) ?? []), { spot: b, amount: added }]);
    this.broadcast();
    return null;
  }

  /** Take back the last bet placed on a spot. */
  undoBet(userId: number, spot: unknown): string | null {
    const k = this.seatIndex(userId);
    if (k < 0) return "You're not seated";
    if (!BAC_BET_SPOTS.includes(spot as BacBetSpot)) return "Invalid bet spot";
    const placed = this.placed.get(userId) ?? [];
    const i = placed.map((p) => p.spot).lastIndexOf(spot as BacBetSpot);
    if (i < 0) return "Nothing to take back there";
    const [last] = placed.splice(i, 1);
    this.seats[k]!.bets[last.spot] -= last.amount;
    this.broadcast();
    return null;
  }

  /** Take all your bets back. */
  clearBet(userId: number): string | null {
    const k = this.seatIndex(userId);
    if (k < 0) return "You're not seated";
    this.seats[k]!.bets = bacNoBets();
    this.placed.delete(userId);
    this.broadcast();
    return null;
  }

  /** Switch your side bet box to another side bet (any chips on it now count toward that one). */
  setSideBet(userId: number, kind: unknown): string | null {
    const k = this.seatIndex(userId);
    if (k < 0) return "You're not seated";
    if (!BAC_SIDE_BETS.includes(kind as BacSideBet)) return "Invalid side bet";
    this.seats[k]!.sideBet = kind as BacSideBet;
    this.broadcast();
    return null;
  }

  // ---------- Test bots (admins only) ----------

  addBot(): string | null {
    const free = SEAT_ORDER.find((i) => !this.seats[i]) ?? -1;
    if (free < 0) return "The table is full";
    const taken = new Set(this.seats.map((s) => s?.username));
    let n = 1;
    while (taken.has(`Bot${n}`)) n++;
    // Bots put some chips down straight away, to see how other players' bets look.
    const bets = bacNoBets();
    bets[Math.random() < 0.5 ? "player" : "banker"] = 100;
    if (Math.random() < 0.35) bets.tie = 10;
    if (Math.random() < 0.35) bets.side = 10;
    this.seats[free] = { userId: this.nextBotId--, username: `Bot${n}`, connected: true, bot: true, bets,
      sideBet: BAC_SIDE_BETS[Math.floor(Math.random() * BAC_SIDE_BETS.length)]! };
    this.broadcast();
    this.hooks.onSeatsChanged();
    return null;
  }

  /** Takes away the most recently added bot. */
  removeBot(): string | null {
    const bots = this.seats.filter((s): s is BaccaratSeat => !!s?.bot);
    if (!bots.length) return "There are no bots at the table";
    // The newest has the lowest id.
    const last = bots.reduce((a, b) => (b.userId < a.userId ? b : a));
    this.leave(last.userId);
    return null;
  }

  // ---------- Testing rigs (admins only) ----------
  // None yet: these are here because every table answers the admin rig events.

  rigsFor(_userId: number) {
    return {};
  }

  setRigs(_userId: number, _change: Record<string, unknown>): string | null {
    return "There's nothing to rig at Baccarat yet";
  }
}
