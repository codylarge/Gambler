import { useCallback, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router";
import { BJ_RULES } from "../../../shared/blackjack";
import { getGame } from "../../../shared/games";
import { PG_RULES } from "../../../shared/paigow";
import { useAuth } from "../auth";
import { useSession } from "../socket";
import GameIcon from "../components/GameIcon";
import BlackjackTable, { statusText } from "../games/blackjack/BlackjackTable";
import PaiGowTable, { statusText as paiGowStatus, useTableClock } from "../games/paigow/PaiGowTable";
import { useBaccaratWatch, useCountdown, usePaiGowWatch, useTableWatch } from "../realtime";
import BaccaratTable, { ScoreboardModal, resultLine } from "../games/baccarat/BaccaratTable";
import BaccaratBoard from "../games/baccarat/BaccaratBoard";
import { BAC_RULES, type BaccaratView } from "../../../shared/baccarat";
import { useTableTheme } from "../tableTheme";

/**
 * A game's public room, seen from outside: a live view of the table, what it's up
 * to and how many seats are taken. Viewing doesn't count you as in the room; "Join room" seats you.
 */
export default function Room() {
  const { gameId } = useParams();
  const game = getGame(gameId);
  // The page takes the table's colours (its buttons, the status, the players list).
  useTableTheme(game?.id ?? "");
  if (!game) return <Navigate to="/" replace />;

  return (
    <>
      <Link to="/" className="text-sm text-stone-400 hover:text-primary">
        ← Back to the floor
      </Link>
      {game.id === "pai-gow" ? (
        <PaiGowRoom gameId={game.id} name={game.name} />
      ) : game.id === "baccarat" ? (
        <BaccaratRoom gameId={game.id} name={game.name} />
      ) : game.live ? (
        <LiveRoom gameId={game.id} name={game.name} />
      ) : (
        <ComingSoonRoom gameId={game.id} name={game.name} />
      )}
    </>
  );
}

function RoomHeader({ gameId, name, children }: { gameId: string; name: string; children?: React.ReactNode }) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-5">
      <GameIcon gameId={gameId} className="w-20" />
      <div className="flex-1">
        <p className="text-sm uppercase tracking-[0.2em] text-primary/80">Public room</p>
        <h1 className="font-display text-4xl font-extrabold">{name}</h1>
      </div>
      {/* On phones the buttons share the full width, side by side; from sm up they sit at the right. */}
      <div className="flex w-full gap-3 *:flex-1 *:text-center sm:w-auto sm:*:flex-none">
        <Link
          to={`/table/${gameId}/solo`}
          className="rounded-lg border border-primary/50 px-5 py-2.5 font-semibold text-primary transition hover:bg-primary hover:text-on-primary"
        >
          Play solo
        </Link>
        {children}
      </div>
    </div>
  );
}

type RoomPlayer = { userId: number; username: string };

/** "Join room" (or "Return to table" / "Table full"), plus any reason a join was just refused. */
function JoinButton({ gameId, players, seats }: { gameId: string; players: RoomPlayer[]; seats: number }) {
  const { user } = useAuth();
  const session = useSession();
  const navigate = useNavigate();
  const full = players.length >= seats;
  const alreadySeated = !!session && players.some((p) => p.userId === session.id);
  return (
    <button
      onClick={() => navigate(`/table/${gameId}/play`)}
      disabled={full && !alreadySeated}
      className="rounded-lg bg-primary px-5 py-2.5 font-semibold text-on-primary transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {alreadySeated ? "Return to table" : full ? "Table full" : user ? "Join room" : "Join as guest"}
    </button>
  );
}

/** Why joining just failed (the play page sends you back here with the reason). */
function JoinError() {
  const location = useLocation();
  const joinError = (location.state as { error?: string } | null)?.error;
  if (!joinError) return null;
  return (
    <p className="mt-4 rounded-lg border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-red-300">
      Couldn't join: {joinError}
    </p>
  );
}

/** What the table's up to, and how many seats are taken. "Empty" with nobody there. */
function StatusCard({ status, taken, seats }: { status: string | null; taken: number; seats: number }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-felt-900/80 p-5">
      <h2 className="mb-1 font-display text-lg font-semibold">Table status</h2>
      <p className="text-sm text-primary">{status === null ? "…" : taken === 0 ? "Empty" : status}</p>
      <p className="mt-1 text-xs text-stone-400">
        {taken}/{seats} seats taken
      </p>
    </div>
  );
}

function LiveRoom({ gameId, name }: { gameId: string; name: string }) {
  const snap = useTableWatch(gameId);
  const countdown = useCountdown(snap);
  const players = snap?.view.seats.flatMap((s) => (s && !s.leaving ? [s] : [])) ?? [];

  return (
    <>
      <RoomHeader gameId={gameId} name={name}>
        <JoinButton gameId={gameId} players={players} seats={BJ_RULES.seats} />
      </RoomHeader>
      <JoinError />

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_280px]">
        <section className="aspect-[16/10] w-full">
          {snap ? (
            <BlackjackTable snap={snap} compact />
          ) : (
            <div className="grid h-full place-items-center rounded-[3rem] border-8 border-[#150d08] felt-charcoal text-stone-300/70">
              Connecting…
            </div>
          )}
        </section>
        <aside>
          <StatusCard
            status={snap ? statusText(snap.view, undefined, countdown?.seconds) : null}
            taken={players.length}
            seats={BJ_RULES.seats}
          />
        </aside>
      </div>
    </>
  );
}

/** Pai Gow's room: the table, and what it's up to. */
function PaiGowRoom({ gameId, name }: { gameId: string; name: string }) {
  const snap = usePaiGowWatch(gameId);
  const { remainingMs } = useTableClock(snap);
  const session = useSession();
  const players = snap?.view.seats.flatMap((s) => (s && !s.leaving ? [s] : [])) ?? [];

  return (
    <>
      <RoomHeader gameId={gameId} name={name}>
        <JoinButton gameId={gameId} players={players} seats={PG_RULES.seats} />
      </RoomHeader>
      <JoinError />

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_280px]">
        <section className="aspect-[3/4] max-h-[80vh] w-full sm:aspect-[16/10]">
          <PaiGowTable snap={snap} myUserId={session?.id} compact />
        </section>
        <aside>
          <StatusCard status={snap ? paiGowStatus(snap.view, remainingMs) : null} taken={players.length} seats={PG_RULES.seats} />
        </aside>
      </div>
    </>
  );
}

/** What the Baccarat table's up to, in a few words. */
function baccaratStatus(view: BaccaratView, remainingMs: number | null) {
  if (view.phase === "waiting")
    return remainingMs != null ? `Taking bets · ${Math.ceil(remainingMs / 1000)}s` : "Taking bets";
  if (view.phase === "done" && view.coup) return resultLine(view.coup).text;
  return "Dealing";
}

/** Baccarat's room: the table, what it's up to, and its scoreboard (live, click it for the big one). */
function BaccaratRoom({ gameId, name }: { gameId: string; name: string }) {
  const snap = useBaccaratWatch(gameId);
  const { remainingMs } = useTableClock(snap);
  const session = useSession();
  const players = snap?.view.seats.flatMap((s) => (s && !s.leaving ? [s] : [])) ?? [];
  const [boardOpen, setBoardOpen] = useState(false);
  const closeBoard = useCallback(() => setBoardOpen(false), []);

  return (
    <>
      <RoomHeader gameId={gameId} name={name}>
        <JoinButton gameId={gameId} players={players} seats={BAC_RULES.seats} />
      </RoomHeader>
      <JoinError />

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
        {/* The table's own shape (it's wide), so a phone has no empty space round it. */}
        <section className="aspect-[1000/610] max-h-[80vh] w-full">
          <BaccaratTable snap={snap} myUserId={session?.id} compact />
        </section>
        <aside className="flex flex-col gap-6">
          <StatusCard
            status={snap ? baccaratStatus(snap.view, remainingMs) : null}
            taken={players.length}
            seats={BAC_RULES.seats}
          />
          {snap && (
            <button
              onClick={() => setBoardOpen(true)}
              className="group block w-full max-w-md self-center overflow-hidden rounded-lg text-left transition hover:brightness-110 lg:max-w-none"
              title="Open the scoreboard"
            >
              <BaccaratBoard history={snap.view.history} />
              <span className="mt-1 block text-center text-xs text-stone-400 group-hover:text-primary">
                Click to enlarge
              </span>
            </button>
          )}
        </aside>
      </div>
      {boardOpen && snap && <ScoreboardModal history={snap.view.history} onClose={closeBoard} />}
    </>
  );
}

function ComingSoonRoom({ gameId, name }: { gameId: string; name: string }) {
  return (
    <>
      <RoomHeader gameId={gameId} name={name} />
      <section className="mt-6 grid min-h-80 place-items-center rounded-[3rem] border-8 border-[#3b2412] bg-felt-700 shadow-inner shadow-black/60">
        <p className="text-stone-300/70">The {name} table is coming soon.</p>
      </section>
    </>
  );
}
