import { startDrag } from "../../drag";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  availableActions,
  BET_SPOTS,
  betTotal,
  BJ_RULES,
  BJ_VARIANTS,
  handValue,
  insuranceCost,
  isFreeDouble,
  isNatural,
  isFreeSplit,
  type Action,
  type BlackjackView,
  type Seat,
} from "../../../../shared/blackjack";
import { hint as strategyHint, type Hint } from "../../../../shared/strategy";
import { formatNet } from "../../format";
import { CHIP_VALUES, SPOT_INFO } from "./BlackjackTable";

const ACTIONS: { action: Action; label: string; key: string }[] = [
  { action: "hit", label: "Hit", key: "h" },
  { action: "stand", label: "Stand", key: "s" },
  { action: "double", label: "Double", key: "d" },
  { action: "split", label: "Split", key: "p" },
];

/** The play buttons, left to right, then the hint button. */
const PAD: Action[] = ["split", "double", "hit", "stand"];

/** Glossy casino buttons: a top-to-bottom gradient, a light top edge and a dark bottom lip. */
export const GLOSS =
  "relative rounded-md font-black uppercase tracking-wide transition duration-150 [text-shadow:0_1px_0_rgba(255,255,255,0.25)] hover:brightness-110 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-35 disabled:saturate-50 disabled:hover:brightness-100";
const BEVEL = "inset 0 1px 0 rgba(255,255,255,0.5), inset 0 -3px 0 rgba(0,0,0,0.25), 0 3px 6px rgba(0,0,0,0.45)";

/** Each button's colours, and the glow it gets when the hint picks it. */
const TONE: Record<Action | "hint", { className: string; glow: string }> = {
  split: { className: "bg-gradient-to-b from-[#45adf7] to-[#1263c4] text-white [text-shadow:0_1px_1px_rgba(0,0,0,0.4)]", glow: "40,150,245" },
  double: { className: "bg-gradient-to-b from-[#ffd84f] to-[#ee8a10] text-[#5a2c00]", glow: "250,175,30" },
  hit: { className: "bg-gradient-to-b from-[#bdf352] to-[#5aae17] text-[#1d4704]", glow: "150,225,60" },
  stand: { className: "bg-gradient-to-b from-[#ff5446] to-[#c0150d] text-white [text-shadow:0_1px_1px_rgba(0,0,0,0.4)]", glow: "245,60,45" },
  hint: { className: "bg-gradient-to-b from-[#45adf7] to-[#1263c4] text-white [text-shadow:0_1px_1px_rgba(0,0,0,0.4)]", glow: "40,150,245" },
};

/** The other buttons in the bar, in the same glossy style: the table's primary colour for the main choice, blue for Repeat, green for yes, charcoal for the rest. */
const BTN = `${GLOSS} px-4 py-2.5 text-sm sm:px-5 sm:text-base`;
export const BTN_TONE = {
  // The table's primary colour, lighter at the top.
  gold: "bg-gradient-to-b from-[color-mix(in_oklab,var(--table-primary),white_35%)] to-[color-mix(in_oklab,var(--table-primary),black_18%)] text-on-primary",
  blue: TONE.split.className,
  green: TONE.hit.className,
  red: TONE.stand.className,
  plain: "bg-gradient-to-b from-[#626268] to-[#2c2c30] text-stone-100 [text-shadow:0_1px_1px_rgba(0,0,0,0.5)]",
};
export const BEVEL_STYLE = { boxShadow: BEVEL };

/**
 * Split / Double / Hit / Stand in the bar under the table, with a hint button (?)
 * at the end. The hint makes the right play glow in its own colour; a count
 * deviation also gets a red "Deviation 4+" tag above it. Also handles the
 * H / S / D / P keys and the warning before standing under 12. Renders nothing
 * unless it's your turn.
 */
export function ActionPad({
  view,
  myUserId,
  send,
}: {
  view: BlackjackView;
  myUserId: number;
  send: (event: string, payload?: unknown) => void;
}) {
  const seatIndex = view.seats.findIndex((s) => s?.userId === myUserId);
  const seat = seatIndex >= 0 ? view.seats[seatIndex] : null;
  const myTurn = view.phase === "playing" && view.turn?.seat === seatIndex;
  const hand = myTurn ? seat?.hands[view.turn!.hand] : undefined;
  const actions = myTurn ? availableActions(seat, hand) : [];
  // Free Bet: these cost nothing (and earn a Pot of Gold coin), so they glow gold.
  const freeTable = BJ_VARIANTS[view.variant]?.freeBet ?? true;
  const free: Partial<Record<Action, boolean>> = {
    double: freeTable && actions.includes("double") && isFreeDouble(hand),
    split: freeTable && actions.includes("split") && isFreeSplit(hand),
  };

  // The hint lasts until the hand changes (a card, or the next hand).
  const handKey = myTurn ? `${view.turn!.seat}.${view.turn!.hand}.${hand?.cards.length}` : null;
  const [hintFor, setHintFor] = useState<{ key: string; hint: Hint | null } | null>(null);
  const shown = hintFor && hintFor.key === handKey ? hintFor.hint : null;
  const toggleHint = () => {
    if (shown) return setHintFor(null);
    if (!seat || !hand || !handKey || !view.dealer[0]) return;
    // Deviations follow the true count (unrounded: running count per deck left).
    const { runningCount, decksLeft } = view.shoe;
    const trueCount = runningCount / Math.max(0.5, decksLeft);
    setHintFor({ key: handKey, hint: strategyHint(seat, hand, view.dealer[0], trueCount) });
  };
  const deviation = shown?.deviations[0];
  const best = deviation?.action ?? shown?.action;

  // Each play says which hand it's for, so a double-click can't spill onto the next hand.
  const sendPlay = (action: Action) =>
    send("bj:action", { action, hand: view.turn?.hand, cards: hand?.cards.length });

  // Standing under 12 is almost always a mistake (no card can bust you), so it asks first.
  // The question belongs to this hand: it goes away if the hand changes.
  const total = hand ? handValue(hand.cards).total : 0;
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const confirming = confirmFor != null && confirmFor === handKey;
  const play = (action: Action) => {
    if (action === "stand" && total < 12 && !confirming) return setConfirmFor(handKey);
    setConfirmFor(null);
    sendPlay(action);
  };

  // Keys: H / S / D / P, and Esc to back out of the stand warning. The listener is
  // added once and calls the latest handler: re-adding it every render (the turn
  // timer re-renders often) could swap it out mid-keypress and lose the key.
  const onKey = (e: KeyboardEvent) => {
    if (!myTurn) return;
    if (confirming) {
      if (e.key === "Escape") setConfirmFor(null);
      return; // answer the question with its buttons
    }
    const a = ACTIONS.find((x) => x.key === e.key.toLowerCase());
    // Ignore a held key's auto-repeat: one press, one action.
    if (a && !e.repeat && actions.includes(a.action)) play(a.action);
  };
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKeyRef.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  if (!myTurn) return null;

  const glowFor = (t: { glow: string }, on: boolean) => ({
    boxShadow: on ? `${BEVEL}, 0 0 22px 6px rgba(${t.glow},0.75)` : BEVEL,
  });

  return (
    <div className="flex w-full max-w-3xl items-stretch justify-center gap-2 sm:gap-3">
      {PAD.map((action) => {
        const { label, key } = ACTIONS.find((a) => a.action === action)!;
        // A free double or split already glows, so the hint leaves it as it is (a
        // deviation still gets its tag).
        const hinted = best === action;
        const picked = hinted && !free[action];
        const tone = TONE[action];
        return (
          <button
            key={action}
            onClick={() => play(action)}
            disabled={!actions.includes(action)}
            title={
              free[action]
                ? `Free ${label.toLowerCase()}: costs nothing and earns a Pot of Gold coin (${key.toUpperCase()})`
                : `${label} (${key.toUpperCase()})`
            }
            style={glowFor(tone, picked)}
            className={`${GLOSS} ${tone.className} min-w-0 flex-1 px-1 py-2.5 text-sm sm:max-w-40 sm:px-4 sm:text-lg ${
              picked ? "z-10 scale-105 brightness-125" : ""
            } ${free[action] ? (action === "split" ? "free-glow-blue" : "free-glow") : ""}`}
          >
            {hinted && deviation && (
              <span className="absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-red-600 px-1.5 py-px text-[11px] font-bold normal-case tracking-normal text-white shadow [text-shadow:none]">
                Deviation {deviation.when.replace(/^Count /, "")}
              </span>
            )}
            {free[action] && <span className="block text-[10px] leading-none sm:inline sm:text-[0.7em]">Free </span>}
            {label}
          </button>
        );
      })}
      <button
        onClick={toggleHint}
        aria-label="Hint"
        aria-pressed={!!shown}
        title="Hint: makes the right play glow (with a red tag when it's a count deviation)"
        style={glowFor(TONE.hint, !!shown)}
        className={`${GLOSS} ${TONE.hint.className} w-12 shrink-0 text-xl sm:w-16 sm:text-2xl ${shown ? "brightness-125" : ""}`}
      >
        ?
      </button>
      {confirming &&
        createPortal(
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4" onClick={() => setConfirmFor(null)}>
            <div
              role="alertdialog"
              aria-labelledby="stand-warning"
              onClick={(e) => e.stopPropagation()}
              className="animate-pop w-full max-w-xs rounded-2xl border border-red-400/50 bg-gradient-to-b from-[#303033] to-[#121213] px-6 pb-5 pt-5 text-center shadow-[0_20px_60px_rgba(0,0,0,0.6)]"
            >
              <h2 id="stand-warning" className="font-display text-2xl font-semibold text-red-300">
                Stand on {total}?
              </h2>
              <p className="mt-1 text-sm text-stone-300">No card can bust you on {total}. Taking one can only help.</p>
              <div className="mt-5 flex justify-center gap-3">
                <button
                  onClick={() => play("hit")}
                  style={BEVEL_STYLE} className={`${BTN} min-w-28 ${BTN_TONE.green}`}
                >
                  Hit instead
                </button>
                <button
                  onClick={() => play("stand")}
                  style={BEVEL_STYLE} className={`${BTN} min-w-28 ${BTN_TONE.plain}`}
                >
                  Stand anyway
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

/** The bar under the table: chips and bet buttons while betting, status the rest of the time. */
/** The bar under the table while bets are open: chips to select, your total, and Clear / Repeat / Deal. Every table's. */
export function BettingBar({
  chip,
  onChip,
  onDropChip,
  total,
  lastTotal,
  lastBets,
  mainBet,
  minBet,
  ready,
  onClear,
  onRepeat,
  onDeal,
}: {
  /** The chip selected for placing on the betting spots (null: none). */
  chip: number | null;
  onChip: (chip: number | null) => void;
  /** A chip dragged onto a betting spot. */
  onDropChip: (spot: string, chip: number) => void;
  /** All your bets together, now and last round. */
  total: number;
  lastTotal: number;
  /** Last round's bets in words. */
  lastBets: string;
  mainBet: number;
  minBet: number;
  ready: boolean;
  onClear: () => void;
  onRepeat: () => void;
  onDeal: () => void;
}) {
  return (
    // Phones: chips on top, then the total and buttons. Wider screens (and phones on
    // their side, which are short on height) keep it all on one row.
    <div className="flex flex-col items-center gap-2.5 md:flex-row md:gap-x-8 [@media(max-height:500px)]:flex-row [@media(max-height:500px)]:gap-x-5">
      <div className="text-center">
        <div className="flex items-center gap-3">
          {CHIP_VALUES.map((v) => (
            <button
              key={v}
              onClick={() => onChip(chip === v ? null : v)}
              onPointerDown={(e) => {
                const button = e.currentTarget;
                startDrag(e, { sources: () => [...button.children], accepts: "chip:", onDrop: (spot) => onDropChip(spot, v) });
              }}
              title={chip === v ? "Deselect" : `Select ${v}, then click a betting spot (or drag it there)`}
              className={`touch-none rounded-full transition hover:-translate-y-1 ${
                chip === v ? "-translate-y-1.5 ring-3 ring-primary ring-offset-2 ring-offset-[#222224]" : ""
              }`}
            >
              <img src={`/assets/chips/chip_${v}.webp`} alt={`${v} chip`} draggable={false} className="h-14 w-14 drop-shadow-lg sm:h-[4.5rem] sm:w-[4.5rem] md:h-20 md:w-20 [@media(max-height:500px)]:h-11 [@media(max-height:500px)]:w-11" />
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-5 md:gap-8">
        <div className="text-center">
          <div className="text-xs uppercase tracking-wider text-stone-400">Total bet</div>
          <div className="text-2xl font-bold tabular-nums text-primary">{total.toLocaleString()}</div>
        </div>

        <div className="flex gap-2">
          {total > 0 ? (
            <>
              <button
                onClick={() => onClear()}
                title="Take back all your chips (right-click a spot to take back one)"
                style={BEVEL_STYLE}
                className={`${BTN} ${BTN_TONE.plain}`}
              >
                Clear
              </button>
            </>
          ) : (
            lastTotal > 0 && (
              <button
                onClick={() => onRepeat()}
                title={lastBets}
                style={BEVEL_STYLE} className={`${BTN} ${BTN_TONE.blue}`}
              >
                Repeat bet <span className="text-xs tabular-nums opacity-75">({lastTotal.toLocaleString()})</span>
              </button>
            )
          )}
          <button
            onClick={() => onDeal()}
            disabled={mainBet < minBet || ready}
            title={mainBet < minBet ? `Place a main bet of at least ${minBet}` : undefined}
            style={BEVEL_STYLE} className={`${BTN} ${BTN_TONE.gold}`}
          >
            {ready ? "Waiting for others…" : "Deal"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function BlackjackControls({
  view,
  myUserId,
  send,
  chip,
  onChip,
  onDropChip,
}: {
  view: BlackjackView;
  myUserId: number;
  send: (event: string, payload?: unknown) => void;
  /** The chip selected for placing on the betting spots (null = none, spots open a chip menu). */
  chip: number | null;
  onChip: (chip: number | null) => void;
  /** A chip dragged onto a betting spot. */
  onDropChip: (spot: string, chip: number) => void;
}) {
  const seatIndex = view.seats.findIndex((s) => s?.userId === myUserId);
  const seat = seatIndex >= 0 ? view.seats[seatIndex] : null;
  const myTurn = view.phase === "playing" && view.turn?.seat === seatIndex;
  if (!seat) return <p className="text-stone-400 lg:text-sm">Taking your seat… Refresh your screen if you're not seated soon</p>;

  // ----- Betting -----
  if (view.phase === "waiting" || view.phase === "betting") {
    return (
      <BettingBar
        chip={chip}
        onChip={onChip}
        onDropChip={onDropChip}
        total={betTotal(seat.bets)}
        lastTotal={betTotal(seat.lastBets)}
        lastBets={BET_SPOTS.filter((b) => seat.lastBets[b] > 0)
          .map((b) => `${SPOT_INFO[b].label} ${seat.lastBets[b].toLocaleString()}`)
          .join(", ")}
        mainBet={seat.bets.main}
        minBet={BJ_RULES.minBet}
        ready={seat.ready}
        onClear={() => send("bj:clear")}
        onRepeat={() => send("bj:repeat")}
        onDeal={() => send("bj:ready")}
      />
    );
  }

  // ----- Insurance -----
  if (view.phase === "insurance" && seat.insurance) {
    return <InsurancePrompt seat={seat} timer={view.timer} send={send} />;
  }

  // ----- Your turn -----
  if (myTurn) return <ActionPad view={view} myUserId={myUserId} send={send} />;

  // ----- Everything else -----
  if (view.phase === "settled" && seat.roundNet != null) {
    const n = seat.roundNet;
    return (
      <p className={`text-lg font-semibold lg:text-base ${n > 0 ? "text-emerald-400" : n < 0 ? "text-red-400" : "text-stone-300"}`}>
        {n > 0
          ? `You won ${formatNet(n)}`
          : n < 0
            ? `You lost ${Math.abs(n).toLocaleString()}`
            : seat.hands.every((h) => h.result === "push")
              ? "Push. Your bet is returned"
              : "You broke even"}
      </p>
    );
  }
  if (seat.hands.length === 0) {
    return <p className="text-stone-400 lg:text-sm">Sitting out this hand. You'll be dealt in next round.</p>;
  }
  const turnSeat = view.turn ? view.seats[view.turn.seat] : null;
  return (
    <p className="text-stone-400 lg:text-sm">
      {view.phase === "dealing"
        ? "Dealing…"
        : view.phase === "dealer"
          ? "Dealer is playing…"
          : turnSeat ? `Waiting for ${turnSeat.username}…` : "…"}
    </p>
  );
}

/**
 * The dealer shows an Ace: take insurance (or even money on a blackjack) or not.
 * Asked in a popup in the middle of the screen; once answered, the bar just says
 * what you chose while the others decide.
 */
function InsurancePrompt({
  seat,
  timer,
  send,
}: {
  seat: Seat;
  timer: BlackjackView["timer"];
  send: (event: string, payload?: unknown) => void;
}) {
  const [help, setHelp] = useState(false);
  const ins = seat.insurance!;
  const cost = insuranceCost(seat);
  const bet = seat.hands[0].bet;
  const evenMoney = isNatural(seat.hands[0]);

  if (ins.decided) {
    return (
      <p className="text-stone-400 lg:text-sm">
        {ins.bet ? (evenMoney ? "Even money taken." : `Insured for ${ins.bet.toLocaleString()}.`) : "No insurance."}{" "}
        Waiting for the other players…
      </p>
    );
  }

  return (
    <>
      <p className="text-stone-400 lg:text-sm">Dealer shows an Ace…</p>
      {createPortal(
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="insurance-title"
            className="animate-pop relative w-full max-w-sm overflow-hidden rounded-2xl border border-primary/50 bg-gradient-to-b from-[#303033] to-[#121213] px-6 pb-6 pt-5 text-center shadow-[0_20px_60px_rgba(0,0,0,0.6)]"
          >
            <button
              onClick={() => setHelp((h) => !h)}
              aria-label="How insurance pays"
              aria-expanded={help}
              className={`absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-full border border-primary/70 text-sm font-bold text-primary hover:bg-primary/15 ${help ? "bg-primary/20" : ""}`}
            >
              ?
            </button>
            <h2 id="insurance-title" className="mt-1 font-display text-2xl font-semibold text-primary">
              {evenMoney ? "Even money?" : "Insurance?"}
            </h2>
            {evenMoney ? (
              <p className="mt-1 text-stone-300">Take {bet.toLocaleString()} now for your blackjack</p>
            ) : (
              <p className="mt-1 text-xl font-bold tabular-nums text-white">${cost.toLocaleString()}</p>
            )}

            {help && (
              <div className="mt-3 rounded-lg bg-black/30 px-3 py-2 text-sm leading-relaxed text-stone-300">
                {evenMoney ? (
                  <>
                    <div>
                      Win <b className="text-emerald-300">+{bet.toLocaleString()}</b> (1 to 1) for sure
                    </div>
                    <div>
                      Or risk it for <b className="text-primary">+{Math.floor(bet * BJ_RULES.blackjackPayout).toLocaleString()}</b>{" "}
                      (3 to 2), a push if the dealer has blackjack
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      Dealer blackjack: <b className="text-emerald-300">+{(cost * 2).toLocaleString()}</b> (Push)
                    </div>
                    <div>
                      No blackjack: <b className="text-red-300">−{cost.toLocaleString()}</b>
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="mt-5 flex justify-center gap-3">
              <button
                onClick={() => send("bj:insurance", { take: true })}
                style={BEVEL_STYLE} className={`${BTN} min-w-32 ${BTN_TONE.gold}`}
              >
                {evenMoney ? "Take it" : "Insure"}
              </button>
              <button
                onClick={() => send("bj:insurance", { take: false })}
                style={BEVEL_STYLE} className={`${BTN} min-w-32 ${BTN_TONE.plain}`}
              >
                No thanks
              </button>
            </div>

            {/* Time left to decide. */}
            {timer && (
              <div
                key={timer.remainingMs}
                className="absolute inset-x-0 bottom-0 h-1 origin-left bg-primary"
                style={
                  {
                    "--from": timer.remainingMs / timer.totalMs,
                    animation: `ins-shrink ${timer.remainingMs}ms linear forwards`,
                  } as React.CSSProperties
                }
              />
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
