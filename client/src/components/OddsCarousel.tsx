import { useState, type CSSProperties, type ReactNode } from "react";

/** The room the arrows take, both together (px): leave it out of the odds' width. */
export const CAROUSEL_ARROWS_W = 2 * (28 + 6);

/**
 * The side bets' printed odds on a phone, one at a time: there's no room for two.
 * With more than one, arrows either side switch between them (round and round).
 */
export default function OddsCarousel({
  items,
  className = "",
  style,
}: {
  items: ReactNode[];
  className?: string;
  style?: CSSProperties;
}) {
  const [shown, setShown] = useState(0);
  if (!items.length) return null;
  const i = shown % items.length;
  if (items.length === 1)
    return (
      <div className={`flex justify-center ${className}`} style={style}>
        {items[0]}
      </div>
    );
  const step = (by: number) => setShown((i + by + items.length) % items.length);
  return (
    <div className={`flex items-center justify-center gap-1.5 ${className}`} style={style}>
      <Arrow dir="left" onClick={() => step(-1)} />
      <div className="flex min-h-0 min-w-0 justify-center">{items[i]}</div>
      <Arrow dir="right" onClick={() => step(1)} />
    </div>
  );
}

function Arrow({ dir, onClick }: { dir: "left" | "right"; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="bj-plain pointer-events-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/50 text-stone-100 shadow-lg transition hover:border-white/60 hover:text-white"
      title={dir === "left" ? "Previous side bet" : "Next side bet"}
      aria-label={dir === "left" ? "Previous side bet" : "Next side bet"}
    >
      <svg
        viewBox="0 0 16 16"
        className="h-3.5 w-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        {dir === "left" ? <path d="M10 3.5 5.5 8l4.5 4.5" /> : <path d="M6 3.5 10.5 8 6 12.5" />}
      </svg>
    </button>
  );
}
