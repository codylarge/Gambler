// Each game's artwork (5:4, in client/public/assets/games/). Games without art yet
// get a placeholder of the same shape: initials on a gradient.

const ART: Record<string, string> = {
  "free-bet": "/assets/games/freebet.webp",
  trilux: "/assets/games/trilux.webp",
  "pai-gow": "/assets/games/paigow.webp",
  // The table's scoreboard, drawn with a made-up shoe.
  baccarat: "/assets/games/baccarat.webp",
};

const PLACEHOLDER: Record<string, { initials: string; from: string; to: string }> = {
  craps: { initials: "CR", from: "#064e3b", to: "#10b981" },
  roulette: { initials: "RL", from: "#1f2937", to: "#dc2626" },
};

export default function GameIcon({ gameId, className = "" }: { gameId: string; className?: string }) {
  const art = ART[gameId];
  if (art) {
    return (
      <img
        src={art}
        alt=""
        draggable={false}
        className={`aspect-[5/4] rounded-xl object-cover ${className}`}
      />
    );
  }
  const p = PLACEHOLDER[gameId] ?? { initials: "?", from: "#333", to: "#666" };
  return (
    <div
      className={`grid aspect-[5/4] place-items-center rounded-xl border-2 border-dashed border-white/25 ${className}`}
      style={{ background: `linear-gradient(135deg, ${p.from}, ${p.to})` }}
    >
      <span className="font-display text-3xl font-extrabold text-white/90 drop-shadow">{p.initials}</span>
    </div>
  );
}
