import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router";
import { BJ_RULES } from "../../../shared/blackjack";
import { getGame } from "../../../shared/games";
import { useAuth } from "../auth";
import { useSession } from "../socket";
import GameIcon from "../components/GameIcon";
import BlackjackTable, { statusText } from "../games/blackjack/BlackjackTable";
import { useCountdown, useTableWatch } from "../realtime";

/**
 * A game's public room, seen from outside: a live view of the table and who's
 * playing. Viewing doesn't count you as in the room; "Join room" seats you.
 */
export default function Room() {
  const { gameId } = useParams();
  const game = getGame(gameId);
  if (!game) return <Navigate to="/" replace />;

  return (
    <>
      <Link to="/" className="text-sm text-stone-400 hover:text-gold-300">
        ← Back to the floor
      </Link>
      {game.live ? (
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
        <p className="text-sm uppercase tracking-[0.2em] text-gold-400/80">Public room</p>
        <h1 className="font-display text-4xl font-extrabold">{name}</h1>
      </div>
      {/* On phones the buttons share the full width, side by side; from sm up they sit at the right. */}
      <div className="flex w-full gap-3 *:flex-1 *:text-center sm:w-auto sm:*:flex-none">
        <Link
          to={`/table/${gameId}/solo`}
          className="rounded-lg border border-gold-500/50 px-5 py-2.5 font-semibold text-gold-300 transition hover:bg-gold-400 hover:text-felt-950"
        >
          Play solo
        </Link>
        {children}
      </div>
    </div>
  );
}

function LiveRoom({ gameId, name }: { gameId: string; name: string }) {
  const { user } = useAuth();
  const session = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const joinError = (location.state as { error?: string } | null)?.error;
  const snap = useTableWatch(gameId);
  const countdown = useCountdown(snap);

  const players = snap?.view.seats.filter((s) => s && !s.leaving) ?? [];
  const full = players.length >= BJ_RULES.seats;
  const alreadySeated = !!session && players.some((s) => s!.userId === session.id);

  const joinButton = (
    <button
      onClick={() => navigate(`/table/${gameId}/play`)}
      disabled={full && !alreadySeated}
      className="rounded-lg bg-gold-400 px-5 py-2.5 font-semibold text-felt-950 transition hover:bg-gold-300 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {alreadySeated ? "Return to table" : full ? "Table full" : user ? "Join room" : "Join as guest"}
    </button>
  );

  return (
    <>
      <RoomHeader gameId={gameId} name={name}>
        {joinButton}
      </RoomHeader>

      {joinError && (
        <p className="mt-4 rounded-lg border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-red-300">
          Couldn't join: {joinError}
        </p>
      )}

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

        <aside className="space-y-6">
          <div className="rounded-2xl border border-white/10 bg-felt-900/80 p-5">
            <h2 className="mb-1 font-display text-lg font-semibold">Table status</h2>
            <p className="text-sm text-gold-300">{snap ? statusText(snap.view, undefined, countdown?.seconds) : "…"}</p>
            <p className="mt-1 text-xs text-stone-400">
              {players.length}/{BJ_RULES.seats} seats taken · Bets {BJ_RULES.minBet}–{BJ_RULES.maxBet.toLocaleString()}
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-felt-900/80 p-5">
            <h2 className="mb-3 font-display text-lg font-semibold">In the room ({players.length})</h2>
            {players.length === 0 ? (
              <p className="text-sm text-stone-500">Nobody's at the table yet. Be the first!</p>
            ) : (
              <ul className="space-y-2">
                {players.map((p) => (
                  <li key={p!.userId} className="flex items-center gap-3 text-sm">
                    <span className="grid h-8 w-8 place-items-center rounded-full bg-gold-400/20 font-semibold text-gold-300">
                      {p!.username[0].toUpperCase()}
                    </span>
                    <span className="text-stone-200">
                      {p!.username}
                      {p!.userId === session?.id && <span className="text-stone-500"> (you)</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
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
