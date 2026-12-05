import { randomInt } from "node:crypto";
import type { Server } from "socket.io";
import {
  BlackjackGame,
  betTotal,
  handValue,
  spotMax,
  type Action,
  type BetSpot,
  type DealerAceRig,
  type Push22Rig,
  type RoundResult,
  type TestRigs,
} from "../../../shared/blackjack.js";
import type { GameId, PlayerSummary } from "../../../shared/games.js";

export const BJ_TIMING = {
  /** Betting countdown, started by the first chip placed. */
  bettingMs: 15_000,
  /** Gap between cards in the opening deal (a quick dealer is about two cards a second). */
  dealCardMs: 450,
  /** How long players get to take or decline insurance. */
  insuranceMs: 10_000,
  /** Time each player gets per decision before auto-standing. */
  turnMs: 20_000,
  /** Pause between dealer cards. */
  dealerStepMs: 900,
  /** How long results stay on the table before the next round: this for one player... */
  resultsMs: 1_000,
  /** ...plus this for each additional player at the table. */
  resultsPerExtraPlayerMs: 500,
  /** Extra time on top when playing alone. */
  resultsSoloExtraMs: 1_000,
  /** Extra time when anyone collected Pot of Gold coins, to see the payout. */
  resultsCoinsExtraMs: 1_000,
  /** How long a disconnected player keeps their seat (e.g. page refresh). */
  reconnectGraceMs: 30_000,
  /** Pause before a test bot makes each decision. */
  botActionMs: 800,
};

/** What each test bot bets per round. */
const BOT_BET = 100;

const secureRandom = () => randomInt(0, 2 ** 32) / 2 ** 32;

interface Hooks {
  /** A round settled: apply each player's win/loss. */
  onSettle: (results: RoundResult[]) => void;
  /** Who's seated changed (for the floor's player counts). */
  onSeatsChanged: () => void;
}

/**
 * A live multiplayer blackjack table: wraps the rules engine with timers and
 * broadcasts its state to everyone watching the table's channel.
 */
export class BlackjackTable {
  readonly channel: string;
  private game = new BlackjackGame(secureRandom);

  private timer: NodeJS.Timeout | null = null;
  private timerEnds = 0;
  private timerTotal = 0;
  private turnKey: string | null = null;
  private dealerRunning = false;
  private dealing = false;
  private graceTimers = new Map<number, NodeJS.Timeout>();
  private botTimer: NodeJS.Timeout | null = null;
  private nextBotId = -1_000_000; // bots get their own negative id range (guests count down from -1)

  constructor(
    private io: Server,
    readonly gameId: GameId,
    private hooks: Hooks,
  ) {
    this.channel = `table:${gameId}`;
  }

  // ---------- State out ----------

  view() {
    const timer = this.timer
      ? { remainingMs: Math.max(0, this.timerEnds - Date.now()), totalMs: this.timerTotal }
      : null;
    return this.game.view(timer);
  }

  players(): PlayerSummary[] {
    return this.game.players().map((s) => ({ id: s.userId, username: s.username }));
  }

  isSeated(userId: number) {
    const s = this.game.seatOf(userId);
    return !!s && !s.leaving;
  }

  private broadcast() {
    this.io.to(this.channel).emit("bj:state", this.view());
  }

  // ---------- Timers ----------

  private setTimer(ms: number, fn: () => void) {
    this.clearTimer();
    this.timerTotal = ms;
    this.timerEnds = Date.now() + ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      fn();
    }, ms);
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  // ---------- Seating ----------

  sit(user: PlayerSummary): string | null {
    let name = user.username;
    // Guests get the lowest free "GuestN" name at this table.
    if (user.guest && !this.game.seatOf(user.id)) {
      const taken = new Set(this.game.seats.map((s) => s?.username));
      let n = 1;
      while (taken.has(`Guest${n}`)) n++;
      name = `Guest${n}`;
    }
    const r = this.game.sit(user.id, name);
    if (typeof r === "string") return r;
    const grace = this.graceTimers.get(user.id);
    if (grace) clearTimeout(grace);
    this.graceTimers.delete(user.id);
    this.update();
    this.hooks.onSeatsChanged();
    return null;
  }

  leave(userId: number) {
    const grace = this.graceTimers.get(userId);
    if (grace) clearTimeout(grace);
    this.graceTimers.delete(userId);
    this.game.leave(userId);
    // Bots only play alongside people: once the last human leaves, they go too.
    const players = this.game.players();
    if (players.length && players.every((s) => s.bot)) for (const b of players) this.game.leave(b.userId);
    this.update();
    this.hooks.onSeatsChanged();
  }

  // ---------- Test bots ----------
  // Bots bet once a human starts betting and play like the dealer: hit below 17, else stand.

  addBot(): string | null {
    const taken = new Set(this.game.seats.map((s) => s?.username));
    let n = 1;
    while (taken.has(`Bot${n}`)) n++;
    const r = this.game.sit(this.nextBotId--, `Bot${n}`);
    if (typeof r === "string") return r;
    this.game.seats[r]!.bot = true;
    this.update();
    this.hooks.onSeatsChanged();
    return null;
  }

  removeBot(): string | null {
    const bot = this.game.players().filter((s) => s.bot).at(-1);
    if (!bot) return "There are no bots at the table";
    this.leave(bot.userId);
    return null;
  }

  // ---------- Testing rigs (admin only) ----------

  /** The rigs as they apply to one admin: their own endless pairs, and the table's Push 22. */
  rigsFor(userId: number) {
    const r = this.game.rigs;
    return { unlimitedSplits: r.unlimitedSplits.includes(userId), push22: r.push22, dealerAce: r.dealerAce };
  }

  /** Change the rigs. They take effect from the next deal. */
  setRigs(userId: number, change: { unlimitedSplits?: unknown; push22?: unknown; dealerAce?: unknown }) {
    const r: TestRigs = this.game.rigs;
    if (typeof change.unlimitedSplits === "boolean") {
      r.unlimitedSplits = r.unlimitedSplits.filter((id) => id !== userId);
      if (change.unlimitedSplits) r.unlimitedSplits.push(userId);
    }
    if (change.push22 !== undefined) {
      const ok: (Push22Rig | null)[] = [null, "any", "suited", "colored", "other"];
      if (!ok.includes(change.push22 as Push22Rig | null)) return "Unknown Push 22 rig";
      r.push22 = change.push22 as Push22Rig | null;
    }
    if (change.dealerAce !== undefined) {
      const ok: (DealerAceRig | null)[] = [null, "blackjack", "noBlackjack"];
      if (!ok.includes(change.dealerAce as DealerAceRig | null)) return "Unknown dealer Ace rig";
      r.dealerAce = change.dealerAce as DealerAceRig | null;
    }
    return null;
  }

  private botsBet() {
    for (const s of this.game.players()) {
      if (!s.bot || s.ready) continue;
      if (betTotal(s.bets) === 0) this.game.addBet(s.userId, BOT_BET);
      this.game.setReady(s.userId);
    }
  }

  private scheduleBotMove() {
    const g = this.game;
    const seat = g.turn ? g.seats[g.turn.seat] : null;
    if (!seat?.bot || this.botTimer) return;
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      const t = g.turn;
      const s = t ? g.seats[t.seat] : null;
      if (g.phase !== "playing" || !t || !s?.bot) return;
      g.act(s.userId, handValue(s.hands[t.hand].cards).total < 17 ? "hit" : "stand");
      this.update();
    }, BJ_TIMING.botActionMs);
  }

  /** All of a player's connections dropped: hold their seat for a little while. */
  disconnected(userId: number) {
    const s = this.game.seatOf(userId);
    if (!s) return;
    s.connected = false;
    this.graceTimers.set(
      userId,
      setTimeout(() => {
        this.graceTimers.delete(userId);
        this.leave(userId);
      }, BJ_TIMING.reconnectGraceMs),
    );
    this.update();
  }

  // ---------- Player input ----------

  /** Place a bet. A bet over the limit is capped at it, and the reply still warns about the limit. */
  addBet(userId: number, amount: number, spot: BetSpot = "main") {
    const before = this.game.seatOf(userId)?.bets[spot] ?? 0;
    const err = this.run(() => this.game.addBet(userId, amount, spot));
    if (err) return err;
    const added = (this.game.seatOf(userId)?.bets[spot] ?? 0) - before;
    return added < amount ? `Max ${spot === "main" ? "bet" : "side bet"} is ${spotMax(spot).toLocaleString()}` : null;
  }
  clearBet(userId: number, spot?: BetSpot) {
    return this.run(() => this.game.clearBet(userId, spot));
  }
  undoBet(userId: number, spot?: BetSpot) {
    return this.run(() => this.game.undoBet(userId, spot));
  }
  repeatBet(userId: number) {
    return this.run(() => this.game.repeatBet(userId));
  }
  ready(userId: number) {
    return this.run(() => this.game.setReady(userId));
  }
  insure(userId: number, take: boolean) {
    return this.run(() => this.game.insure(userId, take));
  }
  act(userId: number, action: Action) {
    return this.run(() => this.game.act(userId, action));
  }

  private run(fn: () => string | null): string | null {
    const err = fn();
    if (!err) this.update();
    return err;
  }

  // ---------- The round flow ----------

  /** Called after anything changes: starts/stops timers for the current phase, then broadcasts. */
  private update(): void {
    const g = this.game;

    switch (g.phase) {
      case "waiting":
        this.clearTimer();
        break;

      case "betting":
        this.botsBet();
        if (g.allReady()) return this.startRound();
        if (!this.timer) this.setTimer(BJ_TIMING.bettingMs, () => this.startRound());
        break;

      case "dealing":
        this.clearTimer();
        this.runDeal();
        break;

      case "insurance":
        // Bots never insure.
        for (const s of g.players()) if (s.bot && s.insurance && !s.insurance.decided) g.insure(s.userId, false);
        if (g.allInsured()) {
          this.clearTimer();
          g.closeInsurance();
          return this.update();
        }
        if (!this.timer)
          this.setTimer(BJ_TIMING.insuranceMs, () => {
            g.closeInsurance();
            this.update();
          });
        break;

      case "playing": {
        // Restart the turn clock whenever it becomes someone else's turn (or a new hand).
        const key = g.turn ? `${g.turn.seat}:${g.turn.hand}:${g.seats[g.turn.seat]?.hands[g.turn.hand]?.cards.length}` : null;
        if (key !== this.turnKey) {
          this.turnKey = key;
          this.setTimer(BJ_TIMING.turnMs, () => {
            g.autoStand();
            this.update();
          });
        }
        this.scheduleBotMove();
        break;
      }

      case "dealer":
        this.clearTimer();
        this.turnKey = null;
        this.runDealer();
        break;

      case "settled": {
        const results = g.takeResults();
        if (results) {
          this.turnKey = null;
          this.hooks.onSettle(results);
          const players = Math.max(1, g.players().length);
          const pause =
            BJ_TIMING.resultsMs +
            (players - 1) * BJ_TIMING.resultsPerExtraPlayerMs +
            (players === 1 ? BJ_TIMING.resultsSoloExtraMs : 0) +
            (g.players().some((s) => s.coins > 0) ? BJ_TIMING.resultsCoinsExtraMs : 0);
          this.setTimer(pause, () => {
            g.resetRound();
            this.update();
            this.hooks.onSeatsChanged();
          });
        }
        break;
      }
    }

    this.broadcast();
  }

  private startRound() {
    this.clearTimer();
    this.game.startRound();
    this.update();
  }

  /** The opening deal, one card at a time so everyone sees it go round the table. */
  private runDeal() {
    if (this.dealing) return;
    this.dealing = true;
    const step = () => {
      this.game.dealNext();
      if (this.game.phase === "dealing") {
        this.broadcast();
        setTimeout(step, BJ_TIMING.dealCardMs);
      } else {
        this.dealing = false;
        this.update();
      }
    };
    setTimeout(step, BJ_TIMING.dealCardMs);
  }

  /** Dealer reveals the hole card, then draws one card at a time so players can follow along. */
  private runDealer() {
    if (this.dealerRunning) return;
    this.dealerRunning = true;
    const step = () => {
      if (this.game.dealerNeedsCard()) {
        this.game.dealerDraw();
        this.broadcast();
        setTimeout(step, BJ_TIMING.dealerStepMs);
      } else {
        this.dealerRunning = false;
        this.game.settle();
        this.update();
      }
    };
    setTimeout(step, BJ_TIMING.dealerStepMs);
  }
}
