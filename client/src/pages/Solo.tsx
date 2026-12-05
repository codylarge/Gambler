import { Link, Navigate, useParams } from "react-router";
import { getGame } from "../../../shared/games";
import GameIcon from "../components/GameIcon";

/**
 * Solo play: the whole game runs in the browser, no server or other players.
 * Each game's solo version will be built here later.
 */
export default function Solo() {
  const { gameId } = useParams();
  const game = getGame(gameId);
  if (!game) return <Navigate to="/" replace />;

  return (
    <>
      <Link to={`/table/${game.id}`} className="text-sm text-stone-400 hover:text-gold-300">
        ← Back to the {game.name} room
      </Link>

      <div className="mt-4 flex items-center gap-5">
        <GameIcon gameId={game.id} className="w-20" />
        <div>
          <p className="text-sm uppercase tracking-[0.2em] text-gold-400/80">Solo</p>
          <h1 className="font-display text-4xl font-extrabold">{game.name}</h1>
        </div>
      </div>

      <section className="mt-6 grid min-h-96 place-items-center rounded-[3rem] border-8 border-[#3b2412] bg-felt-700 shadow-inner shadow-black/60">
        <p className="text-stone-300/70">Solo {game.name} is coming soon.</p>
      </section>
    </>
  );
}
