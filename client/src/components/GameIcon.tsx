// PLACEHOLDER icons for each game. Replace with real artwork later, e.g.
// put images in client/public/assets/games/ and return an <img> here.

const PLACEHOLDER: Record<string, { initials: string; from: string; to: string }> = {
  "free-bet": { initials: "FB", from: "#1e3a8a", to: "#3b82f6" },
  trilux: { initials: "TX", from: "#581c87", to: "#a855f7" },
  "pai-gow": { initials: "PG", from: "#7f1d1d", to: "#ef4444" },
  baccarat: { initials: "BC", from: "#78350f", to: "#f59e0b" },
  craps: { initials: "CR", from: "#064e3b", to: "#10b981" },
  roulette: { initials: "RL", from: "#1f2937", to: "#dc2626" },
};

export default function GameIcon({ gameId, className = "" }: { gameId: string; className?: string }) {
  const p = PLACEHOLDER[gameId] ?? { initials: "?", from: "#333", to: "#666" };
  return (
    <div
      className={`grid aspect-square place-items-center rounded-2xl border-2 border-dashed border-white/25 ${className}`}
      style={{ background: `linear-gradient(135deg, ${p.from}, ${p.to})` }}
    >
      <span className="font-display text-3xl font-extrabold text-white/90 drop-shadow">{p.initials}</span>
    </div>
  );
}
