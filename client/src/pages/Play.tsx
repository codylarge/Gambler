import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import {
  BJ_RULES,
  BJ_VARIANTS,
  RANKS,
  TRILUX_NAMES,
  type BetSpot,
  type DealerAceRig,
  type FixedCards,
  type Push22Rig,
  type Rank,
  type SideBet,
  type TriluxKind,
} from "../../../shared/blackjack";
import { ENABLE_TEST_BOTS, getGame } from "../../../shared/games";
import { useAuth } from "../auth";
import { useChipPlacement } from "../components/ChipMenu";
import { preloadCards } from "../components/PlayingCard";
import { formatNet, netColor } from "../format";
import BlackjackControls from "../games/blackjack/BlackjackControls";
import BlackjackTable from "../games/blackjack/BlackjackTable";
import { blackjackSummary } from "../games/blackjack/roundSummary";
import RoundSummary from "../components/RoundSummary";
import { emitAck, useTableWatch, useTakeSeat } from "../realtime";
import PaiGowPlay from "../games/paigow/PaiGowPlay";
import BaccaratPlay from "../games/baccarat/BaccaratPlay";
import { socket, useSession } from "../socket";
import { useTableTheme } from "../tableTheme";

/** Full-screen multiplayer table. Being on this page = being seated (logged in or as a guest). */
export default function Play() {
  const { gameId } = useParams();
  const game = getGame(gameId);
  if (!game || !game.live) return <Navigate to="/" replace />;
  if (game.id === "pai-gow") return <PaiGowPlay gameId={game.id} name={game.name} />;
  if (game.id === "baccarat") return <BaccaratPlay gameId={game.id} name={game.name} />;
  return <PlayView gameId={game.id} name={game.name} />;
}

function PlayView({ gameId, name }: { gameId: string; name: string }) {
  const { user } = useAuth();
  const session = useSession();
  const myId = session?.id;
  const snap = useTableWatch(gameId);
  const [toast, setToast] = useState<string | null>(null);

  useTakeSeat(gameId, preloadCards);

  // This table's colours for the whole page, popups included (they render outside it).
  useTableTheme(gameId);

  // Clear the toast after a few seconds.
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(id);
  }, [toast]);

  const send = useCallback(async (event: string, payload?: unknown) => {
    const err = await (payload === undefined ? emitAck(event) : emitAck(event, payload));
    if (err) setToast(err);
  }, []);

  const betsOpen = snap?.view.phase === "waiting" || snap?.view.phase === "betting";
  const { chip, setChip, onSpot, dropChip, menu: chipMenu } = useChipPlacement<BetSpot>({
    open: betsOpen,
    place: (spot, amount) => send("bj:bet", { spot, amount }),
    undo: (spot) => send("bj:undo", { spot }),
  });

  // Running win/loss for this visit (the only total guests get, since they aren't saved).
  const [sessionNet, setSessionNet] = useState(0);
  const counted = useRef(false);
  useEffect(() => {
    const v = snap?.view;
    if (!v) return;
    if (v.phase !== "settled") {
      counted.current = false;
      return;
    }
    const mine = v.seats.find((s) => s?.userId === myId);
    if (!counted.current && mine?.roundNet != null) {
      counted.current = true;
      setSessionNet((n) => n + mine.roundNet!);
    }
  }, [snap, myId]);

  const mySeat = snap?.view.seats.find((s) => s?.userId === myId);
  const seated = snap?.view.seats.filter((s) => s && !s.leaving).length ?? 0;
  const botCount = snap?.view.seats.filter((s) => s?.bot && !s.leaving).length ?? 0;

  return (
    // Nothing here is for selecting, and the browser's own dragging only gets in the way of ours.
    <div className="flex h-dvh select-none flex-col overflow-hidden" onDragStart={(e) => e.preventDefault()}>
      <header className="flex items-center justify-between gap-2 border-b border-white/10 bg-black/30 px-2 py-2 sm:gap-4 sm:px-4 sm:py-2.5 [@media(max-height:500px)]:py-1">
        <div className="flex items-center gap-2">
          <Link
            to={`/table/${gameId}`}
            className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-stone-300 transition hover:border-primary hover:text-primary"
          >
            ← Leave<span className="hidden sm:inline"> table</span>
          </Link>
          {session?.admin && mySeat && snap && (
            <RigControls onError={setToast} sideBets={BJ_VARIANTS[snap.view.variant].sideBets} />
          )}
          {ENABLE_TEST_BOTS && session?.admin && (
            <div className="flex items-center gap-1 rounded-lg border border-dashed border-white/15 px-1.5 py-1 text-xs text-stone-400">
              <span className="hidden px-1 sm:inline">Bots</span>
              <button
                onClick={() => send("table:addBot")}
                disabled={seated >= BJ_RULES.seats}
                className="rounded px-2 py-0.5 hover:bg-white/10 hover:text-stone-200 disabled:opacity-30"
                title="Add a bot player (for testing)"
              >
                +<span className="hidden sm:inline"> Add</span>
              </button>
              <button
                onClick={() => send("table:removeBot")}
                disabled={botCount === 0}
                className="rounded px-2 py-0.5 hover:bg-white/10 hover:text-stone-200 disabled:opacity-30"
                title="Remove a bot player"
              >
                −<span className="hidden sm:inline"> Remove</span>
              </button>
            </div>
          )}
        </div>
        <div className="text-center">
          <div className="font-display text-lg font-bold text-primary">{name}</div>
          <div className="hidden text-[11px] text-stone-400 sm:block [@media(max-height:500px)]:hidden">
            {seated}/{BJ_RULES.seats} seated · Bets {BJ_RULES.minBet}–{BJ_RULES.maxBet.toLocaleString()}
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
            <div className={`text-xs tabular-nums ${netColor(sessionNet)}`}>Session {formatNet(sessionNet)}</div>
          </div>
        )}
      </header>

      <main className="min-h-0 flex-1 p-2 sm:p-3 md:p-5 [@media(max-height:500px)]:p-1.5">
        {snap ? (
          <BlackjackTable snap={snap} myUserId={myId} onSpot={onSpot} />
        ) : (
          <div className="grid h-full place-items-center text-stone-400">Connecting to the table…</div>
        )}
      </main>

      <footer className="grid min-h-20 place-items-center border-t border-white/15 bg-gradient-to-b from-[#303033] to-[#121213] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] px-2 py-2 sm:min-h-24 sm:px-4 sm:py-3 [@media(max-height:500px)]:min-h-0 [@media(max-height:500px)]:py-1.5">
        {snap && myId != null && (
          <BlackjackControls view={snap.view} myUserId={myId} send={send} chip={chip} onChip={setChip} onDropChip={dropChip} />
        )}
        {!user && (
          <p className="mt-2 hidden text-[11px] text-stone-500 sm:block [@media(max-height:500px)]:hidden">Playing as a guest. Winnings aren't saved; log in to keep a net total.</p>
        )}
      </footer>

      {chipMenu}

      <Summary summary={snap ? blackjackSummary(snap.view, myId) : null} />

      {toast && (
        <div className="animate-pop fixed bottom-28 left-1/2 -translate-x-1/2 rounded-lg border border-red-400/30 bg-red-950/90 px-4 py-2 text-sm text-red-200 shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

/** The round summary popup, once a round's settled. */
function Summary({ summary }: { summary: ReturnType<typeof blackjackSummary> }) {
  return (
    <RoundSummary
      roundKey={summary?.key ?? ""}
      lines={summary?.lines ?? null}
      total={summary?.total ?? 0}
      jackpot={summary?.jackpot}
    />
  );
}

const PUSH22_RIGS: { value: Push22Rig | ""; label: string }[] = [
  { value: "", label: "Off" },
  { value: "any", label: "Any 22" },
  { value: "suited", label: "Suited" },
  { value: "colored", label: "Same colour" },
  { value: "other", label: "Other" },
];

/** Admin testing tools: deal yourself endless pairs, or make the dealer end on 22. Apply from the next deal. */
function RigControls({ onError, sideBets }: { onError: (msg: string) => void; sideBets: SideBet[] }) {
  const [rigs, setRigs] = useState<{
    unlimitedSplits: boolean;
    push22: Push22Rig | null;
    dealerAce: DealerAceRig | null;
    fixedCards: FixedCards;
    dealerUp: Rank | null;
    trilux: TriluxKind | null;
  }>({
    unlimitedSplits: false,
    push22: null,
    dealerAce: null,
    fixedCards: [null, null],
    dealerUp: null,
    trilux: null,
  });

  const change = useCallback(
    (c: Partial<typeof rigs>) => {
      socket.emit("admin:rigs", c, (res: { error?: string; rigs?: typeof rigs }) => {
        if (res.error) onError(res.error);
        else if (res.rigs) setRigs(res.rigs);
      });
    },
    [onError],
  );
  // Read the current settings when the controls appear.
  useEffect(() => change({}), [change]);

  return (
    <div
      className="flex items-center gap-1 rounded-lg border border-dashed border-white/15 px-1.5 py-1 text-xs text-stone-400"
      title="Testing rigs (admin only). They apply from the next deal."
    >
      <span className="hidden px-1 sm:inline">Rig</span>
      <button
        onClick={() => change({ unlimitedSplits: !rigs.unlimitedSplits })}
        className={`rounded px-2 py-0.5 hover:bg-white/10 hover:text-stone-200 ${rigs.unlimitedSplits ? "bg-primary/20 text-primary" : ""}`}
        title="Deal yourself a pair, then the same rank every card so you can keep splitting"
      >
        ∞ Splits
      </button>
      {sideBets.includes("push22") && (
        <label className="flex items-center gap-1 rounded px-1 hover:text-stone-200" title="Make the dealer end on exactly 22">
          P22
          <select
            value={rigs.push22 ?? ""}
            onChange={(e) => change({ push22: (e.target.value || null) as Push22Rig | null })}
            className={`rounded bg-black/40 px-1 py-0.5 ${rigs.push22 ? "text-primary" : ""}`}
          >
            {PUSH22_RIGS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {sideBets.includes("trilux") && (
        <label
          className="flex items-center gap-1 rounded px-1 hover:text-stone-200"
          title="Deal this Trilux hand (your first two cards + the dealer's up card) to everyone with a Trilux bet"
        >
          3-Card
          <select
            value={rigs.trilux ?? ""}
            onChange={(e) => change({ trilux: (e.target.value || null) as TriluxKind | null })}
            className={`rounded bg-black/40 px-1 py-0.5 ${rigs.trilux ? "text-primary" : ""}`}
          >
            <option value="">Off</option>
            {(Object.keys(TRILUX_NAMES) as TriluxKind[]).map((k) => (
              <option key={k} value={k}>
                {TRILUX_NAMES[k]}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="flex items-center gap-1 rounded px-1 hover:text-stone-200" title="Deal the dealer an Ace up, to test insurance">
        Ace
        <select
          value={rigs.dealerAce ?? ""}
          onChange={(e) => change({ dealerAce: (e.target.value || null) as DealerAceRig | null })}
          className={`rounded bg-black/40 px-1 py-0.5 ${rigs.dealerAce ? "text-primary" : ""}`}
        >
          <option value="">Off</option>
          <option value="blackjack">With BJ</option>
          <option value="noBlackjack">No BJ</option>
        </select>
      </label>
      <label
        className="flex items-center gap-1 rounded px-1 hover:text-stone-200"
        title="The dealer's up card. Made up, not taken from the shoe (the Push 22 and Ace rigs win if they're on)"
      >
        Up
        <select
          value={rigs.dealerUp ?? ""}
          onChange={(e) => change({ dealerUp: (e.target.value || null) as Rank | null })}
          className={`rounded bg-black/40 px-1 py-0.5 ${rigs.dealerUp ? "text-primary" : ""}`}
        >
          <option value="">–</option>
          {[...RANKS].reverse().map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </label>
      <span
        className="flex items-center gap-1 rounded px-1 hover:text-stone-200"
        title="Your first and second card, by rank. Made up, not taken from the shoe: the shoe and the count are untouched"
      >
        Cards
        {([0, 1] as const).map((i) => (
          <select
            key={i}
            aria-label={`Card ${i + 1}`}
            value={rigs.fixedCards[i] ?? ""}
            onChange={(e) => {
              const next: FixedCards = [...rigs.fixedCards];
              next[i] = (e.target.value || null) as FixedCards[number];
              change({ fixedCards: next });
            }}
            className={`rounded bg-black/40 px-1 py-0.5 ${rigs.fixedCards[i] ? "text-primary" : ""}`}
          >
            <option value="">–</option>
            {[...RANKS].reverse().map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        ))}
      </span>
      <span
        className="flex items-center gap-0.5 px-1"
        title="Move the count by one: takes a low (2-6) or high (10-A) card from the bottom of the shoe, so the next cards dealt don't change"
      >
        Count
        {([-1, 1] as const).map((dir) => (
          <button
            key={dir}
            onClick={() =>
              socket.emit("admin:count", { dir }, (res: { error?: string }) => res.error && onError(res.error))
            }
            aria-label={dir > 0 ? "Raise the count" : "Lower the count"}
            className="rounded px-1.5 py-0.5 hover:bg-white/10 hover:text-stone-200"
          >
            {dir > 0 ? "+" : "−"}
          </button>
        ))}
      </span>
      <button
        onClick={() => socket.emit("admin:shuffle", (res: { error?: string }) => res.error && onError(res.error))}
        title="Reshuffle the shoe now: 6 fresh decks, count back to 0"
        className="rounded px-2 py-0.5 hover:bg-white/10 hover:text-stone-200"
      >
        Shuffle
      </button>
    </div>
  );
}
