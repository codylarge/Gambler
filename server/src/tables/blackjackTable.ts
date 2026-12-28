import { randomInt } from "node:crypto";
import type { Server } from "socket.io";
import {
  BlackjackGame,
  betTotal,
  RANKS,
  spotMax,
  type Action,
  type BetSpot,
  type BlackjackVariantId,
  DEFAULT_SPEED,
  SPEEDS,
  type Speed,
  type DealerAceRig,
  type FixedCards,
  type Rank,
  type Push22Rig,
  type RoundResult,
  type TestRigs,
  type TriluxKind,
  TRILUX_PAYS,
  BJ_VARIANTS,
  wonBets,
} from "../../../shared/blackjack.js";
import type { PlayerSummary } from "../../../shared/games.js";
import { hint } from "../../../shared/strategy.js";
import { bigWinExtraMs } from "../../../shared/wins.js";

export const BJ_TIMING = {
  /** Betting countdown, started by the first chip placed. */
  bettingMs: 15_000,
  /** Gap between cards in the opening deal (a quick dealer is about two cards a second). */
  dealCardMs: 450,
  /** How long players get to take or decline insurance. */
  insuranceMs: 10_000,
  /** Time each player gets per decision before auto-standing... */
  turnMs: 20_000,
  /** ...times this when they're the only one at the table (nobody's waiting on them). */
  soloTurnFactor: 3,
  /**
   * Someone who's left mid-round still has their hand played out once their clock runs
   * out (at any card table). With nobody else there, it gets this long.
   */
  leftAloneMs: 15_000,
  /** Pause between dealer cards. */
  dealerStepMs: 900,
  /** How long results stay on the table before the next round: this for one player... */
  resultsMs: 2_500,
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

/**
 * Table speed: how much the dealing, the dealer's draws, the pause after each round
 * and the bots' moves are stretched (slower) or squeezed (faster). 3 is BJ_TIMING as is.
 * Turn, betting and insurance timers aren't changed.
 */
export const SPEED_FACTOR: Record<Speed, number> = { 1: 1.8, 2: 1.35, 3: 1, 4: 0.6 };

/** What each test bot bets per round. */
const BOT_BET = 100;
/** Each side bet the table offers, a bot plays this often (and for this much). */
const BOT_SIDE_BET_CHANCE = 0.35;
const BOT_SIDE_BET = 10;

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
  /** The event its state goes out on. */
  readonly stateEvent = "bj:state";
  private game: BlackjackGame;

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
    readonly gameId: BlackjackVariantId,
    private hooks: Hooks,
  ) {
    this.channel = `table:${gameId}`;
    this.game = new BlackjackGame(secureRandom, gameId);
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
    this.io.to(this.channel).emit(this.stateEvent, this.view());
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
    // With company, the table plays at the normal pace.
    if (this.humans().length > 1) this.game.speed = DEFAULT_SPEED;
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
    // Leaving on your own turn: the clock keeps running, but no longer than a leaver gets.
    const g = this.game;
    if (g.phase === "playing" && g.turn && g.seats[g.turn.seat]?.userId === userId && this.timer) {
      const cap = g.players().length ? BJ_TIMING.turnMs : BJ_TIMING.leftAloneMs;
      if (this.timerEnds - Date.now() > cap) this.turnKey = null; // update() starts a fresh one
    }
    this.update();
    this.hooks.onSeatsChanged();
  }

  /** Seated people (not bots). */
  private humans() {
    return this.game.players().filter((s) => !s.bot);
  }

  /** Change the table's speed: only for someone playing alone (bots don't count). */
  setSpeed(userId: number, level: unknown): string | null {
    if (!SPEEDS.includes(level as Speed)) return "Unknown speed";
    const humans = this.humans();
    if (!humans.some((s) => s.userId === userId)) return "You're not seated";
    if (humans.length > 1) return "Only a player alone at the table can change the speed";
    this.game.speed = level as Speed;
    this.broadcast();
    return null;
  }

  /** A pause scaled to the table's speed. */
  private paced(ms: number) {
    return Math.round(ms * SPEED_FACTOR[this.game.speed]);
  }

  // ---------- Test bots ----------
  // Bots bet once a human starts betting (now and then on the side bets too) and play
  // basic strategy (never deviating for the count).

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
    return {
      unlimitedSplits: r.unlimitedSplits.includes(userId),
      push22: r.push22,
      dealerAce: r.dealerAce,
      fixedCards: r.fixedCards[userId] ?? [null, null],
      dealerUp: r.dealerUp,
      trilux: r.trilux,
    };
  }

  /** Change the rigs. They take effect from the next deal. */
  setRigs(
    userId: number,
    change: {
      unlimitedSplits?: unknown;
      push22?: unknown;
      dealerAce?: unknown;
      fixedCards?: unknown;
      dealerUp?: unknown;
      trilux?: unknown;
    },
  ) {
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
    const okRank = (x: unknown) => x === null || (RANKS as readonly unknown[]).includes(x);
    if (change.dealerUp !== undefined) {
      if (!okRank(change.dealerUp)) return "Unknown rank for the dealer's up card";
      r.dealerUp = change.dealerUp as Rank | null;
    }
    if (change.trilux !== undefined) {
      if (change.trilux !== null && !Object.keys(TRILUX_PAYS).includes(change.trilux as string)) return "Unknown Trilux hand";
      r.trilux = change.trilux as TriluxKind | null;
    }
    if (change.fixedCards !== undefined) {
      const fc = change.fixedCards;
      if (!Array.isArray(fc) || fc.length !== 2 || !fc.every(okRank)) return "Fixed cards must be two ranks (or null)";
      if (fc[0] === null && fc[1] === null) delete r.fixedCards[userId];
      else r.fixedCards[userId] = fc as FixedCards;
    }
    return null;
  }

  /** Admin testing: nudge the count up or down one (see BlackjackGame.adjustCount). */
  adjustCount(dir: 1 | -1) {
    const err = this.game.adjustCount(dir);
    if (!err) this.broadcast();
    return err;
  }

  /** Admin testing: a fresh shoe now. */
  reshuffle() {
    this.game.reshuffle();
    this.broadcast();
  }

  private botsBet() {
    for (const s of this.game.players()) {
      if (!s.bot || s.ready) continue;
      if (betTotal(s.bets) === 0) {
        this.game.addBet(s.userId, BOT_BET);
        for (const side of BJ_VARIANTS[this.gameId].sideBets)
          if (Math.random() < BOT_SIDE_BET_CHANCE) this.game.addBet(s.userId, BOT_SIDE_BET, side);
      }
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
      const hand = s.hands[t.hand];
      g.act(s.userId, hint(s, hand, g.dealer[0])?.action ?? "stand");
      this.update();
    }, this.paced(BJ_TIMING.botActionMs));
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
  act(userId: number, action: Action, aimedAt?: { hand: number; cards: number }) {
    return this.run(() => this.game.act(userId, action, aimedAt));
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
          // Someone who's left gets the usual clock (or a short one with nobody else
          // there), then all their hands stand.
          const left = !!g.turn && !!g.seats[g.turn.seat]?.leaving;
          const others = g.players().length;
          const ms = left
            ? others
              ? BJ_TIMING.turnMs
              : BJ_TIMING.leftAloneMs
            : BJ_TIMING.turnMs * (others === 1 ? BJ_TIMING.soloTurnFactor : 1);
          this.setTimer(ms, () => {
            const t = g.turn;
            // They may have come back in the meantime.
            if (t && g.seats[t.seat]?.leaving) g.standAll();
            else g.autoStand();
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
            this.paced(
              BJ_TIMING.resultsMs +
                (players - 1) * BJ_TIMING.resultsPerExtraPlayerMs +
                (players === 1 ? BJ_TIMING.resultsSoloExtraMs : 0) +
                (g.players().some((s) => s.coins > 0) ? BJ_TIMING.resultsCoinsExtraMs : 0),
            ) +
            // A win at 10 to 1 or better (2s more), or a jackpot at 30 to 1 (5s more).
            bigWinExtraMs(wonBets(g.seats));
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
        setTimeout(step, this.paced(BJ_TIMING.dealCardMs));
      } else {
        this.dealing = false;
        this.update();
      }
    };
    setTimeout(step, this.paced(BJ_TIMING.dealCardMs));
  }

  /** Dealer reveals the hole card, then draws one card at a time so players can follow along. */
  private runDealer() {
    if (this.dealerRunning) return;
    this.dealerRunning = true;
    const step = () => {
      if (this.game.dealerNeedsCard()) {
        this.game.dealerDraw();
        this.broadcast();
        setTimeout(step, this.paced(BJ_TIMING.dealerStepMs));
      } else {
        this.dealerRunning = false;
        this.game.settle();
        this.update();
      }
    };
    setTimeout(step, this.paced(BJ_TIMING.dealerStepMs));
  }
}
