import type { CSSProperties } from "react";
import { RANKS, SUITS, type Card } from "../../../shared/blackjack";

const RANK_FILE: Record<string, string> = { J: "jack", Q: "queen", K: "king", A: "ace" };
const BACK = "/assets/cards/cover_red.svg";

export function cardSrc(card: Card) {
  return `/assets/cards/${RANK_FILE[card.rank] ?? card.rank}_of_${card.suit}.svg`;
}

/** Start downloading every card image so cards don't pop in mid-deal. */
export function preloadCards() {
  for (const suit of SUITS) for (const rank of RANKS) new Image().src = cardSrc({ rank, suit });
  new Image().src = BACK;
}

/** One card. `null` shows the card back (e.g. the dealer's hole card). */
export default function PlayingCard({
  card,
  className = "",
  style,
}: {
  card: Card | null;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <img
      src={card ? cardSrc(card) : BACK}
      alt={card ? `${card.rank} of ${card.suit}` : "Face-down card"}
      draggable={false}
      className={`animate-deal aspect-[167/243] select-none rounded-[7%] bg-white object-fill shadow-md shadow-black/50 ${className}`}
      style={style}
    />
  );
}
