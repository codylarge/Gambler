import type { Server } from "socket.io";
import type { Card } from "../../../shared/blackjack.js";
import type { GameId, PlayerSummary } from "../../../shared/games.js";
import {
  BAC_BET_SPOTS,
  BAC_DEFAULT_SIDE_BET,
  BAC_RIGS,
  BAC_RULES,
  BAC_SEAT_ORDER,
  BAC_SIDE_BETS,
  BAC_TIMING,
  bacBetTotal,
  bacDealMs,
  bacHand,
  bacMainTotal,
  bacNoBets,
  bacSettle,
  bacShoe,
  bacWonBets,
  playCoup,
  type BacBetSpot,
  type BacCoup,
  type BacRig,
  type BacResult,
  type BacSideBet,
  type BacHand,
  type BaccaratPhase,
  type BaccaratSeat,
  type BaccaratView,
} from "../../../shared/baccarat.js";
import { bigWinExtraMs } from "../../../shared/wins.js";
import { BJ_TIMING } from "./blackjackTable.js";

interface Hooks {
  /** Bets settled: apply each player's win/loss. */
  onSettle: (results: { userId: number; net: number }[]) => void;
  onSeatsChanged: () => void;
}

/** What each test bot bets per round, and how often (and how much) it plays the tie and the side bet. */
const BOT_BET = 100;
const BOT_EXTRA_CHANCE = 0.35;
const BOT_EXTRA_BET = 10;
/** How many rounds the scoreboard keeps (a whole shoe is about 80). */
const HISTORY = 120;
/** The most coups a rig will try for (a tie takes about 10, Dragon 7 about 45). */
const RIG_TRIES = 20_000;

const fits = (coup: BacCoup, rig: BacRig) =>
  rig === "player" || rig === "banker" || rig === "tie" ? coup.winner === rig : coup[rig];

/**
 * The public Baccarat table. While anyone (a person, not just bots) is seated it goes
 * round: everyone bets and readies up (or the timer runs out, and it goes ahead with
 * whoever's bet); the coup is dealt from the shoe and turned up card by card; the bets
 * are paid; and again. Nobody has any choices to make once the cards are out, so
 * someone who leaves mid-round just has their bets play out, and their seat frees after.
 */
export class BaccaratTable {
  readonly channel: string;
  /** The event its state goes out on. */
  readonly stateEvent = "bac:state";
  private seats: (BaccaratSeat | null)[] = Array(BAC_RULES.seats).fill(null);
  private phase: BaccaratPhase = "waiting";
  private round = 0;
  private shoe: Card[] = [];
  private coup: BacCoup | null = null;
  private inRound: boolean[] = Array(BAC_RULES.seats).fill(false);
  private results: (BacResult | null)[] = Array(BAC_RULES.seats).fill(null);
  private history: BacHand[] = [];
  private timer: NodeJS.Timeout | null = null;
  private timerEnds = 0;
  private timerTotal = 0;
  private graceTimers = new Map<number, NodeJS.Timeout>();
  /** The bets each player has placed for the coming round, in order, for taking them back one at a time. */
  private placed = new Map<number, { spot: BacBetSpot; amount: number }[]>();
  /** Admin testing: how every coup comes out, from the next deal, and the admin who asked. */
  private rig: { kind: BacRig; userId: number } | null = null;
  private nextBotId = -3_000_000; // bots get their own negative id range (guests count down from -1)

  constructor(
    private io: Server,
    readonly gameId: GameId,
    private hooks: Hooks,
    private random: () => number = Math.random,
  ) {
    this.channel = `table:${gameId}`;
    this.shuffle();
  }

  view(): BaccaratView {
    const timer =
      this.timer && this.timerTotal
        ? { remainingMs: Math.max(0, this.timerEnds - Date.now()), totalMs: this.timerTotal }
        : null;
    return {
      phase: this.phase,
      round: this.round,
      seats: this.seats.map((s) => (s ? { ...s, bets: { ...s.bets }, lastBets: { ...s.lastBets } } : null)),
      inRound: [...this.inRound],
      coup: this.coup && { ...this.coup, player: [...this.coup.player], banker: [...this.coup.banker] },
      results: this.results.map((r) => (r ? { ...r } : null)),
      history: this.history.map((h) => ({ ...h })),
      shoeLeft: Math.max(0, this.shoe.length - BAC_RULES.cutCard),
      timer,
    };
  }

  /** Who's at the table (not counting anyone who's left mid-round). */
  players(): PlayerSummary[] {
    return this.seats.flatMap((s) => (s && !s.leaving ? [{ id: s.userId, username: s.username }] : []));
  }

  private broadcast() {
    this.io.to(this.channel).emit(this.stateEvent, this.view());
  }

  private seatIndex(userId: number) {
    return this.seats.findIndex((s) => s?.userId === userId);
  }

  /** People still at the table (not bots, nor anyone who's left mid-round). */
  private humans() {
    return this.seats.filter((s) => s && !s.bot && !s.leaving);
  }

  // ---------- The round ----------

  private setTimer(ms: number, fn: () => void) {
    this.clearTimer();
    this.timerEnds = Date.now() + ms;
    this.timerTotal = ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      fn();
    }, ms);
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.timerTotal = 0;
  }

  /** A fresh shoe, shuffled. The scoreboard starts again with it. */
  private shuffle() {
    this.shoe = bacShoe();
    for (let i = this.shoe.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [this.shoe[i], this.shoe[j]] = [this.shoe[j], this.shoe[i]];
    }
    this.history = [];
  }

  /**
   * Between rounds, with people seated: wait for them to ready up, dealing when they
   * all have, or when the timer runs out (no timer for someone alone).
   */
  private maybeStart() {
    if (this.phase !== "waiting" || this.humans().length === 0) return;
    if (this.humans().every((s) => s!.ready)) return this.deal();
    if (this.humans().length === 1) this.clearTimer();
    else if (!this.timer) this.setTimer(BAC_TIMING.readyMs, () => this.readyTimeUp());
  }

  /** Out of time to ready up: deal in whoever's bet. If nobody has, wait again. */
  private readyTimeUp() {
    if (this.humans().some((s) => bacMainTotal(s!.bets) >= BAC_RULES.minBet)) this.deal();
    else this.setTimer(BAC_TIMING.readyMs, () => this.readyTimeUp());
    this.broadcast();
  }

  /** Deal the coup. It's all decided now: clients turn the cards up on the schedule. */
  private deal() {
    if (this.shoe.length < BAC_RULES.cutCard) this.shuffle();
    this.round++;
    // Bots always bet (now and then on the tie and their side bet too).
    for (const s of this.seats) {
      if (!s?.bot) continue;
      const extra = () => (this.random() < BOT_EXTRA_CHANCE ? BOT_EXTRA_BET : 0);
      s.bets = { ...bacNoBets(), [this.random() < 0.5 ? "player" : "banker"]: BOT_BET, tie: extra(), side: extra() };
    }
    // People play if they've put a main bet down; bets that don't count come back.
    this.inRound = this.seats.map((s) => !!s && bacMainTotal(s.bets) >= BAC_RULES.minBet);
    this.seats.forEach((s, k) => {
      if (s && !this.inRound[k]) s.bets = bacNoBets();
    });
    this.placed.clear();
    this.coup = this.dealCoup();
    this.results = this.seats.map(() => null);
    for (const s of this.seats) if (s) s.ready = !!s.bot;
    this.phase = "dealing";
    this.setTimer(bacDealMs(this.coup), () => this.finish());
    this.broadcast();
  }

  /** The next coup off the shoe. Rigged: dealt from a spare shoe till it comes out right (the real one's untouched). */
  private dealCoup(): BacCoup {
    const rig = this.rig?.kind;
    if (rig) {
      for (let n = 0; n < RIG_TRIES; n++) {
        const spare = bacShoe(1);
        const coup = playCoup(() => spare.splice(Math.floor(this.random() * spare.length), 1)[0]);
        if (fits(coup, rig)) return coup;
      }
    }
    return playCoup(() => this.shoe.pop()!);
  }

  /** The cards are all up: pay everyone. */
  private finish() {
    const coup = this.coup!;
    this.phase = "done";
    this.history = [...this.history, bacHand(coup)].slice(-HISTORY);
    const paid: { userId: number; net: number }[] = [];
    this.seats.forEach((s, k) => {
      if (!s || !this.inRound[k]) return;
      this.results[k] = bacSettle(s.bets, s.sideBet, coup);
      paid.push({ userId: s.userId, net: this.results[k]!.net });
    });
    this.hooks.onSettle(paid);
    // Big wins stay up longer, as at the other tables.
    this.setTimer(BAC_TIMING.doneMs + bigWinExtraMs(bacWonBets(this.seats, this.results)), () => this.endRound());
    this.broadcast();
  }

  private endRound() {
    // Anyone who left mid-round has had their bets played: their seat frees now.
    if (this.seats.some((s) => s?.leaving)) {
      this.seats = this.seats.map((s) => (s?.leaving ? null : s));
      this.hooks.onSeatsChanged();
      // That was the last person: the bots go too.
      if (this.humans().length === 0) {
        this.seats = this.seats.map(() => null);
        this.stop();
        this.broadcast();
        return;
      }
    }
    this.phase = "waiting";
    this.coup = null;
    // Bets come off the spots (Repeat puts last round's back).
    this.placed.clear();
    this.seats.forEach((s, k) => {
      if (!s) return;
      if (this.inRound[k]) s.lastBets = s.bets;
      s.bets = bacNoBets();
    });
    this.inRound = this.seats.map(() => false);
    this.results = this.seats.map(() => null);
    this.clearTimer();
    this.maybeStart();
    this.broadcast();
  }

  /** Nobody (but bots) left: stop and clear the table. */
  private stop() {
    this.clearTimer();
    this.phase = "waiting";
    this.coup = null;
    this.placed.clear();
    this.inRound = this.seats.map(() => false);
    this.results = this.seats.map(() => null);
  }

  // ---------- Seating ----------

  sit(user: PlayerSummary): string | null {
    const k = this.seatIndex(user.id);
    if (k >= 0) {
      // Back again (another tab, after a reconnect, or before a round they walked out on is over).
      this.seats[k]!.connected = true;
      this.seats[k]!.leaving = false;
    } else {
      const free = BAC_SEAT_ORDER.find((i) => !this.seats[i]) ?? -1;
      if (free < 0) return "The table is full";
      let name = user.username;
      // Guests get the lowest free "GuestN" name at this table.
      if (user.guest) {
        const taken = new Set(this.seats.map((s) => s?.username));
        let n = 1;
        while (taken.has(`Guest${n}`)) n++;
        name = `Guest${n}`;
      }
      this.seats[free] = {
        userId: user.id,
        username: name,
        connected: true,
        ready: false,
        bets: bacNoBets(),
        lastBets: bacNoBets(),
        sideBet: BAC_DEFAULT_SIDE_BET,
      };
    }
    this.clearGrace(user.id);
    this.maybeStart();
    this.broadcast();
    this.hooks.onSeatsChanged();
    return null;
  }

  leave(userId: number) {
    this.clearGrace(userId);
    const k = this.seatIndex(userId);
    if (k < 0) return;
    const s = this.seats[k]!;
    if (s.leaving) return;
    this.placed.delete(userId);
    if (this.rig?.userId === userId) this.rig = null; // a rig goes with whoever set it
    if (this.inRound[k] && this.phase !== "waiting" && !s.bot) {
      // Walking out mid-round doesn't take the bets back: they play out, and the seat frees after.
      s.leaving = true;
      s.connected = false;
      s.ready = false;
    } else {
      this.seats[k] = null;
      this.inRound[k] = false;
      this.results[k] = null;
    }
    // Bots only play alongside people: once the last person leaves, they go too (after
    // the round, if anyone who's left still has bets in it).
    if (this.humans().length === 0 && !this.seats.some((x) => x?.leaving)) {
      this.seats = this.seats.map(() => null);
      this.stop();
    } else {
      this.maybeStart(); // everyone left may be ready now (or they're alone: no clock)
    }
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
  // Bets go on and come off as at the other tables, between rounds.

  /** The player's seat, if they can change their bets now (or why not). */
  private bettingSeat(userId: number): BaccaratSeat | string {
    const k = this.seatIndex(userId);
    if (k < 0) return "You're not seated";
    if (this.phase !== "waiting") return "Bets are closed";
    return this.seats[k]!;
  }

  /** Add chips to one of your bets (up to its max). */
  addBet(userId: number, amount: unknown, spot: unknown): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    if (!BAC_BET_SPOTS.includes(spot as BacBetSpot)) return "Invalid bet spot";
    if (!Number.isInteger(amount) || (amount as number) <= 0) return "Invalid bet";
    const b = spot as BacBetSpot;
    const max = b === "side" ? BAC_RULES.sideBetMax : BAC_RULES.maxBet;
    // Going over the limit bets up to the limit; only a spot already at the max refuses.
    const added = Math.min(amount as number, max - s.bets[b]);
    if (added <= 0) return `Max ${b === "side" ? "side bet" : "bet"} is ${max.toLocaleString()}`;
    s.bets[b] += added;
    this.placed.set(userId, [...(this.placed.get(userId) ?? []), { spot: b, amount: added }]);
    s.ready = false;
    this.broadcast();
    return null;
  }

  /** Take back the last bet placed on a spot. */
  undoBet(userId: number, spot: unknown): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    if (!BAC_BET_SPOTS.includes(spot as BacBetSpot)) return "Invalid bet spot";
    const placed = this.placed.get(userId) ?? [];
    const i = placed.map((p) => p.spot).lastIndexOf(spot as BacBetSpot);
    if (i < 0) return "Nothing to take back there";
    const [last] = placed.splice(i, 1);
    s.bets[last.spot] -= last.amount;
    s.ready = false;
    this.broadcast();
    return null;
  }

  /** Take all your bets back. */
  clearBet(userId: number): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    s.bets = bacNoBets();
    this.placed.delete(userId);
    s.ready = false;
    this.broadcast();
    return null;
  }

  /** Bet what you did last round, and deal. */
  repeatBet(userId: number): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    if (!bacBetTotal(s.lastBets)) return "No previous bet";
    s.bets = { ...s.lastBets };
    // A repeated bet counts as one bet per spot.
    this.placed.set(
      userId,
      BAC_BET_SPOTS.filter((b) => s.bets[b] > 0).map((spot) => ({ spot, amount: s.bets[spot] })),
    );
    return this.ready(userId);
  }

  /** A player is ready for the next deal (with a bet down). Once everyone seated is, the cards go out. */
  ready(userId: number): string | null {
    const k = this.seatIndex(userId);
    if (k < 0) return "You're not seated";
    if (this.phase !== "waiting") return "The round's already under way";
    const { bets } = this.seats[k]!;
    if (bacMainTotal(bets) < BAC_RULES.minBet)
      return bets.side
        ? `The side bet needs a Player, Banker or Tie bet of at least ${BAC_RULES.minBet}`
        : `Minimum bet is ${BAC_RULES.minBet}`;
    this.seats[k]!.ready = true;
    this.maybeStart();
    this.broadcast();
    return null;
  }

  /** Switch your side bet box to another side bet (any chips on it now count toward that one). */
  setSideBet(userId: number, kind: unknown): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    if (!BAC_SIDE_BETS.includes(kind as BacSideBet)) return "Invalid side bet";
    s.sideBet = kind as BacSideBet;
    this.broadcast();
    return null;
  }

  // ---------- Test bots (admins only) ----------

  addBot(): string | null {
    const free = BAC_SEAT_ORDER.find((i) => !this.seats[i]) ?? -1;
    if (free < 0) return "The table is full";
    const taken = new Set(this.seats.map((s) => s?.username));
    let n = 1;
    while (taken.has(`Bot${n}`)) n++;
    this.seats[free] = {
      userId: this.nextBotId--,
      username: `Bot${n}`,
      connected: true,
      bot: true,
      ready: true,
      bets: bacNoBets(),
      lastBets: bacNoBets(),
      sideBet: BAC_SIDE_BETS[Math.floor(this.random() * BAC_SIDE_BETS.length)]!,
    };
    this.maybeStart();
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

  rigsFor(_userId: number) {
    return { coup: this.rig?.kind ?? null };
  }

  /** Make every coup come out a certain way (null: back to normal), from the next deal. */
  setRigs(userId: number, change: { coup?: unknown }): string | null {
    const { coup } = change;
    if (coup === undefined) return null;
    if (coup !== null && !Object.hasOwn(BAC_RIGS, String(coup))) return "Unknown rig";
    this.rig = coup === null ? null : { kind: coup as BacRig, userId };
    return null;
  }
}
