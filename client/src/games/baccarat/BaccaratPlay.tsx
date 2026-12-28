import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { BAC_RULES, bacBetTotal, bacMainTotal, type BacBetSpot } from "../../../../shared/baccarat";
import { ENABLE_TEST_BOTS } from "../../../../shared/games";
import { useAuth } from "../../auth";
import { useChipPlacement } from "../../components/ChipMenu";
import { formatNet, netColor } from "../../format";
import { emitAck, useBaccaratWatch, useTakeSeat } from "../../realtime";
import { useSession } from "../../socket";
import { useTableTheme } from "../../tableTheme";
import { BettingBar } from "../blackjack/BlackjackControls";
import BaccaratTable from "./BaccaratTable";

/**
 * The full-screen Baccarat table. Being on this page = being seated, as at the other
 * tables. Bets can be placed (chips go on your seat's areas); the dealing comes next.
 */
export default function BaccaratPlay({ gameId, name }: { gameId: string; name: string }) {
  const { user } = useAuth();
  const session = useSession();
  const myId = session?.id;
  const snap = useBaccaratWatch(gameId);
  useTakeSeat(gameId);
  useTableTheme(gameId);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(id);
  }, [toast]);
  const send = useCallback(async (event: string, ...payload: unknown[]) => {
    const err = await emitAck(event, ...payload);
    if (err) setToast(err);
  }, []);
  const { chip, setChip, onSpot, dropChip, menu: chipMenu } = useChipPlacement<BacBetSpot>({
    open: snap?.view.phase === "waiting",
    place: (spot, amount) => send("bac:bet", { spot, amount }),
    undo: (spot) => send("bac:undo", { spot }),
  });

  const seats = snap?.view.seats ?? [];
  const mySeat = seats.find((s) => s?.userId === myId);
  const seated = seats.filter(Boolean).length;
  const botCount = seats.filter((s) => s?.bot).length;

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
          onSpot={onSpot}
          onSide={snap?.view.phase === "waiting" ? (kind) => send("bac:side", { kind }) : undefined}
        />
      </main>

      <footer className="grid min-h-20 place-items-center border-t border-white/15 bg-gradient-to-b from-[#303033] to-[#121213] px-2 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] sm:min-h-24 sm:px-4 sm:py-3 [@media(max-height:500px)]:min-h-0 [@media(max-height:500px)]:py-1.5">
        {mySeat && (
          <BettingBar
            chip={chip}
            onChip={setChip}
            onDropChip={dropChip}
            total={bacBetTotal(mySeat.bets)}
            lastTotal={0}
            lastBets=""
            mainBet={bacMainTotal(mySeat.bets)}
            minBet={BAC_RULES.minBet}
            ready={false}
            onClear={() => send("bac:clear")}
            onRepeat={() => {}}
            onDeal={() => setToast("Dealing isn't built yet: bets only for now")}
          />
        )}
      </footer>

      {chipMenu}

      {toast && (
        <div className="animate-pop fixed bottom-28 left-1/2 -translate-x-1/2 rounded-lg border border-red-400/30 bg-red-950/90 px-4 py-2 text-sm text-red-200 shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
