import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { BJ_RULES, type DealerAceRig, type Push22Rig } from "../../../shared/blackjack";
import { ENABLE_TEST_BOTS, getGame } from "../../../shared/games";
import { useAuth } from "../auth";
import { preloadCards } from "../components/PlayingCard";
import { formatNet, netColor } from "../format";
import BlackjackControls from "../games/blackjack/BlackjackControls";
import BlackjackTable, { type SpotHandler } from "../games/blackjack/BlackjackTable";
import { emitAck, useTableWatch } from "../realtime";
import { socket, useSession } from "../socket";

// Leaving is deferred a tick so React's dev-mode double-mount (unmount + instant
// remount) doesn't make you leave and rejoin, which would stand your hands mid-round.
let pendingLeave: ReturnType<typeof setTimeout> | null = null;

/** Full-screen multiplayer table. Being on this page = being seated (logged in or as a guest). */
export default function Play() {
  const { gameId } = useParams();
  const game = getGame(gameId);
  if (!game || !game.live) return <Navigate to="/" replace />;
  return <PlayView gameId={game.id} name={game.name} />;
}

function PlayView({ gameId, name }: { gameId: string; name: string }) {
  const { user } = useAuth();
  const session = useSession();
  const myId = session?.id;
  const navigate = useNavigate();
  const snap = useTableWatch(gameId);
  const [toast, setToast] = useState<string | null>(null);

  // Take a seat on arrival (and again after any reconnect); give it up when leaving the page.
  useEffect(() => {
    if (pendingLeave) clearTimeout(pendingLeave);
    pendingLeave = null;
    preloadCards();

    const sit = async () => {
      const err = await emitAck("table:sit", gameId);
      if (err) navigate(`/table/${gameId}`, { replace: true, state: { error: err } });
    };
    socket.on("connect", sit);
    if (socket.connected) sit();

    return () => {
      socket.off("connect", sit);
      pendingLeave = setTimeout(() => socket.emit("table:leave"), 0);
    };
  }, [gameId, navigate]);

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

  // Betting: the selected chip goes onto whichever spot you click.
  const [chip, setChip] = useState<number | null>(null);
  const onSpot = useCallback<SpotHandler>(
    (spot, _el, action) => {
      if (action === "undo") send("bj:undo", { spot });
      else if (chip) send("bj:bet", { spot, amount: chip });
      else setToast("Select a chip first");
    },
    [chip, send],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setChip(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="flex items-center justify-between gap-2 border-b border-white/10 bg-black/30 px-2 py-2 sm:gap-4 sm:px-4 sm:py-2.5 [@media(max-height:500px)]:py-1">
        <div className="flex items-center gap-2">
          <Link
            to={`/table/${gameId}`}
            className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-stone-300 transition hover:border-gold-400 hover:text-gold-300"
          >
            ← Leave<span className="hidden sm:inline"> table</span>
          </Link>
          {session?.admin && mySeat && <RigControls onError={setToast} />}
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
          <div className="font-display text-lg font-bold text-gold-400">{name}</div>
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

      <footer className="grid min-h-20 place-items-center border-t border-white/10 bg-felt-950/90 px-2 py-2 sm:min-h-24 sm:px-4 sm:py-3 [@media(max-height:500px)]:min-h-0 [@media(max-height:500px)]:py-1.5">
        {snap && myId != null && (
          <BlackjackControls view={snap.view} myUserId={myId} send={send} chip={chip} onChip={setChip} />
        )}
        {!user && (
          <p className="mt-2 hidden text-[11px] text-stone-500 sm:block [@media(max-height:500px)]:hidden">Playing as a guest. Winnings aren't saved; log in to keep a net total.</p>
        )}
      </footer>

      {toast && (
        <div className="animate-pop fixed bottom-28 left-1/2 -translate-x-1/2 rounded-lg border border-red-400/30 bg-red-950/90 px-4 py-2 text-sm text-red-200 shadow-xl">
          {toast}
        </div>
      )}
    </div>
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
function RigControls({ onError }: { onError: (msg: string) => void }) {
  const [rigs, setRigs] = useState<{
    unlimitedSplits: boolean;
    push22: Push22Rig | null;
    dealerAce: DealerAceRig | null;
  }>({
    unlimitedSplits: false,
    push22: null,
    dealerAce: null,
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
        className={`rounded px-2 py-0.5 hover:bg-white/10 hover:text-stone-200 ${rigs.unlimitedSplits ? "bg-gold-400/20 text-gold-300" : ""}`}
        title="Deal yourself a pair, then the same rank every card so you can keep splitting"
      >
        ∞ Splits
      </button>
      <label className="flex items-center gap-1 rounded px-1 hover:text-stone-200" title="Make the dealer end on exactly 22">
        P22
        <select
          value={rigs.push22 ?? ""}
          onChange={(e) => change({ push22: (e.target.value || null) as Push22Rig | null })}
          className={`rounded bg-black/40 px-1 py-0.5 ${rigs.push22 ? "text-gold-300" : ""}`}
        >
          {PUSH22_RIGS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1 rounded px-1 hover:text-stone-200" title="Deal the dealer an Ace up, to test insurance">
        Ace
        <select
          value={rigs.dealerAce ?? ""}
          onChange={(e) => change({ dealerAce: (e.target.value || null) as DealerAceRig | null })}
          className={`rounded bg-black/40 px-1 py-0.5 ${rigs.dealerAce ? "text-gold-300" : ""}`}
        >
          <option value="">Off</option>
          <option value="blackjack">With BJ</option>
          <option value="noBlackjack">No BJ</option>
        </select>
      </label>
    </div>
  );
}
