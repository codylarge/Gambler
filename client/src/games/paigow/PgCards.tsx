import type { CSSProperties, ReactNode } from "react";
import type { PgCard } from "../../../../shared/paigow";
import PlayingCard from "../../components/PlayingCard";

// Pai Gow's cards. Sized by the --cw CSS variable (a card's width), like blackjack's.

/** The joker: the deck's 53rd card. (There's no joker in the card art, so it's drawn here.) */
function JokerCard({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return (
    <div
      aria-label="Joker"
      className={`animate-deal bj-plain relative flex aspect-[167/243] select-none flex-col items-center justify-center rounded-[7%] border border-stone-300 bg-white shadow-md shadow-black/50 ${className}`}
      style={style}
    >
      <span className="absolute left-[8%] top-[4%] text-[calc(var(--cw)*0.16)] font-bold leading-none text-stone-900 [writing-mode:vertical-lr]">
        JOKER
      </span>
      <span className="text-[calc(var(--cw)*0.5)] leading-none text-stone-900">★</span>
      <span className="absolute bottom-[4%] right-[8%] rotate-180 text-[calc(var(--cw)*0.16)] font-bold leading-none text-stone-900 [writing-mode:vertical-lr]">
        JOKER
      </span>
    </div>
  );
}

/** One card: face up, the joker, or (null) face down. */
export function PgPlayingCard({ card, className = "", style }: { card: PgCard | null; className?: string; style?: CSSProperties }) {
  if (card === "joker") return <JokerCard className={`w-(--cw) shrink-0 ${className}`} style={style} />;
  return <PlayingCard card={card} className={`w-(--cw) shrink-0 ${className}`} style={style} />;
}

/**
 * Overlapping cards in a row, `step` of a card's width apart. `wrap` can put each
 * card in something of its own (to make it clickable, say).
 */
export function CardRow({
  cards,
  step,
  wrap,
}: {
  cards: (PgCard | null)[];
  step: number;
  wrap?: (card: ReactNode, i: number) => ReactNode;
}) {
  // Its exact width (one card, plus the visible slice of each after it), so it
  // centres properly however the cards are wrapped.
  const width = cards.length ? `calc(var(--cw) * ${1 + (cards.length - 1) * step})` : 0;
  return (
    <div className="flex" style={{ width }}>
      {cards.map((c, i) => {
        const style = { marginLeft: i ? `calc(var(--cw) * ${step - 1})` : 0 };
        if (!wrap) return <PgPlayingCard key={i} card={c} style={style} />;
        return (
          <div key={i} className="shrink-0" style={style}>
            {wrap(<PgPlayingCard card={c} />, i)}
          </div>
        );
      })}
    </div>
  );
}
