import { useEffect, useState } from "react";
import { Link } from "react-router";
import { GAMES } from "../../../shared/games";
import { api, type User } from "../api";
import { useAuth } from "../auth";
import GameIcon from "../components/GameIcon";
import { formatNet, netColor } from "../format";
import { useFloorCounts, useOnlinePlayers } from "../realtime";

export default function Floor() {
  const { user } = useAuth();
  const counts = useFloorCounts();
  const online = useOnlinePlayers();
  const [leaders, setLeaders] = useState<User[]>([]);

  useEffect(() => {
    api.leaderboard().then((r) => setLeaders(r.players)).catch(() => {});
  }, []);

  return (
    <>
      <section className="mt-2">
        <p className="text-sm uppercase tracking-[0.2em] text-gold-400/80">Welcome to</p>
        <h1 className="font-display text-5xl font-extrabold">The Floor</h1>
        <p className="mt-2 text-stone-400">Pick a table to see who's playing, or play solo.</p>
      </section>

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_280px]">
        {/* Game buttons */}
        <section className="grid grid-cols-1 content-start gap-5 sm:grid-cols-2">
          {GAMES.map((g) => {
            const n = counts[g.id] ?? 0;
            return (
              <Link
                key={g.id}
                to={`/table/${g.id}`}
                className="group rounded-2xl border border-white/10 bg-felt-900/80 p-4 transition hover:-translate-y-1 hover:border-gold-500/50 hover:shadow-xl hover:shadow-black/40"
              >
                <GameIcon gameId={g.id} className="w-full transition group-hover:brightness-110" />
                <div className="mt-3 flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-xl font-semibold">{g.name}</h2>
                  <span className={`text-xs ${n ? "text-emerald-400" : "text-stone-500"}`}>
                    {g.live ? `${n} playing` : "Coming soon"}
                  </span>
                </div>
              </Link>
            );
          })}
        </section>

        {/* Sidebar */}
        <aside className="space-y-6">
          <div className="rounded-2xl border border-white/10 bg-felt-900/80 p-5">
            <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-semibold">
              <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px] shadow-emerald-400" />
              Online now ({online.length})
            </h2>
            {online.length === 0 ? (
              <p className="text-sm text-stone-500">No one logged in right now.</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {online.map((p) => (
                  <li key={p.id} className={`w-max max-w-full truncate rounded-full border px-2.5 ${p.id === user?.id ? "border-primary bg-primary/20 text-stone-100" : "border-transparent text-stone-300"}`}>
                    {p.username}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-2xl border border-white/10 bg-felt-900/80 p-5">
            <h2 className="mb-3 font-display text-lg font-semibold">Leaderboard</h2>
            {leaders.length === 0 ? (
              <p className="text-sm text-stone-500">No players yet.</p>
            ) : (
              <ol className="space-y-1.5 text-sm">
                {leaders.map((p, i) => (
                  <li key={p.id} className="flex justify-between">
                    <span className="text-stone-300">
                      <span className="mr-2 text-stone-500">{i + 1}.</span>
                      {p.username}
                    </span>
                    <span className={`tabular-nums ${netColor(p.netTotal)}`}>{formatNet(p.netTotal)}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </aside>
      </div>
    </>
  );
}
