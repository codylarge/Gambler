import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { PG_RULES, type FortuneKind, type PgCard, type PgSetHand } from "../../../../shared/paigow";
import { aceHighPaiGow, bestPlay, fortuneKind, fouled, mainOutcome, rankHigh, type BestPlay, type PgHands, type PgOutcome } from "../../../../shared/paigowHands";
import { startDrag } from "../../drag";
import { emitAck, type PaiGowSnapshot } from "../../realtime";

// ---- Setting your hand ----
// Your seven cards sit big along the bottom of the screen. Click cards to pick them
// (or drag them) and click (or drop on) the H or L box at your seat to put them
// there; click a placed card to take it back. With 5 in H and 2 in L, End turn. Or
// Surrender: give up the hand this round, taking the loss.
// Where your cards are stays on your screen until you end your turn.

export type Box = "H" | "L";
export const BOX_SIZE: Record<Box, number> = { H: PG_RULES.highCards, L: PG_RULES.lowCards };
const BOX_NAME: Record<Box, string> = { H: "high", L: "low" };

export interface HandSetting {
  /** Your seven cards (empty if you're not in this round). */
  cards: PgCard[];
  /** Where each card is: a box, or still in your hand (null). */
  where: (Box | null)[];
  /** The cards in a box, left to right. */
  inBox: (box: Box) => number[];
  selected: number[];
  /** You can move cards about now (it's time to set, and you haven't ended your turn). */
  active: boolean;
  /** Your hand as you set it, once you've ended your turn. */
  submitted: PgSetHand | null;
  /** You gave up your hand this round. */
  surrendered: boolean;
  /** The dealer has ace high: you push whatever you do, so you can end your turn without setting your hand. */
  aceHigh: boolean;
  /** You bet the Fortune Bonus and your cards make this bonus hand (surrendering gives it up). */
  bonus: FortuneKind | null;
  /** You can end your turn: 5 in H and 2 in L (and no foul), or the dealer has ace high. */
  ready: boolean;
  /** The hands as placed fouls (the low hand outranks the high one). */
  foul: boolean;
  /** The dealer's laid-out hand, once it's out. */
  dealer: PgHands | null;
  /** How your hand as placed does against the dealer's (once it's all placed, without a foul, and the dealer's laid out). */
  outcome: PgOutcome | null;
  /** The best way to set your cards against the dealer's (once the dealer's laid out). */
  best: BestPlay | null;
  /** Put every card where the best play has it. */
  playBest: () => void;
  toggle: (i: number) => void;
  /** Put cards (the picked ones, if none given) in a box. */
  place: (box: Box, cards?: number[]) => void;
  /** Take a card back into your hand. */
  unplace: (i: number) => void;
  endTurn: () => void;
  /** Give up your hand this round (taking the loss). */
  surrender: () => void;
  /** Surrender has been clicked once, and is waiting for a second click to confirm. */
  confirming: boolean;
  setConfirming: (on: boolean) => void;
  /** Start dragging a card (and the rest of the picked ones, if it's one) onto a `data-drop="cards:…"`: a box, or back to the hand. */
  dragStart: (i: number, e: PointerEvent) => void;
}

export const HandSettingContext = createContext<HandSetting | null>(null);
export const useHandSettingContext = () => useContext(HandSettingContext);

export function useHandSetting(snap: PaiGowSnapshot | null, myUserId: number | undefined, onError: (msg: string) => void) {
  const view = snap?.view;
  const k = view ? view.seats.findIndex((s) => !!s && s.userId === myUserId) : -1;
  const inRound = !!view && k >= 0 && view.inRound[k];
  const cards = inRound ? (view.hands[k].filter((c) => c !== null) as PgCard[]) : [];
  const submitted = inRound ? view.sets[k] : null;
  const surrendered = inRound && view.surrendered[k];
  const active =
    !!view && view.phase === "setting" && inRound && !submitted && !surrendered && cards.length === PG_RULES.cardsPerHand;

  // Starts afresh each round.
  const round = view?.round ?? 0;
  const [state, setState] = useState({ round, where: [] as (Box | null)[], selected: [] as number[], confirming: false });
  useEffect(() => {
    if (state.round !== round) setState({ round, where: [], selected: [], confirming: false });
  }, [round, state.round]);
  const where = state.round === round ? state.where : [];
  const selected = state.round === round ? state.selected : [];
  const confirming = state.round === round && state.confirming;
  const setConfirming = (on: boolean) => setState((s) => ({ ...s, confirming: on }));
  const whereOf = (i: number) => where[i] ?? null;
  // Kept sorted as they're placed, the way the dealer lays a hand out.
  const inBox = (box: Box) => {
    const placed = cards.flatMap((_, i) => (whereOf(i) === box ? [i] : []));
    return placed.length ? rankHigh(placed.map((i) => cards[i])).order.map((n) => placed[n]) : [];
  };
  const count = (box: Box) => cards.filter((_, i) => whereOf(i) === box).length;

  const toggle = (i: number) => {
    if (!active) return;
    setState((s) => ({
      ...s,
      selected: s.selected.includes(i) ? s.selected.filter((j) => j !== i) : [...s.selected, i],
    }));
  };

  const place = (box: Box, given?: number[]) => {
    if (!active) return;
    const moving = (given ?? selected).filter((i) => whereOf(i) !== box);
    if (!moving.length) return;
    if (count(box) + moving.length > BOX_SIZE[box]) {
      onError(`Your ${BOX_NAME[box]} hand holds ${BOX_SIZE[box]} cards`);
      return;
    }
    setState((s) => {
      const next = [...s.where];
      for (const i of moving) next[i] = box;
      return { ...s, where: next, selected: [], confirming: false };
    });
  };

  const unplace = (i: number) => {
    if (!active) return;
    setState((s) => {
      const next = [...s.where];
      next[i] = null;
      return { ...s, where: next, confirming: false };
    });
  };

  const full = active && count("H") === BOX_SIZE.H && count("L") === BOX_SIZE.L;
  const placed = (box: Box) => cards.filter((_, i) => whereOf(i) === box);
  const dealer = view?.dealerSet ?? null;
  const aceHigh = !!dealer && aceHighPaiGow(dealer);
  // With ace high it makes no difference how the hand's set, so nothing's held up.
  const foul = full && !aceHigh && fouled({ high: placed("H"), low: placed("L") });
  const bonus = inRound && view.seats[k]!.bets.fortuneBonus && cards.length === PG_RULES.cardsPerHand ? fortuneKind(cards) : null;
  const ready = active && (aceHigh || (full && !foul));
  const outcome = full && !foul && dealer ? mainOutcome({ high: placed("H"), low: placed("L") }, dealer).outcome : null;

  // Face up: once the dealer's hand is laid out, there's a best way to play yours
  // (every split is tried: see bestPlay). Worked out once per round.
  const bestKey = dealer && cards.length === PG_RULES.cardsPerHand ? round : null;
  const best = useMemo(
    () => (bestKey !== null ? bestPlay(cards, dealer!) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bestKey],
  );

  const playBest = () => {
    if (!active || !best) return;
    const next: (Box | null)[] = cards.map(() => null);
    for (const i of best.split.high) next[i] = "H";
    for (const i of best.split.low) next[i] = "L";
    setState((s) => ({ ...s, where: next, selected: [], confirming: false }));
  };

  const endTurn = useCallback(async () => {
    if (!ready) return;
    const err = await emitAck("pg:set", { high: inBox("H"), low: inBox("L") });
    if (err) onError(err);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, where, cards.length, onError]);

  const surrender = async () => {
    if (!active) return;
    const err = await emitAck("pg:surrender");
    if (err) onError(err);
  };

  // A drag drops onto the hand as it is by then, not as it was when the drag began.
  const latest = useRef({ place, unplace });
  useEffect(() => {
    latest.current = { place, unplace };
  });
  const dragStart = (i: number, e: PointerEvent) => {
    if (!active) return;
    const group = selected.includes(i) ? selected : [i];
    startDrag(e, {
      sources: () => group.flatMap((g) => document.querySelector(`[data-pg-card="${g}"] > *`) ?? []),
      accepts: "cards:",
      onDrop: (to) => {
        if (to === "hand") group.forEach(latest.current.unplace);
        else latest.current.place(to as Box, group);
      },
    });
  };

  const setting: HandSetting = {
    cards,
    where: cards.map((_, i) => whereOf(i)),
    inBox,
    selected,
    active,
    submitted,
    surrendered,
    ready,
    foul,
    aceHigh,
    bonus,
    dealer,
    outcome,
    best,
    playBest,
    toggle,
    place,
    unplace,
    endTurn,
    surrender,
    confirming,
    setConfirming,
    dragStart,
  };
  return setting;
}
