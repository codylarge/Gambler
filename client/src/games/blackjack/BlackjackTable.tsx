import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  BET_SPOTS,
  BJ_RULES,
  betTotal,
  handValue,
  type BetSpot,
  type BlackjackView,
  type Card,
  type Hand,
  type Seat,
  type SideBet,
  potOfGoldPays,
} from "../../../../shared/blackjack";
import PlayingCard from "../../components/PlayingCard";
import { formatNet, netColor } from "../../format";
import { useCountdown, type TableSnapshot } from "../../realtime";

// ---- Seat layout ----
// Only occupied seats are drawn. They're spread evenly along the curved edge of
// the table, and get bigger the fewer there are. Like a real table, cards are
// dealt and played right to left: seat 0 ("first base") is on the players' right.

/** Half the arc (degrees) used for n players: one player sits dead centre, six use the full curve. */
const ARC_HALF = [0, 0, 30, 50, 62, 70, 75];
/** Upper limit on how big seats get for n players (1 = natural size). */
const MAX_SCALE = [1, 2.4, 2.1, 1.8, 1.6, 1.45, 1.3];

// Natural (scale 1) sizes in px, used to work out how big things can get.
const CARD_W = 64; // player card width
const SEAT_H = 215; // a seat with cards, betting spots and name plate
const SEAT_W = 180; // the row of three betting spots
const DEALER_CARD_W = 70;
const DEALER_H = 125;
/** Seats may grow up to here (percent from the top); the status banner sits above. */
const SEAT_CEILING = 47;

/** The felt's bottom edge (see rounded-b-[50%_38%]) as a percentage of its height, at x percent across. */
const rimY = (x: number) => 62 + 38 * Math.sqrt(Math.max(0, 1 - ((x - 50) / 50) ** 2));

/**
 * Where the bottom-centre of each of n seats goes (percent of the felt).
 * Seats are anchored at their bottom, just inside the rim, so bigger seats grow
 * up into the open middle of the table instead of off the edge.
 */
function seatPositions(n: number) {
  const half = ARC_HALF[n] ?? 75;
  return Array.from({ length: n }, (_, k) => {
    // k = 0 is the rightmost seat; later seats sweep round to the left.
    const deg = n === 1 ? 90 : 90 - half + (2 * half * k) / (n - 1);
    const x = 50 + 40 * Math.cos((deg * Math.PI) / 180);
    // Just inside the felt's curved bottom edge.
    return { x, y: rimY(x) - 8 };
  });
}

export const CHIP_VALUES = [10, 100, 500, 1000, 5000] as const;

export const SPOT_INFO: Record<BetSpot, { label: string; note: string }> = {
  push22: {
    label: "Push 22",
    note: "Pays up to 50 to 1 if the dealer busts with 22",
  },
  main: {
    label: "Main bet",
    note: `${BJ_RULES.minBet} to ${BJ_RULES.maxBet.toLocaleString()}`,
  },
  potOfGold: { label: "Pot of Gold", note: "Pays up to 100 to 1 on Free Bets" },
};

/** The chip image that best represents an amount. */
export function chipFor(amount: number) {
  return [...CHIP_VALUES].reverse().find((v) => amount >= v) ?? 10;
}

export function statusText(view: BlackjackView, myUserId?: number, seconds?: number | null) {
  switch (view.phase) {
    case "waiting":
      return "Place your bets";
    case "betting":
      return seconds != null ? `Bets close in ${seconds}s` : "Place your bets";
    case "dealing":
      return "Dealing…";
    case "insurance":
      return seconds != null ? `Insurance? ${seconds}s` : "Insurance?";
    case "playing": {
      const s = view.turn ? view.seats[view.turn.seat] : null;
      if (!s) return "Dealing…";
      return s.userId === myUserId ? "Your turn" : `${s.username}'s turn`;
    }
    case "dealer":
      return "Dealer's turn";
    case "settled":
      if (view.dealerTotal === 22) return "Dealer 22: hands push";
      if (view.dealerTotal != null && view.dealerTotal > 21) return "Dealer busts!";
      if (view.dealer.length === 2 && view.dealerTotal === 21) return "Dealer has Blackjack";
      return `Dealer has ${view.dealerTotal}`;
  }
}

function totalLabel(hand: Hand) {
  const { total, soft } = handValue(hand.cards);
  if (hand.cards.length === 2 && total === 21 && !hand.fromSplit) return "BJ";
  return soft && total < 21 && !hand.done ? `${total - 10}/${total}` : String(total);
}

/** A short note on a seat's insurance this round, or null when there's nothing to show. */
function insuranceNote(seat: Seat, phase: BlackjackView["phase"]): { text: string; tone: string } | null {
  const ins = seat.insurance;
  if (!ins) return null;
  if (!ins.decided) return { text: "Insurance?", tone: "text-gold-300" };
  if (!ins.bet) return phase === "insurance" ? { text: "No insurance", tone: "text-stone-400" } : null;
  if (ins.net == null) return { text: `Insured ${ins.bet.toLocaleString()}`, tone: "text-gold-300" };
  return ins.net > 0
    ? { text: `Insurance ${formatNet(ins.net)}`, tone: "text-emerald-300" }
    : { text: "Insurance lost", tone: "text-red-300" };
}

const RESULT_STYLE: Record<string, string> = {
  blackjack: "bg-gold-400 text-felt-950",
  win: "bg-emerald-500 text-white",
  push: "bg-stone-500 text-white",
  lose: "bg-red-600 text-white",
  bust: "bg-red-600 text-white",
};

/** Chips sitting on a betting spot, with the amount underneath. */
function SpotChips({ amount, className }: { amount: number; className: string }) {
  if (!amount) return null;
  return (
    <>
      <img
        key={chipFor(amount)}
        src={`/assets/chips/chip_${chipFor(amount)}.webp`}
        alt=""
        className={`animate-pop pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 drop-shadow-[0_3px_3px_rgba(0,0,0,0.6)] ${className}`}
      />
      <span className="pointer-events-none absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-1.5 text-[10px] font-semibold tabular-nums leading-4 text-gold-300">
        {amount.toLocaleString()}
      </span>
    </>
  );
}

/** The side bets' printed pay tables, as artwork on the felt. */
const ODDS_ART = {
  push22: { src: "/assets/bets/push_22_odds.webp", ratio: 300 / 183 },
  potOfGold: { src: "/assets/bets/pot_of_gold_odds.webp", ratio: 300 / 247 },
} as const;

function OddsArt({ bet, className = "", style }: { bet: SideBet; className?: string; style?: CSSProperties }) {
  return (
    <img
      src={ODDS_ART[bet].src}
      alt=""
      draggable={false}
      className={`pointer-events-none select-none opacity-60 ${className}`}
      style={style}
    />
  );
}

/** The Free Bet house rules, printed on the felt like the real table. */
const FREE_BET_RULES = {
  doubles: {
    title: "Free Doubles",
    lines: ["On Any Two-Card", "Hard Total of 9, 10 or 11"],
  },
  splits: {
    title: "Free Splits",
    lines: ["On All Pairs Except", "10-Value Cards"],
  },
} as const;

/** One of the two Free Bet rules, as printed on the felt. */
function FreeBetRule({ rule, className = "" }: { rule: keyof typeof FREE_BET_RULES; className?: string }) {
  const { title, lines } = FREE_BET_RULES[rule];
  return (
    <div
      className={`pointer-events-none flex w-40 select-none flex-col items-center text-center opacity-75 ${className}`}
    >
      <div className="text-[15px] font-bold uppercase leading-tight tracking-wide text-gold-300">
        {title}
      </div>
      <div className="bj-plain mt-0.5 text-[10px] leading-snug text-stone-300">
        {lines[0]}
        <br />
        {lines[1]}
      </div>
    </div>
  );
}

/** Both Free Bet rules side by side, split by a line. */
function FreeBetRules({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return (
    <div className={`pointer-events-none flex items-stretch justify-center ${className}`} style={style}>
      <FreeBetRule rule="doubles" />
      <div className="mx-1 w-px bg-gold-300/45" />
      <FreeBetRule rule="splits" />
    </div>
  );
}

/** Pot of Gold winnings so far this round, shown over the spot as coins come in. */
function PotOfGoldPending({ seat }: { seat: Seat }) {
  const { bet, net } = seat.sides.potOfGold;
  if (!bet || net != null || !seat.coins) return null;
  return (
    <span
      key={seat.coins}
      className="animate-pop pointer-events-none absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-gold-400 px-1 text-[9px] font-bold text-felt-950 shadow"
      title={`${seat.coins} coin${seat.coins > 1 ? "s" : ""}: pays ${potOfGoldPays(seat.coins)} to 1`}
    >
      +{(bet * potOfGoldPays(seat.coins)).toLocaleString()}
    </span>
  );
}

/** Pot of Gold coins collected this round (one per free double or split), above the hands. */
function Coins({ count }: { count: number }) {
  if (!count) return null;
  return (
    <div className="pointer-events-none absolute bottom-full left-1/2 mb-1.5 flex -translate-x-1/2 -space-x-1.5">
      {Array.from({ length: count }, (_, i) => (
        <img
          key={i}
          src="/assets/bets/pot_of_gold_coin.webp"
          alt=""
          className="animate-pop h-7 w-7 drop-shadow-[0_2px_3px_rgba(0,0,0,0.6)]"
        />
      ))}
    </div>
  );
}

/** A settled side bet's outcome, shown over its spot. */
function SideResult({ net }: { net: number | null }) {
  if (net == null) return null;
  return (
    <span
      className={`animate-pop pointer-events-none absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded px-1 text-[9px] font-bold uppercase shadow ${
        net > 0 ? "bg-emerald-500 text-white" : net < 0 ? "bg-red-600 text-white" : "bg-stone-500 text-white"
      }`}
    >
      {net > 0 ? formatNet(net) : net < 0 ? "Lose" : "Returned"}
    </span>
  );
}

/**
 * The three spots in front of a seat: Push 22, the main bet circle and Pot of Gold.
 * Your own spots are clickable while bets are open.
 */
export type SpotHandler = (spot: BetSpot, el: HTMLElement, action: "place" | "undo") => void;

function BetSpots({ seat, onSpot }: { seat: Seat; onSpot?: SpotHandler }) {
  const inRound = seat.hands.length > 0;
  const amounts = inRound
    ? {
        push22: seat.sides.push22.bet,
        main: seat.hands.reduce((sum, h) => sum + h.bet, 0),
        potOfGold: seat.sides.potOfGold.bet,
      }
    : seat.bets;

  return (
    <div className="flex items-center gap-2.5">
      {BET_SPOTS.map((spot) => {
        const amount = amounts[spot];
        const main = spot === "main";
        const Tag = onSpot ? "button" : "div";
        return (
          <Tag
            key={spot}
            {...(onSpot && {
              type: "button" as const,
              onClick: (e: React.MouseEvent<HTMLElement>) => onSpot(spot, e.currentTarget, "place"),
              onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
                e.preventDefault();
                onSpot(spot, e.currentTarget, "undo");
              },
              "aria-label": `${SPOT_INFO[spot].label}: ${SPOT_INFO[spot].note}`,
            })}
            className={`relative shrink-0 rounded-full transition ${main ? "h-15 w-15" : "h-12 w-12"} ${
              onSpot ? "cursor-pointer hover:scale-110 hover:drop-shadow-[0_0_8px_rgba(250,204,21,0.6)]" : ""
            } ${!main && !amount && !onSpot ? "opacity-45" : ""}`}
          >
            {main ? (
              <span className="absolute inset-0 rounded-full border-[3px] border-[#ece6d2]/85 shadow-[0_0_6px_rgba(0,0,0,0.35),inset_0_0_6px_rgba(0,0,0,0.35)]" />
            ) : (
              <img
                src={`/assets/bets/${spot === "push22" ? "push22" : "pot_of_gold"}.webp`}
                alt={SPOT_INFO[spot].label}
                className="pointer-events-none h-full w-full object-contain"
                draggable={false}
              />
            )}
            {/* Side bet chips sit in the corner so the spot's artwork stays readable. */}
            <SpotChips
              amount={amount}
              className={main ? "left-1/2 top-1/2 h-10 w-10" : "left-[82%] top-[72%] h-6 w-6"}
            />
            {!main && <SideResult net={seat.sides[spot].net} />}
            {spot === "potOfGold" && <PotOfGoldPending seat={seat} />}
          </Tag>
        );
      })}
    </div>
  );
}

function CardFan({ cards, className = "" }: { cards: (Card | null)[]; className?: string }) {
  return (
    // items-start: cards keep their own height. (The default "stretch" made each
    // overlapped card taller than its image, showing a growing white strip.)
    <div className={`flex items-start ${className}`}>
      {cards.map((c, i) => (
        <PlayingCard
          key={`${i}-${c ? "up" : "down"}`}
          card={c}
          className="w-(--cw) shrink-0"
          style={{ marginLeft: i ? "calc(var(--cw) * -0.62)" : 0 }}
        />
      ))}
    </div>
  );
}

function HandView({ hand, active }: { hand: Hand; active: boolean }) {
  if (!hand.cards.length) return null; // not dealt yet
  return (
    <div className="flex flex-col items-center gap-1">
      <div className={`relative rounded-lg p-1 transition ${active ? "bg-gold-400/20 ring-2 ring-gold-400" : ""}`}>
        <CardFan cards={hand.cards} />
        {hand.freeBet > 0 && (
          <img
            src="/assets/bets/pot_of_gold_coin.webp"
            alt="Free bet"
            title={`Free bet: ${hand.freeBet.toLocaleString()} of the house's chips on this hand`}
            className="animate-pop absolute -left-2.5 -top-2.5 h-6 w-6 drop-shadow-[0_2px_2px_rgba(0,0,0,0.6)]"
          />
        )}
        <span
          className={`absolute -right-2 -top-2 rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums shadow ${
            handValue(hand.cards).total > 21
              ? "bg-red-600 text-white ring-1 ring-white/60"
              : "bg-black/80 text-stone-100"
          }`}
        >
          {totalLabel(hand)}
        </span>
        {hand.result && (
          <span
            className={`animate-pop absolute inset-x-0 bottom-1 mx-auto w-max rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide shadow-lg ${RESULT_STYLE[hand.result]}`}
          >
            {hand.result === "blackjack" ? "Blackjack" : hand.result}
            {hand.net !== 0 && ` ${formatNet(hand.net)}`}
          </span>
        )}
      </div>
    </div>
  );
}

function SeatView({
  seat,
  isMe,
  activeHand,
  timerFraction,
  onSpot,
  phase,
}: {
  seat: Seat;
  phase: BlackjackView["phase"];
  isMe: boolean;
  activeHand: number | null; // hand index whose turn it is, if any
  timerFraction: number | null;
  onSpot?: SpotHandler;
}) {
  const sub = seat.leaving
    ? "Left"
    : !seat.connected
      ? "Reconnecting…"
      : seat.hands.length
        ? null
        : seat.ready
          ? "Ready"
          : betTotal(seat.bets)
            ? "Betting"
            : null;
  const ins = insuranceNote(seat, phase);

  return (
    <div className="flex flex-col items-center gap-1.5">
      {/* Hands play right to left: the original hand stays on the right and each split adds one to its left. */}
      {seat.hands.length > 0 && (
        <div className="relative flex flex-row-reverse items-end gap-2">
          <Coins count={seat.coins} />
          {seat.hands.map((h, i) => (
            <HandView key={i} hand={h} active={activeHand === i} />
          ))}
        </div>
      )}

      <div className="mb-1">
        <BetSpots seat={seat} onSpot={onSpot} />
      </div>

      <div
        className={`relative min-w-24 overflow-hidden rounded-full border px-3 py-1 text-center text-xs shadow-lg transition ${
          activeHand != null
            ? "border-gold-400 bg-gold-400/25 shadow-gold-400/30"
            : isMe
              ? "border-gold-500/60 bg-black/50"
              : "border-white/15 bg-black/50"
        } ${seat.leaving || !seat.connected ? "opacity-50" : ""}`}
      >
        <div className="truncate font-semibold">
          {seat.username}
          {isMe && <span className="font-normal text-gold-300"> (you)</span>}
        </div>
        {sub && <div className="text-[10px] text-stone-400">{sub}</div>}
        {ins && <div className={`text-[10px] font-semibold ${ins.tone}`}>{ins.text}</div>}
        {seat.roundNet != null && seat.hands.length > 1 && (
          <div className={`text-[10px] font-semibold ${seat.roundNet >= 0 ? "text-emerald-300" : "text-red-300"}`}>
            {formatNet(seat.roundNet)}
          </div>
        )}
        {activeHand != null && timerFraction != null && (
          <div
            className="absolute bottom-0 left-0 h-0.5 bg-gold-400 transition-[width] duration-200 ease-linear"
            style={{ width: `${timerFraction * 100}%` }}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The felt: dealer on top, six seats around the curve. Used full-screen when
 * playing, and in compact mode as the live preview on the room page.
 */
export default function BlackjackTable({
  snap,
  myUserId,
  compact = false,
  onSpot,
}: {
  snap: TableSnapshot;
  myUserId?: number;
  compact?: boolean;
  /** Clicked one of your own betting spots (only offered while bets are open). */
  onSpot?: SpotHandler;
}) {
  const { view } = snap;
  const betsOpen = view.phase === "waiting" || view.phase === "betting";
  const countdown = useCountdown(snap);

  // Track the felt's size so seats can be scaled to fill it.
  const feltRef = useRef<HTMLDivElement>(null);
  const [felt, setFelt] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = feltRef.current;
    if (!el) return;
    const measure = () => setFelt({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const occupied = view.seats.flatMap((seat, index) => (seat ? [{ seat, index }] : []));
  const positions = seatPositions(occupied.length);

  // Seats: as big as possible without reaching the banner or overlapping a neighbour.
  let seatScale = MAX_SCALE[occupied.length] ?? 1;
  if (felt.h) {
    for (const p of positions) seatScale = Math.min(seatScale, (((p.y - SEAT_CEILING) / 100) * felt.h) / SEAT_H);
    for (let k = 1; k < positions.length; k++)
      seatScale = Math.min(seatScale, ((Math.abs(positions[k].x - positions[k - 1].x) / 100) * felt.w) / SEAT_W);
  }
  seatScale = Math.max(0.45, seatScale);

  // Phones and tablets (and any table taller than it is wide) get the stacked layout.
  // (The small room-page preview keeps the oval down to phone width.)
  const narrow =
    felt.w > 0 &&
    (compact ? felt.w < 700 || felt.h < 380 : felt.w < NARROW_W || felt.h < 380 || felt.h > felt.w * 0.85);
  const feltStyle = { "--cw": `${CARD_W}px` } as CSSProperties;
  const status = statusText(view, myUserId, countdown?.seconds);

  if (narrow) {
    return (
      <div
        ref={feltRef}
        className="relative h-full w-full overflow-hidden rounded-t-[1.75rem] rounded-b-[50%_14%] border-[6px] border-[#150d08] felt-charcoal bj-table shadow-[inset_0_0_60px_rgba(0,0,0,0.55),0_12px_30px_rgba(0,0,0,0.5)]"
        style={feltStyle}
      >
        <NarrowLayout
          view={view}
          felt={felt}
          myUserId={myUserId}
          status={status}
          timerFraction={countdown?.fraction ?? null}
          onSpot={betsOpen ? onSpot : undefined}
        />
      </div>
    );
  }

  // Dealer: fills the top quarter of the table.
  const dealerScale = felt.h ? Math.max(0.5, Math.min(1.9, (0.23 * felt.h) / DEALER_H)) : 1;
  // The Free Bet rules under the status, sized to the table.
  const rulesScale = felt.h ? Math.max(0.5, Math.min(1.35, felt.h / 620)) : 1;
  // Printed odds either side of the dealer, sized to the table.
  const oddsW = Math.max(70, Math.min(260, felt.w * 0.17, felt.h * 0.22 * ODDS_ART.push22.ratio));

  return (
    <div
      ref={feltRef}
      className="relative h-full w-full overflow-hidden rounded-t-[2.5rem] rounded-b-[50%_38%] border-[10px] border-[#150d08] felt-charcoal bj-table shadow-[inset_0_0_90px_rgba(0,0,0,0.55),0_20px_50px_rgba(0,0,0,0.5)]"
      style={feltStyle}
    >
      <div className="absolute left-1/2 top-[4%] -translate-x-1/2" style={{ zoom: dealerScale }}>
        <DealerArea view={view} />
      </div>

      {/* The side bets' printed odds, either side of the dealer. */}
      <>
        <OddsArt bet="push22" className="absolute top-[9%] -translate-x-1/2" style={{ left: "21%", width: oddsW }} />
        <OddsArt
          bet="potOfGold"
          className="absolute top-[9%] -translate-x-1/2"
          style={{ left: "79%", width: oddsW * 0.93 }}
        />
      </>

      {/* Felt print + status */}
      <div className="pointer-events-none absolute inset-x-0 top-[28%] text-center">
        {!compact && (
          <p className="font-display text-[clamp(0.6rem,1.1vw,0.85rem)] uppercase tracking-[0.3em] text-gold-300/30">
            Blackjack pays 3 to 2 · Dealer stands on all 17s
          </p>
        )}
        <p
          key={view.phase}
          className={`animate-pop mx-auto mt-2 w-max rounded-full bg-black/35 px-4 py-1 font-semibold text-gold-300 ${compact ? "text-xs" : "text-sm md:text-base"}`}
        >
          {status}
        </p>
        <FreeBetRules className="mt-5" style={{ zoom: rulesScale }} />
      </div>

      {/* Seats */}
      {occupied.length === 0 && (
        <p className="absolute inset-x-0 top-[72%] text-center text-sm text-stone-300/50">No one's seated yet</p>
      )}
      {occupied.map(({ seat, index }, k) => (
        <div
          key={seat.userId}
          className="absolute -translate-x-1/2 -translate-y-full transition-[left,top] duration-500 ease-out"
          style={{ left: `${positions[k].x}%`, top: `${positions[k].y}%` }}
        >
          <div style={{ zoom: seatScale }}>
            <SeatView
              seat={seat}
              phase={view.phase}
              isMe={seat.userId === myUserId}
              activeHand={view.phase === "playing" && view.turn?.seat === index ? view.turn.hand : null}
              timerFraction={countdown?.fraction ?? null}
              onSpot={betsOpen && seat.userId === myUserId && !seat.leaving ? onSpot : undefined}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function DealerArea({ view }: { view: BlackjackView }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="relative" style={{ "--cw": `${DEALER_CARD_W}px` } as CSSProperties}>
        {view.dealer.length > 0 ? (
          <CardFan cards={view.dealer} />
        ) : (
          <div className="aspect-[167/243] w-(--cw) rounded-[7%] border-2 border-dashed border-white/15" />
        )}
        {view.dealerTotal != null && (
          <span
            className={`absolute -right-3 -top-2 rounded-full px-2 py-0.5 text-xs font-bold tabular-nums shadow ${
              view.dealerTotal > 21 ? "bg-red-600 text-white ring-1 ring-white/60" : "bg-black/80 text-stone-100"
            }`}
          >
            {view.dealerTotal}
          </span>
        )}
      </div>
      <span className="text-[11px] uppercase tracking-[0.25em] text-gold-300/70">Dealer</span>
    </div>
  );
}

// ---- Narrow (phone) layout ----
// Dealer on top, everyone else as small name + total tags along a gentle curve,
// and your own seat big at the bottom with your cards and betting spots.

/** Below this felt width (px), use the phone/tablet layout. Covers tablets held either way up. */
const NARROW_W = 1000;

const RESULT_TONE: Record<string, string> = {
  blackjack: "text-gold-300",
  win: "text-emerald-300",
  push: "text-stone-300",
  lose: "text-red-300",
  bust: "text-red-300",
};

/** Another player, compacted to their name, hand total(s) and outcome. */
function SeatTag({
  seat,
  phase,
  active,
  timerFraction,
}: {
  seat: Seat;
  phase: BlackjackView["phase"];
  active: boolean;
  timerFraction: number | null;
}) {
  const bet = betTotal(seat.bets);
  const ins = insuranceNote(seat, phase);
  return (
    <div
      className={`relative w-full overflow-hidden rounded-xl border px-1 pb-1 pt-0.5 text-center shadow-lg transition ${
        active ? "border-gold-400 bg-gold-400/25 shadow-gold-400/30" : "border-white/15 bg-black/45"
      } ${seat.leaving || !seat.connected ? "opacity-50" : ""}`}
    >
      <div className="truncate text-[10px] font-semibold text-stone-200">{seat.username}</div>
      <div className="flex min-h-6 flex-row-reverse items-center justify-center gap-1 text-base font-bold leading-6 tabular-nums">
        {seat.hands.length > 0 ? (
          seat.hands.map((h, i) => {
            if (!h.cards.length) return null; // not dealt yet
            const bust = handValue(h.cards).total > 21;
            return (
              <span key={i} className={h.result ? RESULT_TONE[h.result] : bust ? "text-red-300" : "text-stone-50"}>
                {bust ? "Bust" : totalLabel(h)}
                {i > 0 && <span className="ml-1 text-stone-500">·</span>}
              </span>
            );
          })
        ) : bet ? (
          <span className="flex items-center gap-0.5 text-xs text-gold-300">
            <img src={`/assets/chips/chip_${chipFor(bet)}.webp`} alt="" className="h-4 w-4" />
            {bet.toLocaleString()}
          </span>
        ) : (
          <span className="text-[10px] font-normal text-stone-500">{seat.leaving ? "Left" : "Waiting"}</span>
        )}
      </div>
      {ins && <div className={`text-[9px] font-semibold leading-3 ${ins.tone}`}>{ins.text}</div>}
      {seat.roundNet != null && (
        <div className={`animate-pop text-[10px] font-semibold tabular-nums ${netColor(seat.roundNet)}`}>
          {seat.roundNet === 0 ? "Push" : formatNet(seat.roundNet)}
        </div>
      )}
      {active && timerFraction != null && (
        <div
          className="absolute bottom-0 left-0 h-0.5 bg-gold-400 transition-[width] duration-200 ease-linear"
          style={{ width: `${timerFraction * 100}%` }}
        />
      )}
    </div>
  );
}

function NarrowLayout({
  view,
  felt,
  myUserId,
  status,
  timerFraction,
  onSpot,
}: {
  view: BlackjackView;
  felt: { w: number; h: number };
  myUserId?: number;
  status: string;
  timerFraction: number | null;
  onSpot?: SpotHandler;
}) {
  const occupied = view.seats.flatMap((seat, index) => (seat ? [{ seat, index }] : []));
  const mine = occupied.find((o) => o.seat.userId === myUserId);
  const others = occupied.filter((o) => o !== mine);
  const activeHand = (index: number) => (view.phase === "playing" && view.turn?.seat === index ? view.turn.hand : null);


  // Phone on its side: table on the left, your seat on the right.
  const landscape = felt.w > felt.h * 1.5;

  // Your seat: as big as its share of the table allows.
  const handsW = mine ? mine.seat.hands.reduce((w, h) => w + CARD_W * (1 + 0.38 * (h.cards.length - 1)) + 16, 0) : 0;
  const myW = Math.max(SEAT_W, handsW);
  const myScale = Math.max(
    0.4,
    landscape
      ? Math.min(1.5, (felt.w * 0.44) / myW, (felt.h * 0.9) / SEAT_H)
      : Math.min(1.7, (felt.w * 0.92) / myW, (felt.h * 0.46) / SEAT_H),
  );
  const dealerScale = Math.max(
    0.45,
    landscape ? Math.min(1.2, (felt.h * 0.36) / DEALER_H) : Math.min(1.35, felt.w / 280, (felt.h * 0.2) / DEALER_H),
  );

  const mySeat = mine && (
    <div style={{ zoom: myScale }}>
      <SeatView
        seat={mine.seat}
        phase={view.phase}
        isMe
        activeHand={activeHand(mine.index)}
        timerFraction={timerFraction}
        onSpot={!mine.seat.leaving ? onSpot : undefined}
      />
    </div>
  );

  if (landscape) {
    return (
      <div className="flex h-full items-stretch gap-2 px-3 py-2">
        <div className={`flex min-w-0 flex-col items-center ${mine ? "w-[55%]" : "flex-1"}`}>
          {/* The Free Bet rules flank the dealer: the only spot that's always free on a short screen. */}
          <div className="flex w-full items-center justify-between">
            <FreeBetRule rule="doubles" className="w-auto min-w-0 flex-1 [zoom:0.75]" />
            <div style={{ zoom: dealerScale }}>
              <DealerArea view={view} />
            </div>
            <FreeBetRule rule="splits" className="w-auto min-w-0 flex-1 [zoom:0.75]" />
          </div>
          <p
            key={view.phase}
            className="animate-pop mt-1 w-max max-w-full truncate rounded-full bg-black/35 px-3 py-0.5 text-xs font-semibold text-gold-300"
          >
            {status}
          </p>
          <div className="mt-2 grid w-full grid-cols-3 gap-1.5" dir="rtl">
            {others.map(({ seat, index }) => (
              <div key={seat.userId} dir="ltr">
                <SeatTag seat={seat} phase={view.phase} active={activeHand(index) != null} timerFraction={timerFraction} />
              </div>
            ))}
          </div>
          {occupied.length === 0 && <p className="mt-3 text-sm text-stone-300/50">No one's seated yet</p>}
          <div className="flex min-h-0 w-full flex-1 items-center justify-center gap-[4%] overflow-hidden py-2">
            <OddsArt bet="push22" className="max-h-full min-h-0 w-[46%] max-w-52 object-contain" />
            <OddsArt bet="potOfGold" className="max-h-full min-h-0 w-[43%] max-w-48 object-contain" />
          </div>
        </div>
        {mine && <div className="flex min-w-0 flex-1 items-end justify-center pb-1">{mySeat}</div>}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col items-center px-2 pb-[3%] pt-3">
      <div style={{ zoom: dealerScale }}>
        <DealerArea view={view} />
      </div>
      <p
        key={view.phase}
        className="animate-pop mt-2 w-max max-w-full truncate rounded-full bg-black/35 px-3 py-0.5 text-sm font-semibold text-gold-300"
      >
        {status}
      </p>

      {/* Other players, right to left in seat order, curving like the table edge. */}
      {others.length > 0 && (
        <div className="mt-3 flex w-full flex-row-reverse items-start justify-center gap-1.5">
          {others.map(({ seat, index }, k) => {
            const d = others.length > 1 ? (k - (others.length - 1) / 2) / ((others.length - 1) / 2) : 0;
            return (
              <div
                key={seat.userId}
                className="min-w-0 max-w-24 flex-1 basis-0"
                style={{ transform: `translateY(${(1 - d * d) * 12}px)` }}
              >
                <SeatTag seat={seat} phase={view.phase} active={activeHand(index) != null} timerFraction={timerFraction} />
              </div>
            );
          })}
        </div>
      )}

      {/*
        Whatever space is left between the table and your seat holds the printed odds
        and rules, always centred in it. The space is a size container, so the odds can
        shrink to fit (100cqh = its height, less room for the rules) once cards are out.
      */}
      <div className="flex min-h-2 w-full flex-1 flex-col items-center justify-center overflow-hidden py-2 [container-type:size]">
        <div className="flex w-full items-end justify-center gap-[4%]">
          <OddsArt
            bet="push22"
            className="max-h-[calc(100cqh-6rem)] min-h-0 w-[46%] max-w-52 object-contain object-bottom"
          />
          <OddsArt
            bet="potOfGold"
            className="max-h-[calc(100cqh-6rem)] min-h-0 w-[43%] max-w-48 object-contain object-bottom"
          />
        </div>
        <FreeBetRules className="mt-2 shrink-0" style={{ zoom: Math.min(1.2, felt.w / 440) }} />
      </div>

      {mine
        ? mySeat
        : occupied.length === 0 && <p className="mb-[15%] text-sm text-stone-300/50">No one's seated yet</p>}
    </div>
  );
}
