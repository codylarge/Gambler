import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  availableActions,
  betTotal,
  BJ_RULES,
  insuranceCost,
  isFreeDouble,
  isNatural,
  isFreeSplit,
  type Action,
  type BlackjackView,
  type Seat,
} from "../../../../shared/blackjack";
import { formatNet } from "../../format";
import { CHIP_VALUES } from "./BlackjackTable";

const ACTIONS: { action: Action; label: string; key: string }[] = [
  { action: "hit", label: "Hit", key: "h" },
  { action: "stand", label: "Stand", key: "s" },
  { action: "double", label: "Double", key: "d" },
  { action: "split", label: "Split", key: "p" },
];

const btn =
  "rounded-xl px-5 py-2.5 font-semibold transition disabled:cursor-not-allowed disabled:opacity-35";

/** The bar under the table: chips and bet buttons while betting, actions on your turn. */
export default function BlackjackControls({
  view,
  myUserId,
  send,
  chip,
  onChip,
}: {
  view: BlackjackView;
  myUserId: number;
  send: (event: string, payload?: unknown) => void;
  /** The chip selected for placing on the betting spots (null = none, spots open a chip menu). */
  chip: number | null;
  onChip: (chip: number | null) => void;
}) {
  const seatIndex = view.seats.findIndex((s) => s?.userId === myUserId);
  const seat = seatIndex >= 0 ? view.seats[seatIndex] : null;
  const myTurn = view.phase === "playing" && view.turn?.seat === seatIndex;
  const hand = myTurn ? seat?.hands[view.turn!.hand] : undefined;
  const actions = myTurn ? availableActions(seat, hand) : [];
  // Free Bet: these cost nothing (and earn a Pot of Gold coin), so they glow gold.
  const free: Partial<Record<Action, boolean>> = {
    double: actions.includes("double") && isFreeDouble(hand),
    split: actions.includes("split") && isFreeSplit(hand),
  };

  // Keyboard shortcuts on your turn: H / S / D / P.
  useEffect(() => {
    if (!myTurn) return;
    const onKey = (e: KeyboardEvent) => {
      const a = ACTIONS.find((x) => x.key === e.key.toLowerCase());
      if (a && actions.includes(a.action)) send("bj:action", { action: a.action });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [myTurn, actions, send]);

  if (!seat) return <p className="text-stone-400 lg:text-sm">Taking your seat… Refresh your screen if you're not seated soon</p>;

  // ----- Betting -----
  if (view.phase === "waiting" || view.phase === "betting") {
    const total = betTotal(seat.bets);
    const lastTotal = betTotal(seat.lastBets);
    return (
      <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-2">
        <div className="text-center">
          <div className="flex items-center gap-2">
            {CHIP_VALUES.map((v) => (
              <button
                key={v}
                onClick={() => onChip(chip === v ? null : v)}
                title={chip === v ? "Deselect" : `Select ${v}, then click a betting spot`}
                className={`rounded-full transition hover:-translate-y-1 ${
                  chip === v ? "-translate-y-1.5 ring-3 ring-gold-300 ring-offset-2 ring-offset-felt-950" : ""
                }`}
              >
                <img src={`/assets/chips/chip_${v}.webp`} alt={`${v} chip`} className="h-11 w-11 drop-shadow-lg sm:h-12 sm:w-12 md:h-14 md:w-14 [@media(max-height:500px)]:h-10 [@media(max-height:500px)]:w-10" />
              </button>
            ))}
          </div>
          <div className="mt-1.5 hidden text-[11px] text-stone-500 sm:block [@media(max-height:500px)]:hidden">
            {chip ? `Click a betting spot to place ${chip}` : "Pick a chip, then click a betting spot"} · Right-click a spot to take back
          </div>
        </div>

        <div className="text-center">
          <div className="text-xs uppercase tracking-wider text-stone-400">Total bet</div>
          <div className="text-2xl font-bold tabular-nums text-gold-300">{total.toLocaleString()}</div>
        </div>

        <div className="flex gap-2">
          {total > 0 ? (
            <>
              <button
                onClick={() => send("bj:undo")}
                title="Take back your last chip"
                className={`${btn} border border-white/15 text-stone-300 hover:border-white/40`}
              >
                Undo
              </button>
              <button onClick={() => send("bj:clear")} className={`${btn} border border-white/15 text-stone-300 hover:border-white/40`}>
                Clear
              </button>
            </>
          ) : (
            lastTotal > 0 && (
              <button
                onClick={() => send("bj:repeat")}
                title={`Main ${seat.lastBets.main}, Push 22 ${seat.lastBets.push22}, Pot of Gold ${seat.lastBets.potOfGold}`}
                className={`${btn} border border-white/15 text-stone-300 hover:border-white/40`}
              >
                Repeat bet <span className="text-xs tabular-nums opacity-60">({lastTotal.toLocaleString()})</span>
              </button>
            )
          )}
          <button
            onClick={() => send("bj:ready")}
            disabled={seat.bets.main < BJ_RULES.minBet || seat.ready}
            title={seat.bets.main < BJ_RULES.minBet ? `Place a main bet of at least ${BJ_RULES.minBet}` : undefined}
            className={`${btn} bg-gold-400 text-felt-950 hover:bg-gold-300`}
          >
            {seat.ready ? "Waiting for others…" : "Deal"}
          </button>
        </div>
      </div>
    );
  }

  // ----- Insurance -----
  if (view.phase === "insurance" && seat.insurance) {
    return <InsurancePrompt seat={seat} timer={view.timer} send={send} />;
  }

  // ----- Your turn -----
  if (myTurn) {
    return (
      <div className="flex flex-wrap justify-center gap-3">
        {ACTIONS.map(({ action, label, key }) => (
          <button
            key={action}
            onClick={() => send("bj:action", { action })}
            disabled={!actions.includes(action)}
            title={free[action] ? `Free ${label.toLowerCase()}: costs nothing and earns a Pot of Gold coin` : undefined}
            className={`${btn} min-w-28 ${
              action === "hit"
                ? "bg-emerald-600 text-white hover:bg-emerald-500"
                : action === "stand"
                  ? "bg-red-700 text-white hover:bg-red-600"
                  : "bg-gold-400 text-felt-950 hover:bg-gold-300"
            } ${free[action] ? "free-glow" : ""}`}
          >
            {free[action] && "Free "}
            {label} <span className="ml-1 text-xs opacity-60">({key.toUpperCase()})</span>
          </button>
        ))}
      </div>
    );
  }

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
            className="animate-pop relative w-full max-w-sm overflow-hidden rounded-2xl border border-gold-400/50 bg-felt-950/95 px-6 pb-6 pt-5 text-center shadow-[0_20px_60px_rgba(0,0,0,0.6)]"
          >
            <button
              onClick={() => setHelp((h) => !h)}
              aria-label="How insurance pays"
              aria-expanded={help}
              className={`absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-full border border-gold-400/70 text-sm font-bold text-gold-300 hover:bg-gold-400/15 ${help ? "bg-gold-400/20" : ""}`}
            >
              ?
            </button>
            <h2 id="insurance-title" className="mt-1 font-display text-2xl font-semibold text-gold-300">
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
                      Or risk it for <b className="text-gold-300">+{Math.floor(bet * BJ_RULES.blackjackPayout).toLocaleString()}</b>{" "}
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
                className={`${btn} min-w-32 bg-gold-400 text-felt-950 hover:bg-gold-300`}
              >
                {evenMoney ? "Take it" : "Insure"}
              </button>
              <button
                onClick={() => send("bj:insurance", { take: false })}
                className={`${btn} min-w-32 border border-white/15 text-stone-300 hover:border-white/40`}
              >
                No thanks
              </button>
            </div>

            {/* Time left to decide. */}
            {timer && (
              <div
                key={timer.remainingMs}
                className="absolute inset-x-0 bottom-0 h-1 origin-left bg-gold-400"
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
