import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import {
  BAC_BET_SPOTS,
  BAC_RIGS,
  BAC_RULES,
  BAC_SIDE_BET_INFO,
  BAC_SPOT_NAMES,
  bacBetTotal,
  bacMainTotal,
  type BacBetSpot,
  type BacResult,
  type BacRig,
  type BaccaratSeat,
  type BaccaratView,
} from "../../../../shared/baccarat";
import { ENABLE_TEST_BOTS } from "../../../../shared/games";
import { useAuth } from "../../auth";
import { useChipPlacement } from "../../components/ChipMenu";
import { preloadCards } from "../../components/PlayingCard";
import RoundSummary from "../../components/RoundSummary";
import { formatNet, netColor } from "../../format";
import { emitAck, useBaccaratWatch, useTakeSeat } from "../../realtime";
import { socket, useSession } from "../../socket";
import { useTableTheme } from "../../tableTheme";
import { BettingBar } from "../blackjack/BlackjackControls";
import BaccaratRules from "./BaccaratRules";
import BaccaratTable from "./BaccaratTable";
import { baccaratSummary } from "./roundSummary";

/**
 * The full-screen Baccarat table. Being on this page = being seated, as at the other
 * tables. Bet on your seat's areas, press Deal, and the coup plays itself out. The ?
 * by Leave table explains the rules.
 */
export default function BaccaratPlay({ gameId, name }: { gameId: string; name: string }) {
  const { user } = useAuth();
  const session = useSession();
  const myId = session?.id;
  const snap = useBaccaratWatch(gameId);
  useTakeSeat(gameId, preloadCards);
  useTableTheme(gameId);
  const [toast, setToast] = useState<string | null>(null);
  const [rules, setRules] = useState(false);
  const closeRules = useCallback(() => setRules(false), []);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(id);
  }, [toast]);
  const send = useCallback(async (event: string, ...payload: unknown[]) => {
    const err = await emitAck(event, ...payload);
    if (err) setToast(err);
  }, []);
  const betting = snap?.view.phase === "waiting";
  const { chip, setChip, onSpot, dropChip, menu: chipMenu } = useChipPlacement<BacBetSpot>({
    open: betting,
    place: (spot, amount) => send("bac:bet", { spot, amount }),
    undo: (spot) => send("bac:undo", { spot }),
  });

  const view = snap?.view ?? null;
  const seats = view?.seats ?? [];
  const k = seats.findIndex((s) => s?.userId === myId);
  const mySeat = k >= 0 ? seats[k] : null;
  const seated = seats.filter((s) => s && !s.leaving).length;
  const botCount = seats.filter((s) => s?.bot).length;
  const summary = baccaratSummary(view, myId);

  return (
    <div className="flex h-dvh select-none flex-col overflow-hidden" onDragStart={(e) => e.preventDefault()}>
      <header className="flex items-center justify-between gap-2 border-b border-white/10 bg-black/30 px-2 py-2 sm:gap-4 sm:px-4 sm:py-2.5 [@media(max-height:500px)]:py-1">
        <div className="flex items-center gap-2">
          <Link
            to={`/table/${gameId}`}
            className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-stone-300 transition hover:border-primary hover:text-primary"
          >
            ← Leave<span className="hidden sm:inline"> table</span>
          </Link>
          <button
            onClick={() => setRules(true)}
            aria-label="How to play"
            title="How to play"
            className="grid size-8 place-items-center rounded-lg border border-white/15 text-base font-bold text-stone-300 transition hover:border-primary hover:text-primary"
          >
            ?
          </button>
          {session?.admin && mySeat && <Rigs onError={setToast} />}
          {ENABLE_TEST_BOTS && session?.admin && (
            <div className="flex items-center gap-1 rounded-lg border border-dashed border-white/15 px-1.5 py-1 text-xs text-stone-400">
              <span className="hidden px-1 sm:inline">Bots</span>
              <button
                onClick={() => send("table:addBot")}
                disabled={seated >= BAC_RULES.seats}
                className="rounded px-2 py-0.5 hover:bg-white/10 hover:text-stone-200 disabled:opacity-30"
                title="Add a bot player (for testing): it takes the free seat nearest the middle"
              >
                +<span className="hidden sm:inline"> Add</span>
              </button>
              <button
                onClick={() => send("table:removeBot")}
                disabled={botCount === 0}
                className="rounded px-2 py-0.5 hover:bg-white/10 hover:text-stone-200 disabled:opacity-30"
                title="Remove the newest bot"
              >
                −<span className="hidden sm:inline"> Remove</span>
              </button>
            </div>
          )}
        </div>
        <div className="text-center">
          <div className="font-display text-lg font-bold text-primary">{name}</div>
          <div className="hidden text-[11px] text-stone-400 sm:block [@media(max-height:500px)]:hidden">
            {seated}/{BAC_RULES.seats} seated
          </div>
        </div>
        {user ? (
          <div className="text-right text-sm">
            <div className="font-medium">{user.username}</div>
            <div className={`text-xs tabular-nums ${netColor(user.netTotal)}`}>Net {formatNet(user.netTotal)}</div>
          </div>
        ) : (
          <div className="text-right text-sm">
            <div className="font-medium">
              {mySeat?.username ?? "Guest"} <span className="text-xs font-normal text-stone-500">(guest)</span>
            </div>
          </div>
        )}
      </header>

      <main className="min-h-0 flex-1 p-2 sm:p-3 md:p-5 [@media(max-height:500px)]:p-1.5">
        <BaccaratTable
          snap={snap}
          myUserId={myId}
          onSpot={betting ? onSpot : undefined}
          onSide={betting ? (kind) => send("bac:side", { kind }) : undefined}
        />
      </main>

      <footer className="grid min-h-20 place-items-center border-t border-white/15 bg-gradient-to-b from-[#303033] to-[#121213] px-2 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] sm:min-h-24 sm:px-4 sm:py-3 [@media(max-height:500px)]:min-h-0 [@media(max-height:500px)]:py-1.5">
        {betting && mySeat ? (
          <BettingBar
            chip={chip}
            onChip={setChip}
            onDropChip={dropChip}
            total={bacBetTotal(mySeat.bets)}
            lastTotal={bacBetTotal(mySeat.lastBets)}
            lastBets={lastBetsText(mySeat)}
            mainBet={bacMainTotal(mySeat.bets)}
            minBet={BAC_RULES.minBet}
            ready={mySeat.ready}
            onClear={() => send("bac:clear")}
            onRepeat={() => send("bac:repeat")}
            onDeal={() => send("bac:ready")}
          />
        ) : (
          <FooterNote view={view} k={k} />
        )}
      </footer>

      {chipMenu}

      <RoundSummary roundKey={summary?.key ?? ""} lines={summary?.lines ?? null} total={summary?.total ?? 0} jackpot={summary?.jackpot} />

      {rules && <BaccaratRules onClose={closeRules} />}

      {toast && (
        <div className="animate-pop fixed bottom-28 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-red-400/30 bg-red-950/90 px-4 py-2 text-sm text-red-200 shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

/** Last round's bets in words, for Repeat's tooltip. */
function lastBetsText(seat: BaccaratSeat) {
  return BAC_BET_SPOTS.filter((b) => seat.lastBets[b] > 0)
    .map((b) => `${b === "side" ? BAC_SIDE_BET_INFO[seat.sideBet].name : BAC_SPOT_NAMES[b]} ${seat.lastBets[b].toLocaleString()}`)
    .join(", ");
}

/** The round's result for you, in short (the round summary has each bet). */
function resultText(r: BacResult) {
  if (r.net > 0) return `You won ${r.net.toLocaleString()}`;
  if (r.net < 0) return `You lost ${Math.abs(r.net).toLocaleString()}`;
  return "Push. Your bets are returned";
}

/** Under the table while the cards are out: what's happening for you. */
function FooterNote({ view, k }: { view: BaccaratView | null; k: number }) {
  if (!view) return null;
  const result = view.phase === "done" && k >= 0 ? view.results[k] : null;
  if (result) {
    const tone = result.net > 0 ? "text-emerald-400" : result.net < 0 ? "text-red-400" : "text-stone-200";
    return <p className={`text-center text-base font-semibold sm:text-lg ${tone}`}>{resultText(result)}</p>;
  }
  const note =
    k < 0
      ? ""
      : !view.inRound[k] && view.phase !== "waiting"
        ? "You're sitting this one out: bet for the next round."
        : view.phase === "dealing"
          ? "Bets are closed. Dealing…"
          : "Next round coming up.";
  return <p className="text-sm text-stone-400">{note}</p>;
}

/** Admin testing: make every coup come out a certain way, from the next deal. */
function Rigs({ onError }: { onError: (msg: string) => void }) {
  const [rig, setRig] = useState<BacRig | null>(null);
  const change = useCallback(
    (c: { coup?: BacRig | null }) => {
      socket.emit("admin:rigs", c, (res: { error?: string; rigs?: { coup: BacRig | null } }) => {
        if (res.error) onError(res.error);
        else if (res.rigs) setRig(res.rigs.coup);
      });
    },
    [onError],
  );
  // Read the current setting when the control appears.
  useEffect(() => change({}), [change]);

  return (
    <label
      className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-dashed border-white/15 px-1.5 py-1 text-xs text-stone-400"
      title="Testing rig (admin only): every coup comes out this way, starting with the next deal"
    >
      <span className="hidden px-1 sm:inline">Rig</span>
      <select
        aria-label="Coup rig"
        value={rig ?? ""}
        onChange={(e) => change({ coup: (e.target.value || null) as BacRig | null })}
        className={`w-14 rounded bg-black/40 px-1 py-0.5 sm:w-auto ${rig ? "text-primary" : ""}`}
      >
        <option value="">Off</option>
        {(Object.keys(BAC_RIGS) as BacRig[]).map((r) => (
          <option key={r} value={r}>
            {BAC_RIGS[r]}
          </option>
        ))}
      </select>
    </label>
  );
}
