import type { Server } from "socket.io";
import type { GameId, PlayerSummary } from "../../../shared/games.js";
import {
  ACE_HIGH_PAYS,
  SEAT_ORDER,
  DEALER_HAND,
  envyTotal,
  FORTUNE_PAYS,
  dealDurationMs,
  dealOrder,
  PG_BET_SPOTS,
  PG_RULES,
  PG_TIMING,
  pgBetTotal,
  pgDeck,
  pgNoBets,
  pgWonBets,
  validSet,
  type AceHighKind,
  type FortuneKind,
  type PaiGowPhase,
  type PaiGowSeat,
  type PaiGowView,
  type PgBetSpot,
  type PgCard,
  type PgResult,
} from "../../../shared/paigow.js";
import {
  aceHighKind,
  aceHighSeven,
  bestPlay,
  fortuneKind,
  fouled,
  houseWay,
  mainOutcome,
  type PgHands,
} from "../../../shared/paigowHands.js";
import { fortuneHand } from "./fortuneHand.js";
import { bigWinExtraMs } from "../../../shared/wins.js";
import { BJ_TIMING } from "./blackjackTable.js";

interface Hooks {
  /** Bets settled: apply each player's win/loss. */
  onSettle: (results: { userId: number; net: number }[]) => void;
  onSeatsChanged: () => void;
}

/** What each test bot bets per round. */
const BOT_BET = 100;
/** Each side bet, a bot plays this often (and for this much), as at blackjack. */
const BOT_SIDE_BET_CHANCE = 0.35;
const BOT_SIDE_BET = 10;

/** The most reshuffles a rigged deal will try (it usually takes a few hundred at worst). */
const RIG_TRIES = 50_000;

/** Can one deal have both this ace high and this Fortune Bonus hand? */
function rigsMix(aceHigh: AceHighKind, fortune: FortuneKind) {
  if (aceHigh === "both") return false; // the player's hand would have to be nothing
  if (fortune === "fiveAces") return false; // no aces left for the dealer
  return !(aceHigh === "dealerJoker" && fortune === "sevenCardStraightFlushJoker"); // only one joker
}

const noBets = () => ({ bets: pgNoBets(), lastBets: pgNoBets() });

/** A set hand, by card index into the seat's seven. */
type SetIndices = { high: number[]; low: number[] };

/**
 * The public Pai Gow table. While anyone (a person, not just bots) is seated it
 * goes round: everyone bets and readies up (or the timer runs out, and it goes ahead
 * with whoever's bet); the deal (a number 1-7 picks who gets the first stack, then
 * seven 7-card stacks go out, one per position, taken or not); the players setting
 * their hands against the dealer's, laid out face up; then every hand's turned up and
 * the main bets are paid; and again.
 *
 * Each viewer is sent their own view, since nobody sees anyone else's cards until the
 * round's over; the dealer's are face up.
 */
export class PaiGowTable {
  readonly channel: string;
  /** The event its state goes out on. */
  readonly stateEvent = "pg:state";
  private seats: (PaiGowSeat | null)[] = Array(PG_RULES.seats).fill(null);
  private phase: PaiGowPhase = "waiting";
  private round = 0;
  private start: number | null = null;
  /** Seven hands: seats 0-5, then the dealer. */
  private hands: PgCard[][] = [];
  /** Seats taken when the cards went out. */
  private inRound: boolean[] = Array(PG_RULES.seats).fill(false);
  private sets: (SetIndices | null)[] = Array(PG_RULES.seats).fill(null);
  private dealerSet: SetIndices | null = null;
  /** Seats that gave up their hand this round. */
  private surrendered: boolean[] = Array(PG_RULES.seats).fill(false);
  /** How each seat did, once the round's settled. */
  private results: (PgResult | null)[] = Array(PG_RULES.seats).fill(null);
  private timer: NodeJS.Timeout | null = null;
  private timerEnds = 0;
  private timerTotal = 0;
  private botTimers: NodeJS.Timeout[] = [];
  /** With nobody else's clock running, how long before the hands of those who've left are set for them. */
  private leaverTimer: NodeJS.Timeout | null = null;
  private graceTimers = new Map<number, NodeJS.Timeout>();
  /**
   * People who left mid-round: their seat (and hand) stays till the round's over, in
   * case they come back. If they don't, their hand's set the house way when time's up.
   */
  private leftMidRound = new Set<number>();
  /** The bets each player has placed for the coming round, in order, for taking them back. */
  private placed = new Map<number, { spot: PgBetSpot; amount: number }[]>();
  /** Admin testing: the ace high every deal comes out as, and the admin who asked for it. */
  private aceHighRig: { kind: AceHighKind; userId: number } | null = null;
  /** Admin testing: the Fortune Bonus hand the admin who asked for it is dealt every time. */
  private fortuneRig: { kind: FortuneKind; userId: number } | null = null;
  private nextBotId = -2_000_000; // bots get their own negative id range (guests count down from -1)

  constructor(
    private io: Server,
    readonly gameId: GameId,
    private hooks: Hooks,
    private random: () => number = Math.random,
  ) {
    this.channel = `table:${gameId}`;
  }

  /** The table as `viewerId` sees it: their own cards, everyone else's face down (but bots set theirs face up). */
  view(viewerId?: number): PaiGowView {
    const timer =
      this.timer && this.timerTotal
        ? { remainingMs: Math.max(0, this.timerEnds - Date.now()), totalMs: this.timerTotal }
        : null;
    const mine = (k: number) => !!this.seats[k] && this.seats[k]!.userId === viewerId;
    const show = (k: number, c: PgCard) => (mine(k) ? c : null);
    // A bot plays its hand face up once it has set it; everyone's is turned up when the round's over.
    const showSet = (k: number, c: PgCard) => (mine(k) || this.seats[k]?.bot || this.phase === "done" ? c : null);
    return {
      phase: this.phase,
      round: this.round,
      start: this.start,
      seats: this.seats.map((s) => (s ? { ...s } : null)),
      inRound: [...this.inRound],
      surrendered: [...this.surrendered],
      hands: this.seats.map((_, k) => {
        const cards = this.hands[k] ?? [];
        if (this.inRound[k]) return cards.map((c) => show(k, c));
        // An open seat's stack is only on the table while dealing (face down); then it's gone.
        return this.phase === "dealing" ? cards.map(() => null) : [];
      }),
      sets: this.sets.map((set, k) =>
        set && this.hands[k]
          ? { high: set.high.map((i) => showSet(k, this.hands[k][i])), low: set.low.map((i) => showSet(k, this.hands[k][i])) }
          : null,
      ),
      dealer: [...(this.hands[DEALER_HAND] ?? [])],
      dealerSet: this.dealerSet
        ? {
            high: this.dealerSet.high.map((i) => this.hands[DEALER_HAND][i]),
            low: this.dealerSet.low.map((i) => this.hands[DEALER_HAND][i]),
          }
        : null,
      results: this.results.map((r) => (r ? { ...r } : null)),
      timer,
    };
  }

  /** Who's at the table (not counting anyone who's left mid-round). */
  players(): PlayerSummary[] {
    return this.seats.flatMap((s) => (s && !s.leaving ? [{ id: s.userId, username: s.username }] : []));
  }

  /** Each watcher gets their own view (their cards only). */
  private broadcast() {
    const room = this.io.sockets.adapter.rooms.get(this.channel);
    for (const id of room ?? []) {
      const socket = this.io.sockets.sockets.get(id);
      socket?.emit(this.stateEvent, this.view(socket.data.player?.id));
    }
  }

  private seatIndex(userId: number) {
    return this.seats.findIndex((s) => s?.userId === userId);
  }

  /** People still at the table (not bots, nor anyone who's left mid-round). */
  private humans() {
    return this.seats.filter((s) => s && !s.bot && !s.leaving);
  }

  /** One person at the table (bots don't count): they get as long as they like. */
  private alone() {
    return this.humans().length === 1;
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

  private clearBotTimers() {
    for (const t of this.botTimers) clearTimeout(t);
    this.botTimers = [];
  }

  /**
   * Between rounds, with people seated: wait for them to ready up, dealing when
   * they all have, or when the timer runs out (no timer for someone alone).
   */
  private maybeStart() {
    if (this.phase !== "waiting" || this.humans().length === 0) return;
    if (this.humans().every((s) => s!.ready)) return this.deal();
    if (this.alone()) this.clearTimer();
    else if (!this.timer) this.setTimer(PG_TIMING.readyMs, () => this.readyTimeUp());
  }

  /** Out of time to ready up: deal in whoever's bet. If nobody has, wait again. */
  private readyTimeUp() {
    if (this.humans().some((s) => s!.bets.main >= PG_RULES.minBet)) this.deal();
    else this.setTimer(PG_TIMING.readyMs, () => this.readyTimeUp());
    this.broadcast();
  }

  /**
   * Shuffle a fresh deck into seven stacks of seven, pick the starting number, and
   * hand the stacks out from that position round. (4 cards are left over.)
   */
  private deal() {
    this.round++;
    this.start = 1 + Math.floor(this.random() * 7);
    this.shuffleAndDeal();
    // Rigged: shuffle again until it comes out right (still one real deck).
    for (let n = 0; n < RIG_TRIES && !this.rigSatisfied(); n++) this.shuffleAndDeal();
    // Bots always bet (now and then on the side bets too); people play if they've put a bet down.
    const side = () => (this.random() < BOT_SIDE_BET_CHANCE ? BOT_SIDE_BET : 0);
    for (const s of this.seats) if (s?.bot) s.bets = { main: BOT_BET, aceHigh: side(), fortuneBonus: side() };
    this.inRound = this.seats.map((s) => !!s && s.bets.main >= PG_RULES.minBet);
    this.sets = this.seats.map(() => null);
    this.dealerSet = null;
    this.surrendered = this.seats.map(() => false);
    this.results = this.seats.map(() => null);
    // Everyone readies up afresh next time (bots stay ready).
    for (const s of this.seats) if (s) s.ready = !!s.bot;
    this.phase = "dealing";
    // The cards are all decided now; clients show the stacks landing on the schedule.
    this.setTimer(dealDurationMs(), () => this.startSetting());
    this.broadcast();
  }

  private shuffleAndDeal() {
    // A rigged Fortune Bonus hand is made up first, and the rest dealt from what's left of the deck.
    const rig = this.fortuneRig;
    const rigSeat = rig ? this.seatIndex(rig.userId) : -1;
    const made = rig && rigSeat >= 0 ? fortuneHand(rig.kind, this.random) : [];
    const key = (c: PgCard) => JSON.stringify(c);
    const gone = new Set(made.map(key));
    const deck = pgDeck().filter((c) => !gone.has(key(c)));
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    this.hands = [];
    for (const hand of dealOrder(this.start!))
      this.hands[hand] = made.length && hand === rigSeat ? made : deck.splice(0, PG_RULES.cardsPerHand);
  }

  private rigSatisfied() {
    const rig = this.aceHighRig;
    if (!rig) return true;
    const dealer = this.hands[DEALER_HAND];
    // "both" is the dealer and the admin who set it.
    if (rig.kind === "both") return aceHighKind(dealer, this.hands[this.seatIndex(rig.userId)] ?? []) === "both";
    return aceHighSeven(dealer) && dealer.includes("joker") === (rig.kind === "dealerJoker");
  }

  /** The dealer has ace-high pai gow this round: everyone pushes. */
  private dealerAceHigh() {
    return aceHighSeven(this.hands[DEALER_HAND]);
  }

  private startSetting() {
    this.phase = "setting";
<<<<<<< HEAD
    // Someone alone takes as long as they like to set their hand (anyone who's left
    // during the deal is seen to by watchLeavers).
    if (this.humans().length >= 2) this.setTimer(PG_TIMING.settingMs, () => this.setTimeUp());
=======
    // Someone alone takes as long as they like to set their hand (unless they've walked out).
    if (!this.alone() || this.leftMidRound.size) this.setTimer(PG_TIMING.settingMs, () => this.setTimeUp());
>>>>>>> 586321c27c1844b0ac5421716cf87954fb374f1f
    // The dealer lays out their hand, face up, once the players have had a look at theirs.
    this.botTimers.push(
      setTimeout(() => {
        if (this.phase !== "setting") return;
        this.layOutDealer();
        this.broadcast();
      }, PG_TIMING.dealerSetMs),
    );
    // Bots set their hands after a moment's "thought".
    this.seats.forEach((s, k) => {
      if (!s?.bot || !this.inRound[k]) return;
      const delay = PG_TIMING.botSetMs * (0.5 + this.random());
      this.botTimers.push(
        setTimeout(() => {
          if (this.phase !== "setting" || this.seats[k]?.userId !== s.userId) return;
          this.sets[k] = houseWay(this.hands[k]);
          this.checkAllSet();
          this.broadcast();
        }, delay),
      );
    });
    this.watchLeavers();
    this.checkAllSet();
    this.broadcast();
  }

  /** Seat k's hand isn't set yet (nor surrendered). */
  private unset(k: number) {
    return !!this.seats[k] && this.inRound[k] && !this.sets[k] && !this.surrendered[k];
  }

  /**
   * Set seat k's hand for them, the best way to play it against the dealer's (as the
   * hint button does). With the dealer on ace high it makes no difference: the house way.
   */
  private autoSet(k: number): SetIndices {
    this.layOutDealer();
    const cards = this.hands[k];
    return this.dealerAceHigh() ? houseWay(cards) : bestPlay(cards, this.dealerHands()).split;
  }

  /** Time's up: anyone still setting has their hand set for them. */
  private setTimeUp() {
    this.seats.forEach((_, k) => {
      if (this.unset(k)) this.sets[k] = this.autoSet(k);
    });
    this.finishSetting();
  }

  /**
   * Anyone who's left mid-round still has their hand played: it's set for them when
   * their clock runs out. With two or more people still at the table that's the setting
   * clock as usual. Otherwise there's no clock (someone alone takes as long as they
   * like), so those who've left get BJ_TIMING.leftAloneMs.
   */
  private watchLeavers() {
    const waiting = this.phase === "setting" && this.seats.some((s, k) => s?.leaving && this.unset(k));
    if (!waiting || this.humans().length >= 2) {
      if (this.leaverTimer) clearTimeout(this.leaverTimer);
      this.leaverTimer = null;
      return;
    }
    if (this.leaverTimer) return;
    this.leaverTimer = setTimeout(() => {
      this.leaverTimer = null;
      if (this.phase !== "setting") return;
      this.seats.forEach((s, k) => {
        if (s?.leaving && this.unset(k)) this.sets[k] = this.autoSet(k);
      });
      this.checkAllSet();
      this.broadcast();
    }, BJ_TIMING.leftAloneMs);
  }

  /** Once everyone still in the round has set their hand, the round's over. */
  private checkAllSet() {
    if (this.phase !== "setting") return;
    const waiting = this.seats.some((s, k) => s && this.inRound[k] && !this.sets[k] && !this.surrendered[k]);
    if (!waiting) this.finishSetting();
  }

  /** The dealer splits their hand high and low, the house way. */
  private layOutDealer() {
    if (!this.dealerSet) this.dealerSet = houseWay(this.hands[DEALER_HAND]);
  }

  private finishSetting() {
    this.clearBotTimers();
    if (this.leaverTimer) clearTimeout(this.leaverTimer);
    this.leaverTimer = null;
    this.layOutDealer(); // if everyone was quicker than the dealer
    this.phase = "done";
    // Every hand's turned up against the dealer's and the main bets are paid.
    const paid: { userId: number; net: number }[] = [];
    this.seats.forEach((s, k) => {
      if (!s || !this.inRound[k]) return;
      this.results[k] = this.settle(k);
      paid.push({ userId: s.userId, net: this.results[k]!.net });
    });
    this.hooks.onSettle(paid);
    // Big side bet wins stay up longer, as at the other tables.
    this.setTimer(PG_TIMING.doneMs + bigWinExtraMs(pgWonBets(this.seats, this.results)), () => this.endRound());
    this.broadcast();
  }

  private dealerHands(): PgHands {
    const set = this.dealerSet ?? houseWay(this.hands[DEALER_HAND]);
    const cards = this.hands[DEALER_HAND];
    return { high: set.high.map((i) => cards[i]), low: set.low.map((i) => cards[i]) };
  }

  /**
   * How seat k's bets do against the dealer. The main bet: even money for winning both hands
   * (no commission), a push for one each (or on the dealer's ace-high pai gow), the
   * bet lost for losing both. Surrendering loses part of it. A hand not set yet is
   * set the house way.
   *
   * Side bets are settled on their own and added on, whatever the main bet did: an
   * ace-high push doesn't change them (but surrendering gives up a Fortune Bonus win).
   */
  private settle(k: number): PgResult {
    const main = this.settleMain(k);
    const aceHigh = this.settleAceHigh(k);
    const fortune = this.settleFortune(k);
    const envy = this.settleEnvy(k);
    const result = { ...main, aceHigh, fortune, envy, net: 0 };
    result.net = main.mainNet + (aceHigh?.net ?? 0) + (fortune?.net ?? 0) + envyTotal(result);
    return result;
  }

  private settleMain(k: number): Omit<PgResult, "aceHigh" | "fortune" | "envy" | "net"> {
    const bet = this.seats[k]!.bets.main;
    if (this.surrendered[k]) {
      const mainNet = -Math.round(bet * PG_RULES.surrenderLoss);
      return { outcome: "surrender", high: null, low: null, acePush: false, mainNet };
    }
    const cards = this.hands[k];
    const set = this.sets[k] ?? houseWay(cards);
    const r = mainOutcome({ high: set.high.map((i) => cards[i]), low: set.low.map((i) => cards[i]) }, this.dealerHands());
    const mainNet = r.outcome === "win" ? bet : r.outcome === "lose" ? -bet : 0;
    return { outcome: r.outcome, high: r.high, low: r.low, acePush: this.dealerAceHigh(), mainNet };
  }

  /** The Ace High side bet: it's all in the cards dealt, however they're set. */
  private settleAceHigh(k: number): PgResult["aceHigh"] {
    const bet = this.seats[k]!.bets.aceHigh;
    if (!bet) return null;
    const kind = aceHighKind(this.hands[DEALER_HAND], this.hands[k]);
    return { bet, kind, net: kind ? bet * ACE_HIGH_PAYS[kind] : -bet };
  }

  /** The Fortune Bonus side bet: the best hand in the seven cards, however they're set. Surrendering the hand loses it. */
  private settleFortune(k: number): PgResult["fortune"] {
    const bet = this.seats[k]!.bets.fortuneBonus;
    if (!bet) return null;
    const kind = this.surrendered[k] ? null : fortuneKind(this.hands[k]);
    return { bet, kind, net: kind ? bet * FORTUNE_PAYS[kind].pays : -bet };
  }

  /**
   * Envy: betting the Fortune Bonus also pays a flat amount for each other player dealt
   * a big hand, whether or not they bet on it themselves. Not your own, nor the dealer's.
   */
  private settleEnvy(k: number): PgResult["envy"] {
    if (this.seats[k]!.bets.fortuneBonus < PG_RULES.envyMinBet) return [];
    return this.seats.flatMap((s, other) => {
      if (!s || other === k || !this.inRound[other]) return [];
      const kind = fortuneKind(this.hands[other]);
      return kind && FORTUNE_PAYS[kind].envy ? [{ username: s.username, kind, won: FORTUNE_PAYS[kind].envy }] : [];
    });
  }

  private endRound() {
    // Anyone who left mid-round has had their hand played: their seat frees now.
    if (this.seats.some((s) => s?.leaving)) {
      this.seats = this.seats.map((s) => (s?.leaving ? null : s));
      // That was the last person: the bots go too.
      if (this.humans().length === 0) {
        this.seats = this.seats.map(() => null);
        this.placed.clear();
        this.stop();
        this.broadcast();
        this.hooks.onSeatsChanged();
        return;
      }
      this.hooks.onSeatsChanged();
    }
    this.phase = "waiting";
    this.start = null;
    this.hands = [];
    // Bets come off the spots (Repeat puts last round's back).
    this.placed.clear();
    this.seats.forEach((s, k) => {
      if (!s) return;
      if (this.inRound[k]) s.lastBets = s.bets;
      s.bets = pgNoBets();
    });
    this.inRound = this.seats.map(() => false);
    this.sets = this.seats.map(() => null);
    this.dealerSet = null;
    this.surrendered = this.seats.map(() => false);
    this.results = this.seats.map(() => null);
    this.clearTimer();
    // Whoever walked out mid-round (and didn't come back) goes now.
    const gone = [...this.leftMidRound];
    this.leftMidRound.clear();
    for (const userId of gone) {
      const k = this.seatIndex(userId);
      if (k >= 0) this.removeSeat(k);
    }
    if (gone.length && this.humans().length === 0) {
      this.seats = this.seats.map(() => null);
      this.stop();
    } else this.maybeStart();
    this.broadcast();
    if (gone.length) this.hooks.onSeatsChanged();
  }

  /** Nobody (but bots) left: stop and clear the table. */
  private stop() {
    this.clearTimer();
    this.clearBotTimers();
    if (this.leaverTimer) clearTimeout(this.leaverTimer);
    this.leaverTimer = null;
    this.phase = "waiting";
    this.start = null;
    this.hands = [];
    this.inRound = this.seats.map(() => false);
    this.sets = this.seats.map(() => null);
    this.dealerSet = null;
    this.surrendered = this.seats.map(() => false);
    this.results = this.seats.map(() => null);
    this.leftMidRound.clear();
  }

  // ---------- Player input ----------

  /**
   * A player ends their turn: their seven cards split into high (5) and low (2), by
   * index. Once the dealer's shown ace high it makes no difference, so it doesn't have
   * to be set (or set right): it's set the house way instead.
   */
  setHand(userId: number, high: unknown, low: unknown): string | null {
    const k = this.seatIndex(userId);
    if (k < 0) return "You're not seated";
    if (this.phase !== "setting") return "It isn't time to set your hand";
    if (!this.inRound[k]) return "You're not in this round";
    if (this.sets[k] || this.surrendered[k]) return "You've already ended your turn";
    const cards = this.hands[k];
    let problem: string | null = null;
    if (!validSet(high, low)) problem = "Put 5 cards in your high hand and 2 in your low hand";
    else if (fouled({ high: high.map((i) => cards[i]), low: (low as number[]).map((i) => cards[i]) }))
      problem = "Your high hand has to beat your low hand";
    if (problem && !(this.dealerSet && this.dealerAceHigh())) return problem;
    this.sets[k] = problem ? houseWay(cards) : { high: [...(high as number[])], low: [...(low as number[])] };
    this.checkAllSet();
    this.broadcast();
    return null;
  }

  /** The player's seat, if they can change their bets now (or why not). */
  private bettingSeat(userId: number): PaiGowSeat | string {
    const k = this.seatIndex(userId);
    if (k < 0) return "You're not seated";
    if (this.phase !== "waiting") return "Bets are closed";
    return this.seats[k]!;
  }

  // Betting works as it does at blackjack (shared/blackjack.ts).

  /** Between rounds: add chips to one of your bets (up to its max). */
  addBet(userId: number, amount: unknown, spot: unknown = "main"): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    if (!PG_BET_SPOTS.includes(spot as PgBetSpot)) return "Invalid bet spot";
    if (!Number.isInteger(amount) || (amount as number) <= 0) return "Invalid bet";
    const b = spot as PgBetSpot;
    const max = b === "main" ? PG_RULES.maxBet : PG_RULES.sideBetMax;
    // Going over the limit bets up to the limit; only a spot already at the max refuses.
    const added = Math.min(amount as number, max - s.bets[b]);
    if (added <= 0) return `Max ${b === "main" ? "bet" : "side bet"} is ${max.toLocaleString()}`;
    s.bets[b] += added;
    this.placed.set(userId, [...(this.placed.get(userId) ?? []), { spot: b, amount: added }]);
    s.ready = false;
    this.broadcast();
    return null;
  }

  /** Between rounds: take back the last bet placed on a spot. */
  undoBet(userId: number, spot: unknown): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    if (!PG_BET_SPOTS.includes(spot as PgBetSpot)) return "Invalid bet spot";
    const placed = this.placed.get(userId) ?? [];
    const i = placed.map((p) => p.spot).lastIndexOf(spot as PgBetSpot);
    if (i < 0) return "Nothing to take back there";
    const [last] = placed.splice(i, 1);
    s.bets[last.spot] -= last.amount;
    s.ready = false;
    this.broadcast();
    return null;
  }

  /** Between rounds: take all your bets back. */
  clearBet(userId: number): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    s.bets = pgNoBets();
    this.placed.delete(userId);
    s.ready = false;
    this.broadcast();
    return null;
  }

  /** Between rounds: bet what you did last round, and deal. */
  repeatBet(userId: number): string | null {
    const s = this.bettingSeat(userId);
    if (typeof s === "string") return s;
    if (!pgBetTotal(s.lastBets)) return "No previous bet";
    s.bets = { ...s.lastBets };
    // A repeated bet counts as one bet per spot.
    this.placed.set(
      userId,
      PG_BET_SPOTS.filter((b) => s.bets[b] > 0).map((spot) => ({ spot, amount: s.bets[spot] })),
    );
    return this.ready(userId);
  }

  /** A player is ready for the next deal (with a bet down). Once everyone seated is, the cards go out. */
  ready(userId: number): string | null {
    const k = this.seatIndex(userId);
    if (k < 0) return "You're not seated";
    if (this.phase !== "waiting") return "The round's already under way";
    const { bets } = this.seats[k]!;
    if (bets.main < PG_RULES.minBet)
      return pgBetTotal(bets) ? `Side bets need a main bet of at least ${PG_RULES.minBet}` : `Minimum bet is ${PG_RULES.minBet}`;
    this.seats[k]!.ready = true;
    this.maybeStart();
    this.broadcast();
    return null;
  }

  /** Between rounds, a player moves to an open seat. */
  moveSeat(userId: number, to: unknown): string | null {
    const k = this.seatIndex(userId);
    if (k < 0) return "You're not seated";
    if (this.phase !== "waiting") return "You can change seats between rounds";
    if (!Number.isInteger(to) || (to as number) < 0 || (to as number) >= PG_RULES.seats) return "There's no such seat";
    if (this.seats[to as number]) return "That seat's taken";
    this.seats[to as number] = this.seats[k];
    this.seats[k] = null;
    this.broadcast();
    return null;
  }

  /** A player gives up their hand this round, taking the loss (a Fortune Bonus win too). It ends their turn. */
  surrender(userId: number): string | null {
    const k = this.seatIndex(userId);
    if (k < 0) return "You're not seated";
    if (this.phase !== "setting") return "You can only surrender while setting your hand";
    if (!this.inRound[k]) return "You're not in this round";
    if (this.sets[k] || this.surrendered[k]) return "You've already ended your turn";
    if (this.dealerAceHigh()) return "The dealer has ace high: you push";
    this.surrendered[k] = true;
    this.checkAllSet();
    this.broadcast();
    return null;
  }

  // ---------- Seating ----------

  sit(user: PlayerSummary): string | null {
    const k = this.seatIndex(user.id);
    if (k >= 0) {
<<<<<<< HEAD
      // Back again (another tab, after a reconnect, or before a hand they walked out on is over).
      this.seats[k]!.connected = true;
      this.seats[k]!.leaving = false;
=======
      // Back again (another tab, after a reconnect, or after walking out mid-round).
      this.seats[k]!.connected = true;
      this.leftMidRound.delete(user.id);
>>>>>>> 586321c27c1844b0ac5421716cf87954fb374f1f
    } else {
      // As near the middle as there's room, like the bots.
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
      this.seats[free] = { userId: user.id, username: name, connected: true, ready: false, ...noBets() };
    }
    this.clearGrace(user.id);
    this.watchLeavers();
    this.maybeStart();
    this.broadcast();
    this.hooks.onSeatsChanged();
    return null;
  }

  leave(userId: number) {
    this.clearGrace(userId);
    const k = this.seatIndex(userId);
    if (k < 0) return;
<<<<<<< HEAD
    const s = this.seats[k]!;
    if (s.leaving) return;
    this.placed.delete(userId);
    if (this.aceHighRig?.userId === userId) this.aceHighRig = null; // a rig goes with whoever set it
    if (this.fortuneRig?.userId === userId) this.fortuneRig = null;
    const mid = this.inRound[k] && (this.phase === "dealing" || this.phase === "setting");
    if (mid && !s.bot) {
      // Walking out mid-round doesn't save the bet: the hand's still played out (set for
      // them once their clock runs out, see watchLeavers) and the seat frees after.
      s.leaving = true;
      s.connected = false;
      s.ready = false;
    } else {
      this.seats[k] = null;
      this.results[k] = null;
      this.inRound[k] = false;
      this.sets[k] = null;
      this.surrendered[k] = false;
    }
    // Bots only play alongside people: once the last person leaves, they go too (after
    // the round, if anyone who's left still has a hand in it).
    if (this.humans().length === 0 && !this.seats.some((x) => x?.leaving)) {
=======
    // Walking out mid-round doesn't take the hand with them: it stays and plays out, in
    // case they come back. If they don't, it's set the house way when time's up (the
    // clock runs even if they were alone), settled like anyone's, and then they go.
    const mid = this.inRound[k] && (this.phase === "dealing" || this.phase === "setting");
    if (mid && !this.seats[k]!.bot) {
      this.leftMidRound.add(userId);
      this.seats[k]!.connected = false;
      if (this.phase === "setting" && !this.timer) this.setTimer(PG_TIMING.settingMs, () => this.setTimeUp());
      this.broadcast();
      return;
    }
    this.removeSeat(k);
    // Bots only play alongside people: once the last person leaves, they go too.
    if (this.humans().length === 0) {
>>>>>>> 586321c27c1844b0ac5421716cf87954fb374f1f
      this.seats = this.seats.map(() => null);
      this.stop();
    } else {
      // Down to one person (or none) mid-round: no more clock on setting their hand.
      if (this.phase === "setting" && this.humans().length < 2) this.clearTimer();
      this.watchLeavers();
      this.checkAllSet();
<<<<<<< HEAD
=======
      // Down to one person mid-round: no more clock on setting their hand (unless it's someone who walked out).
      if (this.phase === "setting" && this.alone() && !this.leftMidRound.size) this.clearTimer();
>>>>>>> 586321c27c1844b0ac5421716cf87954fb374f1f
      this.maybeStart(); // everyone left may be ready now (or they're alone: no clock)
    }
    this.broadcast();
    this.hooks.onSeatsChanged();
  }

  /** Takes someone's seat away, with their hand. */
  private removeSeat(k: number) {
    const userId = this.seats[k]!.userId;
    this.seats[k] = null;
    this.placed.delete(userId);
    if (this.aceHighRig?.userId === userId) this.aceHighRig = null; // a rig goes with whoever set it
    if (this.fortuneRig?.userId === userId) this.fortuneRig = null;
    this.results[k] = null;
    this.inRound[k] = false;
    this.sets[k] = null;
    this.surrendered[k] = false;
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

  // ---------- Testing rigs (admins only) ----------

  rigsFor(_userId: number) {
    return { aceHigh: this.aceHighRig?.kind ?? null, fortune: this.fortuneRig?.kind ?? null };
  }

  /**
   * Make every deal an ace high, or give yourself a Fortune Bonus hand every time (null:
   * back to normal), from the next deal. If the two can't both happen, the new one
   * turns the other off.
   */
  setRigs(userId: number, change: { aceHigh?: unknown; fortune?: unknown }): string | null {
    const { aceHigh, fortune } = change;
    if (aceHigh != null && !Object.hasOwn(ACE_HIGH_PAYS, String(aceHigh))) return "Unknown ace high rig";
    if (fortune != null && !Object.hasOwn(FORTUNE_PAYS, String(fortune))) return "Unknown Fortune Bonus rig";
    if (aceHigh !== undefined) this.aceHighRig = aceHigh === null ? null : { kind: aceHigh as AceHighKind, userId };
    if (fortune !== undefined) this.fortuneRig = fortune === null ? null : { kind: fortune as FortuneKind, userId };
    if (this.aceHighRig && this.fortuneRig && !rigsMix(this.aceHighRig.kind, this.fortuneRig.kind)) {
      if (fortune != null) this.aceHighRig = null;
      else this.fortuneRig = null;
    }
    return null;
  }

  // ---------- Test bots (admins only) ----------
  // Bots take the free seat nearest the middle, and set their hands the house way.

  addBot(): string | null {
    const seat = SEAT_ORDER.find((i) => !this.seats[i]);
    if (seat === undefined) return "The table is full";
    const names = new Set(this.seats.map((s) => s?.username));
    let n = 1;
    while (names.has(`Bot${n}`)) n++;
    this.seats[seat] = { userId: this.nextBotId--, username: `Bot${n}`, connected: true, bot: true, ready: true, ...noBets() };
    this.broadcast();
    this.hooks.onSeatsChanged();
    return null;
  }

  /** Takes away the most recently added bot. */
  removeBot(): string | null {
    const bots = this.seats.filter((s): s is PaiGowSeat => !!s?.bot);
    if (!bots.length) return "There are no bots at the table";
    const last = bots.reduce((a, b) => (b.userId < a.userId ? b : a)); // newest has the lowest id
    this.leave(last.userId);
    return null;
  }
}
