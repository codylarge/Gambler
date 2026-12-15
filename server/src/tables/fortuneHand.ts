import { RANKS, SUITS, type Suit } from "../../../shared/blackjack.js";
import { pgDeck, type FortuneKind, type PgCard } from "../../../shared/paigow.js";
import { fortuneKind } from "../../../shared/paigowHands.js";

/**
 * Seven random cards whose best Fortune Bonus hand is exactly `kind`, for the admin
 * testing rig (most are far too rare to wait for). Only the hands that need the joker
 * use it.
 */
export function fortuneHand(kind: FortuneKind, random: () => number = Math.random): PgCard[] {
  for (;;) {
    const core = coreCards(kind, random);
    const used = new Set(core.map((c) => JSON.stringify(c)));
    const rest = shuffled(pgDeck().filter((c) => c !== "joker" && !used.has(JSON.stringify(c))), random);
    const hand = shuffled([...core, ...rest.slice(0, 7 - core.length)], random);
    // The cards filling it out can make something better (or a straight can come out a flush): go again.
    if (fortuneKind(hand) === kind) return hand;
  }
}

/** The cards that make the hand, without the ones filling it out to seven. */
function coreCards(kind: FortuneKind, random: () => number): PgCard[] {
  const pick = (n: number) => Math.floor(random() * n);
  const [s1, s2] = shuffled([...SUITS], random);
  const [r1, r2] = shuffled([...RANKS], random);
  // `length` cards in a row from a random start, the ace low or high.
  const run = (length: number, suit: () => Suit, start = pick(15 - length)): PgCard[] =>
    Array.from({ length }, (_, i) => ({ rank: RANKS[(start + i + 12) % 13], suit: suit() }));
  const ofRank = (rank: (typeof RANKS)[number], n: number): PgCard[] =>
    shuffled([...SUITS], random)
      .slice(0, n)
      .map((suit) => ({ rank, suit }));
  const royal = () => run(5, () => s1, 9);

  switch (kind) {
    case "sevenCardStraightFlush":
      return run(7, () => s1);
    case "sevenCardStraightFlushJoker": {
      const cards = run(7, () => s1);
      cards[pick(7)] = "joker";
      return cards;
    }
    case "royalFlushRoyalMatch":
      return [...royal(), { rank: "K", suit: s2 }, { rank: "Q", suit: s2 }];
    case "royalFlush":
      return royal();
    case "fiveAces":
      return [...ofRank("A", 4), "joker"];
    case "straightFlush":
      return run(5, () => s1);
    case "fourOfAKind":
      return ofRank(r1, 4);
    case "fullHouse":
      return [...ofRank(r1, 3), ...ofRank(r2, 2)];
    case "flush":
      return shuffled([...RANKS], random)
        .slice(0, 5)
        .map((rank) => ({ rank, suit: s1 }));
    case "threeOfAKind":
      return ofRank(r1, 3);
    case "straight":
      return run(5, () => SUITS[pick(4)]);
  }
}

function shuffled<T>(list: T[], random: () => number): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
