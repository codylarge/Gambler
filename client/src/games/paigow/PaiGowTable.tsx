import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { envyTotal, PG_RULES, PG_SPOT_NAMES, PG_TIMING, stackLandsAt, type PaiGowSeat, type PaiGowView, type PgBetSpot, type PgCard, type PgResult, pgWonBets } from "../../../../shared/paigow";
import { aceHighPaiGow } from "../../../../shared/paigowHands";
import { chipFor } from "../blackjack/BlackjackTable";
import JackpotBanner from "../../components/JackpotBanner";
import OddsCarousel, { CAROUSEL_ARROWS_W } from "../../components/OddsCarousel";
import type { PaiGowSnapshot } from "../../realtime";
import { themeVars } from "../../tableTheme";
import { BOX_SIZE, useHandSettingContext, type Box } from "./handSetting";
import { CardRow } from "./PgCards";
import { TurnButtons } from "./MyCards";
import { usePhone } from "../../useMediaQuery";

// ---- Pai Gow: the table ----
// "Dealer" at the top with the dealer's cards, and six seats round the curve, each
// with its player's name plate once taken. Each seat has, from the middle of the
// table out to the player: the main bet with the side bets a little below it either
// side (Ace High on the left, Fortune Bonus on the right), then the boxes the player
// sets their hands in: L (the two-card low hand) and H (the five-card high hand).
//
// Each round a number (1-7) flashes in the middle, and the seven stacks of seven go
// out from that position round: every seat gets one, taken or not. Once they're all
// out, the empty seats fade away and the rest slide together, with your own seat in
// the middle and everyone else either side of you in their real order round the
// table. Your cards then come up big along the bottom of the screen to set (see
// handSetting.tsx), into the H and L boxes at your seat, and a couple of seconds
// later the dealer lays out their own high and low hands, face up.

/** Each bet spot's artwork. Ace High borrows Fortune Bonus's until it has its own. */
const SPOT_ART = {
  fortuneBonus: "/assets/bets/fortune_bonus.webp",
  aceHigh: "/assets/bets/ace_high.webp",
  main: "/assets/bets/basic_white.webp",
};

/** What the felt says. */
const PRINT = "All hands push on dealer's ace high pai gow";

// Natural (scale 1) sizes in px.
const CARD_W = 56;
/** Each further card in a hand is shifted this share of a card's width. */
const CARD_STEP = 0.32;
/** A seat's seven dealt cards, before they're set, are fanned tight. */
const DEALT_STEP = 0.27;
/** The dealer's cards are face up for everyone to read, so they're spread wider. */
const DEALER_CARD_W = 60;
const DEALER_STEP = 0.55;
const SEAT_W = 200; // the room each seat is given
const SEAT_H = 355; // bets, both boxes and the name plate, with a little to spare
/** Your seat while it's grown, exactly: its bets tucked away into a line. */
const GROWN_H = 267;
/** The same on a phone: the bets either side of the low hand, the buttons above (not counted: they don't scale). */
const PHONE_GROWN_H = 236;
/** The phone's buttons: their height, and the gap under them. */
const PHONE_BUTTONS_H = 48;
/** Each column beside a phone's low hand (the main bet's width, so the hand stays centred). */
const PHONE_BETS_W = 66;
/** The side bets there are a little smaller, so the two of them fit by the low hand without crowding it. */
const PHONE_SIDE_SPOT = 44;
/** The name plate's part of those heights. */
const TAG_H = 28;
/**
 * Name plates keep one size whatever their seat's: 12px text for everyone else, yours
 * a little bigger (16px), to pick out easily. The same as at blackjack.
 */
const TAG_SCALE = 12 / 14;
const MY_TAG_SCALE = 16 / 14;
/** How far down the felt your seat goes while it's grown (percent): right down by the edge, leaving room for a second line on the name plate. */
const GROWN_Y = 96.5;
/** A wide table shorter than this (px) is laid out for a phone held sideways. */
const SHORT_FELT_H = 320;
const MAIN_SPOT = 84;
const SIDE_SPOT = 64;
/** The side bets' middles are this far below the main bet's, with this much space between them. */
const SIDE_DROP = 22;
const SIDE_SPACE = 16;
const SIDE_X = Math.sqrt(((MAIN_SPOT + SIDE_SPOT) / 2 + SIDE_SPACE) ** 2 - SIDE_DROP ** 2);
/** How far a seat reaches either side of its middle (to the side bets' far edges). */
const SEAT_REACH = SIDE_X + SIDE_SPOT / 2;

/** Width of a box that holds n overlapping cards. */
const boxW = (cards: number) => CARD_W * (1 + CARD_STEP * (cards - 1)) + 18;

// The seats sit on an oval just inside the felt's curved bottom edge (that edge is
// half an oval: see rounded-b-[50%_38%], centred 62% down), as percentages of the felt.
const SEAT_CX = 50;
const SEAT_CY = 62;
const SEAT_RX = 44;
const SEAT_RY = 32;
/** How far round the oval the end seats go, from its rightmost point (degrees). */
const SEAT_ARC_START = 22;

type SeatSpot = { x: number; y: number; rot: number };

/**
 * Spots along the seats' curve on a w × h px felt, given as how far along it they are
 * (0 = the right-hand end, 1 = the left; measured by distance, not angle, so equal
 * steps look equal). Each spot is a seat's bottom-centre (percent of the felt) and
 * its tilt (degrees): turned to face the middle, square to the edge behind it.
 */
function curveSpots(along: number[], w: number, h: number): SeatSpot[] {
  const at = (t: number) => ({
    x: SEAT_CX + SEAT_RX * Math.cos(t),
    y: SEAT_CY + SEAT_RY * Math.sin(t),
  });
  const px = (p: { x: number; y: number }) => ({ x: (p.x / 100) * w, y: (p.y / 100) * h });
  // Walk the curve in small steps, measuring its length in px as we go.
  const start = (SEAT_ARC_START * Math.PI) / 180;
  const end = Math.PI - start;
  const STEPS = 400;
  const ts: number[] = [];
  const lens: number[] = [0];
  for (let i = 0; i <= STEPS; i++) {
    const t = start + ((end - start) * i) / STEPS;
    ts.push(t);
    if (i > 0) {
      const a = px(at(ts[i - 1]));
      const b = px(at(t));
      lens.push(lens[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
    }
  }
  const total = lens[STEPS];
  return along.map((u) => {
    const goal = Math.max(0, Math.min(1, u)) * total;
    const i = Math.max(0, lens.findIndex((l) => l >= goal));
    const t = ts[i];
    // The way out from the middle, square to the curve (in px, so it suits the felt's shape).
    const out = Math.atan2(SEAT_RX * w * Math.sin(t), SEAT_RY * h * Math.cos(t));
    return { ...at(t), rot: (out * 180) / Math.PI - 90 };
  });
}

/** Roughly how long the seats' curve is, in px. */
function curveLength(w: number, h: number) {
  const pts = curveSpots([0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1], w, h);
  return pts.slice(1).reduce((sum, p, i) => sum + Math.hypot(((p.x - pts[i].x) / 100) * w, ((p.y - pts[i].y) / 100) * h), 0);
}

/** Where the six seats normally are: evenly round the curve, seat 0 on the right. */
const FULL_ALONG = Array.from({ length: PG_RULES.seats }, (_, k) => k / (PG_RULES.seats - 1));

/** How far apart neighbouring seats normally are, along the curve. */
const SEAT_STEP = 1 / (PG_RULES.seats - 1);

/**
 * Where each seat goes once the empty ones have gone: the taken seats, in their real
 * order round the table, spaced as normal, with yours dead centre (a spectator sees
 * the group centred). `gap` is how far your nearest neighbours are from you (yours
 * grows, so they may need to move out). If one side runs out of room its seats are
 * squeezed closer together, and shrunk by `shrink` if they'd touch (`minStep` is the
 * closest they can be at full size).
 * Empty seats keep their usual spot (they've faded out).
 */
function collapsedSeats(seats: (PaiGowSeat | null)[], myUserId: number | undefined, gap: number, minStep: number) {
  const taken = seats.flatMap((s, k) => (s ? [k] : []));
  const n = taken.length;
  const mine = taken.findIndex((k) => seats[k]!.userId === myUserId);
  const along = [...FULL_ALONG];
  const shrink = seats.map(() => 1);
  if (mine < 0) {
    taken.forEach((k, i) => (along[k] = 0.5 + (i - (n - 1) / 2) * SEAT_STEP));
    return { along, shrink };
  }
  const stepFor = (count: number) => (count > 1 ? Math.min(SEAT_STEP, (0.5 - gap) / (count - 1)) : SEAT_STEP);
  const before = stepFor(mine);
  const after = stepFor(n - 1 - mine);
  taken.forEach((k, i) => {
    if (i === mine) {
      along[k] = 0.5;
      return;
    }
    const step = i < mine ? before : after;
    const off = gap + (Math.abs(i - mine) - 1) * step;
    along[k] = 0.5 + (i < mine ? -off : off);
    shrink[k] = Math.max(0.5, Math.min(1, step / minStep));
  });
  return { along, shrink };
}

// ---- The deal, as it happens ----

/** Milliseconds into the current step (and the time it has left), ticking locally. Any table's snapshot will do. */
export function useTableClock(
  snap: { view: { timer: { remainingMs: number; totalMs: number } | null }; receivedAt: number } | null,
) {
  const [now, setNow] = useState(() => performance.now());
  const timer = snap?.view.timer;
  useEffect(() => {
    if (!timer) return;
    const id = setInterval(() => setNow(performance.now()), 50);
    return () => clearInterval(id);
  }, [timer]);
  if (!snap || !timer) return { remainingMs: null, elapsedMs: 0 };
  const passed = now - snap.receivedAt;
  return {
    remainingMs: Math.max(0, timer.remainingMs - passed),
    elapsedMs: timer.totalMs - timer.remainingMs + passed,
  };
}

/** How long the seats take to close up (a fade, then a slide), with a little to spare. */
const SLIDE_MS = 1_400;

/**
 * True for a moment after the table closes up once the cards are out, so the seats
 * slide only then. Not when it opens back out for the next round, not when the
 * table first appears (joining mid-round shows it already closed up), and not for
 * any other change of size.
 */
function useSlideWhenChanged(collapsed: boolean | null) {
  // Worked out while rendering (not in an effect), so the slide is switched on in
  // the very render that moves the seats; otherwise they'd jump before it started.
  const [last, setLast] = useState(collapsed);
  const [sliding, setSliding] = useState(false);
  if (last !== collapsed) {
    setLast(collapsed);
    // Only closing up slides; opening back out for the next round is instant.
    setSliding(last !== null && collapsed === true);
  }
  useEffect(() => {
    if (!sliding) return;
    const id = setTimeout(() => setSliding(false), SLIDE_MS);
    return () => clearTimeout(id);
  }, [sliding]);
  return sliding;
}

/** Has this hand's stack landed yet? (While dealing they go out one by one; after, they're all down.) */
function stackLanded(view: PaiGowView, hand: number, elapsedMs: number) {
  if (view.phase !== "dealing") return true;
  return view.start != null && elapsedMs >= stackLandsAt(view.start, hand);
}

/** The round's starting number, flashed big in the middle of the table as the deal begins. */
function StartFlash({ n, className = "" }: { n: number; className?: string }) {
  return (
    <div className={`pointer-events-none absolute inset-0 z-20 grid place-items-center ${className}`}>
      <div className="pg-flash grid aspect-square w-[min(9rem,22%)] place-items-center rounded-full border-4 border-primary bg-black/70 shadow-[0_0_40px_rgba(224,57,62,0.6)]">
        <span className="text-[clamp(2.5rem,7vw,5.5rem)] leading-none text-tertiary">{n}</span>
      </div>
    </div>
  );
}

// ---- The felt's pieces ----

/** What's in a seat's boxes: a dealt stack across both, or a hand split high and low. */
type SeatCards =
  | { kind: "none" }
  | { kind: "stack"; cards: (PgCard | null)[] }
  | { kind: "set"; high: (PgCard | null)[]; low: (PgCard | null)[] }
  /** Your own hand while you're setting it (its cards come from the hand-setting state). */
  | { kind: "setting" }
  /** The player gave their hand up: their cards lie face down, as they were dealt. */
  | { kind: "surrendered" };

/**
 * A box a hand is set in: a white outline with its letter (H or L) in red, and the
 * cards put in it. At your own seat, while you're setting your hand, it takes cards
 * (click it, or drop them on it) and gives them back (click one).
 */
function HandBox({ box, label, cards }: { box: Box; label: string; cards?: (PgCard | null)[] | "setting" }) {
  const setting = useHandSettingContext();
  const live = cards === "setting" && !!setting?.active;
  // Which of your seven cards are in here, in order (for taking one back).
  const mine = live ? setting.inBox(box) : [];
  const shown = cards === "setting" ? mine.map((i) => setting!.cards[i]) : (cards ?? []);
  const inviting = live && setting.selected.length > 0;

  return (
    <div
      aria-label={label}
      role={live ? "button" : undefined}
      onClick={live ? () => setting.place(box) : undefined}
      data-drop={live ? `cards:${box}` : undefined}
      className={`relative data-drop-over:border-primary data-drop-over:bg-primary/10 data-drop-over:shadow-[0_0_18px_rgba(224,57,62,0.55)] grid place-items-center rounded-lg border-[3px] transition ${
        inviting
          ? "cursor-pointer border-primary bg-primary/10 shadow-[0_0_18px_rgba(224,57,62,0.55)]"
          : "border-tertiary/85"
      }`}
      style={{ width: boxW(BOX_SIZE[box]), height: CARD_W * 1.4 + 14 }}
    >
      <span className="text-5xl leading-none text-primary">{box}</span>
      {shown.length > 0 && (
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
          style={{ "--cw": `${CARD_W}px` } as CSSProperties}
        >
          <CardRow
            cards={shown}
            step={CARD_STEP}
            wrap={
              live
                ? (card, j) => (
                    <div
                      data-pg-card={mine[j]}
                      onPointerDown={(e) => setting.dragStart(mine[j], e)}
                      // With cards picked, it's a click on the box: they go in with this one.
                      onClick={(e) => {
                        if (setting.selected.length) return;
                        e.stopPropagation();
                        setting.unplace(mine[j]);
                      }}
                      title={setting.selected.length ? undefined : "Take this card back"}
                      className="cursor-pointer touch-none transition hover:-translate-y-1"
                    >
                      {card}
                    </div>
                  )
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
}

/** A click (or right-click, to take a bet back) on one of your betting spots. */
export type PgSpotHandler = (spot: PgBetSpot, el: HTMLElement, action: "place" | "undo") => void;

/** A betting spot and what's on it. Yours are clickable between rounds, as at blackjack. */
function BetSpot({
  spot,
  amount = 0,
  onSpot,
  size = spot === "main" ? MAIN_SPOT : SIDE_SPOT,
}: {
  spot: PgBetSpot;
  amount?: number;
  onSpot?: PgSpotHandler;
  /** Its width (px): the usual size unless given. */
  size?: number;
}) {
  const Tag = onSpot ? "button" : "div";
  return (
    <Tag
      {...(onSpot && {
        type: "button" as const,
        onClick: (e: MouseEvent<HTMLElement>) => onSpot(spot, e.currentTarget, "place"),
        onContextMenu: (e: MouseEvent<HTMLElement>) => {
          e.preventDefault();
          onSpot(spot, e.currentTarget, "undo");
        },
        "aria-label": PG_SPOT_NAMES[spot],
        "data-drop": `chip:${spot}`,
      })}
      className={`relative block shrink-0 rounded-full transition data-drop-over:scale-110 data-drop-over:drop-shadow-[0_0_8px_var(--table-primary)] ${
        onSpot ? "cursor-pointer hover:scale-110 hover:drop-shadow-[0_0_8px_var(--table-primary)]" : ""
      }`}
      style={{ width: size, height: size }}
    >
      <img
        src={SPOT_ART[spot]}
        alt={PG_SPOT_NAMES[spot]}
        draggable={false}
        className="pointer-events-none h-full w-full rounded-full drop-shadow-[0_2px_4px_rgba(0,0,0,0.5)]"
      />
      {/* Side bet chips sit in the corner so the spot's artwork stays readable. */}
      <SpotChips
        amount={amount}
        className={spot === "main" ? "left-1/2 top-1/2 h-[62%] w-[62%]" : "left-[82%] top-[72%] h-1/2 w-1/2"}
      />
    </Tag>
  );
}

/** Which way you can move seat between rounds: to the nearest open seat that side. */
export type SeatMoves = { left?: () => void; right?: () => void };

/** A bold arrow beside your name for moving seat (or the space it'd take, to keep your name centred). */
function MoveArrow({ dir, onClick }: { dir: "left" | "right"; onClick?: () => void }) {
  if (!onClick) return <span aria-hidden className="w-9 shrink-0" />;
  const label = (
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
      {dir === "left" ? <path d="M13 8H3M7.5 3.5 3 8l4.5 4.5" /> : <path d="M3 8h10M8.5 3.5 13 8l-4.5 4.5" />}
    </svg>
  );
  return (
    <button
      onClick={onClick}
      className="bj-plain flex h-7 w-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/50 text-stone-100 shadow-lg transition hover:border-white/60 hover:text-white"
      title={`Move a seat to the ${dir}`}
      aria-label={`Move a seat to the ${dir}`}
    >
      {label}
    </button>
  );
}

/** Who's sitting there; yours is picked out in the table's colour. An open seat keeps the space. */
function NamePlate({
  seat,
  isMe,
  done,
  surrendered,
  result = null,
  moves,
}: {
  seat: PaiGowSeat | null;
  isMe: boolean;
  /** Shows a tick: readied up (between rounds), or hand set (during one). */
  done: boolean;
  surrendered: boolean;
  /** Once the round's over: what they won or lost. */
  result?: PgResult | null;
  /** Your seat between rounds: arrows to move along. */
  moves?: SeatMoves;
}) {
  if (!seat) return <div aria-hidden className="h-7" />;
  if (moves && (moves.left || moves.right)) {
    return (
      <div className="flex items-center gap-1.5">
        <MoveArrow dir="left" onClick={moves.left} />
        <NamePlate seat={seat} isMe={isMe} done={done} surrendered={surrendered} result={result} />
        <MoveArrow dir="right" onClick={moves.right} />
      </div>
    );
  }
  return (
    // Two lines when the name and what's after it don't fit on one. The space it takes
    // stays one line tall (a second hangs below), so the seat doesn't move.
    <div className="h-7">
    <div
      className={`bj-plain flex min-h-7 max-w-50 flex-wrap items-center justify-center gap-x-1.5 rounded-[14px] border px-3 text-sm shadow-lg ${
        isMe ? "border-primary bg-primary/20 font-semibold text-stone-100" : "border-white/15 bg-black/50 text-stone-200"
      } ${seat.connected ? "" : "opacity-50"}`}
      title={seat.leaving ? "Left the table: their hand's played for them" : seat.connected ? undefined : "Reconnecting…"}
    >
      <span className="flex min-w-0 max-w-full gap-1.5">
        {/* Long names (20 characters at most) go a little smaller, to show in full. */}
        <span className={`truncate ${seat.username.length > 14 ? "text-xs leading-5" : ""}`}>{seat.username}</span>
        {seat.bot && <span className="font-normal text-stone-500">bot</span>}
        {seat.leaving && <span className="font-normal text-stone-500">left</span>}
      </span>
      {done && !result && <span className="font-normal text-emerald-300">✓</span>}
      {surrendered && !result && <span className="font-normal text-red-300">surrendered</span>}
      {result && <ResultTag result={result} />}
    </div>
    </div>
  );
}

/** What they won (+, green) or lost (−, red), or Push (grey), by a player's name once the round's over. */
function ResultTag({ result }: { result: PgResult }) {
  const style =
    result.net > 0 ? "bg-emerald-500 text-white" : result.net < 0 ? "bg-red-600 text-white" : "bg-stone-500 text-white";
  const text =
    result.net > 0
      ? `+${result.net.toLocaleString()}`
      : result.net < 0
        ? `−${Math.abs(result.net).toLocaleString()}`
        : result.outcome === "push"
          ? "Push"
          : "Even";
  return (
    <span className={`animate-pop my-0.5 whitespace-nowrap rounded-full px-1.5 text-xs font-bold tabular-nums leading-5 ${style}`}>{text}</span>
  );
}

/** Chips on a betting spot, with the amount on a tag under them. */
function SpotChips({ amount, className }: { amount: number; className: string }) {
  if (!amount) return null;
  return (
    <>
      <img
        key={chipFor(amount)}
        src={`/assets/chips/chip_${chipFor(amount)}.webp`}
        alt=""
        className={`animate-pop pointer-events-none absolute max-w-none -translate-x-1/2 -translate-y-1/2 drop-shadow-[0_3px_3px_rgba(0,0,0,0.6)] ${className}`}
      />
      <span className="bj-plain pointer-events-none absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/75 px-1.5 text-[11px] font-semibold tabular-nums leading-4 text-white">
        {amount.toLocaleString()}
      </span>
    </>
  );
}

/**
 * A seat's three betting spots: the main bet, with Ace High to its left and the Fortune
 * Bonus to its right, both a little lower. Takes up only the main bet's room; the side
 * bets hang out either side.
 */
function BetsRow({ bets, onSpot }: { bets?: PaiGowSeat["bets"]; onSpot?: PgSpotHandler }) {
  const middle = (MAIN_SPOT - SIDE_SPOT) / 2;
  const top = middle + SIDE_DROP;
  return (
    <div className="relative z-10" style={{ width: MAIN_SPOT, height: MAIN_SPOT }}>
      <div className="absolute" style={{ left: middle - SIDE_X, top }}>
        <BetSpot spot="aceHigh" amount={bets?.aceHigh} onSpot={onSpot} />
      </div>
      <BetSpot spot="main" amount={bets?.main} onSpot={onSpot} />
      <div className="absolute" style={{ left: middle + SIDE_X, top }}>
        <BetSpot spot="fortuneBonus" amount={bets?.fortuneBonus} onSpot={onSpot} />
      </div>
    </div>
  );
}

/**
 * Your bets, tucked away into a line to leave more room for your hand. Click it to
 * see them, and anywhere to put them away again.
 */
function BetsLine({ bets }: { bets: PaiGowSeat["bets"] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [at]);
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
        }}
        aria-expanded={!!at}
        title="Show your bets"
        className="flex h-6 items-center gap-2 text-sm leading-none text-secondary/80 transition hover:text-primary"
        style={{ width: boxW(BOX_SIZE.H) }}
      >
        <span aria-hidden className="h-px flex-1 bg-current" />
        Bets
        <span aria-hidden className="h-px flex-1 bg-current" />
      </button>
      {at &&
        createPortal(
          <div className="fixed inset-0 z-50" onClick={() => setAt(null)}>
            <div className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: at.x, top: at.y }}>
              <div
                role="dialog"
                aria-label="Your bets"
                className="animate-pop rounded-2xl border border-white/20 bg-[#1b1b1d] px-6 pb-6 pt-4 shadow-2xl"
              >
                {/* Room for the side bets, which hang out either side and below. */}
                <div
                  style={{
                    zoom: 1.3,
                    paddingInline: SEAT_REACH - MAIN_SPOT / 2,
                    paddingBottom: SIDE_DROP + SIDE_SPOT / 2 - MAIN_SPOT / 2,
                  }}
                >
                  <BetsRow bets={bets} />
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/** The token a player holds for the whole hand when they've bet the Fortune Bonus. Goes just right of the box it's in. */
function EnvyToken({ won = 0, className = "" }: { /** Envy it was paid, once the round's over. */ won?: number; className?: string }) {
  return (
    <div className={`animate-pop absolute left-full ml-1.5 h-11 w-11 ${className}`} title="Envy bonus">
      <img
        src="/assets/bets/envy_token.webp"
        alt="Envy bonus token"
        draggable={false}
        className="h-full w-full max-w-none drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)]"
      />
      {won > 0 && (
        <span className="animate-pop bj-plain absolute inset-x-0 top-full mx-auto -mt-1 w-max rounded-full bg-emerald-500 px-1.5 text-[11px] font-bold tabular-nums leading-4 text-white">
          +{won.toLocaleString()}
        </span>
      )}
    </div>
  );
}

/** A seat's name plate at `scale` (undoing the seat's own), growing from its top middle. */
function NameTag({ scale, sliding, children }: { scale: number; sliding: boolean; children: ReactNode }) {
  // In step with the seats as they close up.
  const move = (what: string) => (sliding ? `${what} 700ms ease 500ms` : undefined);
  return (
    <div style={{ height: TAG_H * scale, transition: move("height") }}>
      <div className="w-max" style={{ transform: `scale(${scale})`, transformOrigin: "top center", transition: move("transform") }}>
        {children}
      </div>
    </div>
  );
}

/**
 * One player's place: the main bet between its side bets, then the L and H boxes and
 * their name. A dealt stack sits across the boxes (dead centre) until it's set.
 */
function SeatLayout({
  seat = null,
  isMe = false,
  cards = { kind: "none" },
  betweenRounds = false,
  result = null,
  moves,
  onSpot,
  tuckBets = false,
  tagScale = 1,
  sliding = false,
  phone = false,
  envy = false,
}: {
  seat?: PaiGowSeat | null;
  isMe?: boolean;
  cards?: SeatCards;
  /** Once the round's over: how they did. */
  result?: PgResult | null;
  /** Between rounds, the name plate's tick shows who's readied up. */
  betweenRounds?: boolean;
  /** Your seat between rounds: arrows by your name to move along. */
  moves?: SeatMoves;
  /** Your seat between rounds: placing bets. */
  onSpot?: PgSpotHandler;
  /** Your seat while it's grown: the bets become a line to click. */
  tuckBets?: boolean;
  /** Scales the name plate, so it stays the same size whatever the seat's. */
  tagScale?: number;
  /** The seats are closing up (so the name plate moves with them). */
  sliding?: boolean;
  /** Your seat on a phone, grown: the main bet left of the low hand, the side bets right of it. */
  phone?: boolean;
  /** They're in this round with a Fortune Bonus bet, so they hold an envy token. */
  envy?: boolean;
}) {
  const surrendered = cards.kind === "surrendered";
  const boxCards = (box: Box) =>
    cards.kind === "set" ? (box === "H" ? cards.high : cards.low) : cards.kind === "setting" ? "setting" : undefined;
  // Seven cards across both boxes: as dealt, or face down once surrendered.
  const stack =
    cards.kind === "stack" ? cards.cards : surrendered ? Array<null>(PG_RULES.cardsPerHand).fill(null) : null;
  return (
    <div className="flex flex-col items-center gap-2.5">
      {!phone &&
        (tuckBets && seat ? (
          <BetsLine bets={seat.bets} />
        ) : (
          // Only where someone's sitting; an open seat just keeps the space.
          <div className={`relative z-10 ${seat ? "" : "invisible"}`}>
            <BetsRow bets={seat?.bets} onSpot={onSpot} />
          </div>
        ))}
      <div className="relative flex flex-col items-center gap-2.5">
        {phone ? (
          <div className="flex items-center gap-2">
            <div className="flex justify-center" style={{ width: PHONE_BETS_W }}>
              <BetSpot spot="main" amount={seat?.bets.main} size={PHONE_BETS_W} />
            </div>
            <HandBox box="L" label="Low hand (2 cards)" cards={boxCards("L")} />
            <div className="flex flex-col items-center gap-1.5" style={{ width: PHONE_BETS_W }}>
              <BetSpot spot="aceHigh" amount={seat?.bets.aceHigh} size={PHONE_SIDE_SPOT} />
              <BetSpot spot="fortuneBonus" amount={seat?.bets.fortuneBonus} size={PHONE_SIDE_SPOT} />
            </div>
          </div>
        ) : (
          <HandBox box="L" label="Low hand (2 cards)" cards={boxCards("L")} />
        )}
        <div className="relative">
          <HandBox box="H" label="High hand (5 cards)" cards={boxCards("H")} />
          {/* By this one, since the side bets come down by the low hand. */}
          {envy && <EnvyToken won={envyTotal(result)} className="top-1/2 -mt-5.5" />}
        </div>
        {stack && (
          <div
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
            style={{ "--cw": `${CARD_W}px` } as CSSProperties}
            aria-label={isMe ? "Your cards" : `${seat?.username ?? "An open seat"}'s cards`}
          >
            <CardRow cards={stack} step={DEALT_STEP} />
          </div>
        )}
      </div>
      <NameTag scale={tagScale} sliding={sliding}>
      <NamePlate
        seat={seat}
        isMe={isMe}
        done={cards.kind === "set" || (betweenRounds && !!seat?.ready)}
        surrendered={surrendered}
        result={result}
        moves={moves}
      />
      </NameTag>
    </div>
  );
}

/** The dealer's place: the word, with their cards (face up) under it once dealt. */
/** How much the dealer's laid-out hand grows when you hover over it. */
const DEALER_ZOOM = 1.8;

function DealerArea({
  cards,
  set,
  labelClass = "",
}: {
  cards: PgCard[];
  /** Once the dealer has laid out their hand: high (5), with low (2) under it, nearer the players. */
  set: { high: PgCard[]; low: PgCard[] } | null;
  labelClass?: string;
}) {
  // Hovering over the laid-out hand (or tapping it, on a touch screen) blows it up to read.
  const [zoomed, setZoomed] = useState(false);
  const big = zoomed && !!set;
  return (
    <div className="flex flex-col items-center gap-2">
      <p className={`text-center uppercase tracking-[0.3em] text-secondary/80 ${labelClass}`}>Dealer</p>
      {/* Keeps the cards' room even before the deal, so nothing jumps. */}
      <div className="relative" style={{ "--cw": `${DEALER_CARD_W}px`, height: DEALER_CARD_W * (243 / 167) } as CSSProperties}>
        {set && aceHighPaiGow(set) && <DealerAceHighToken />}
        {set ? (
          <div
            className={`flex cursor-zoom-in flex-col items-center gap-1.5 rounded-xl p-1.5 transition-[transform,background-color,box-shadow] duration-200 ease-out ${
              big ? "relative z-30 cursor-zoom-out bg-black/60 shadow-[0_8px_30px_rgba(0,0,0,0.7)]" : ""
            }`}
            style={{ transform: big ? `scale(${DEALER_ZOOM})` : undefined, transformOrigin: "top center", margin: "-0.375rem" }}
            onPointerEnter={(e) => e.pointerType === "mouse" && setZoomed(true)}
            onPointerLeave={(e) => e.pointerType === "mouse" && setZoomed(false)}
            onPointerUp={(e) => e.pointerType !== "mouse" && setZoomed((z) => !z)}
            title={big ? undefined : "Hover to see the dealer's hand up close"}
          >
            <div aria-label="Dealer's high hand">
              <CardRow cards={set.high} step={DEALER_STEP} />
            </div>
            <div aria-label="Dealer's low hand">
              <CardRow cards={set.low} step={DEALER_STEP} />
            </div>
          </div>
        ) : (
          <CardRow cards={cards} step={DEALER_STEP} />
        )}
      </div>
    </div>
  );
}

/** Put by the dealer's hand when they lay out an ace high (all hands push): like the envy token, twice the size. */
function DealerAceHighToken() {
  return (
    <img
      src="/assets/bets/dealer_ace_high.webp"
      alt="Dealer ace high: all hands push"
      title="Ace high: all hands push"
      draggable={false}
      className="animate-pop absolute left-full top-1/2 ml-3 h-22 w-22 max-w-none -translate-y-1/2 drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)]"
    />
  );
}

/** The side bets' printed odds, as artwork on the felt: Fortune Bonus left of the dealer, Ace High right. */
const ODDS_ART = ["/assets/bets/fortune_odds_envy.webp", "/assets/bets/ace_high_odds.webp"];
/** The height of one over its width. */
const ODDS_RATIO = 419 / 600;
/** Where their middles are across the wide table, and their tops down it (percent). */
const ODDS_X = [21, 79];
const ODDS_TOP = 5;
/** They end by here (percent), above the felt print. */
const ODDS_BOTTOM = 32;

function OddsArt({ src, width }: { src: string; width: number }) {
  return (
    <img src={src} alt="" draggable={false} className="pointer-events-none block select-none opacity-60" style={{ width }} />
  );
}

/** How wide the odds can be on a w × h wide table without touching a seat (at `scale`). */
function oddsWidth(spots: SeatSpot[], scale: number, w: number, h: number) {
  const CLEAR = 8;
  // Points round the top and sides of each seat.
  const edge = spots.flatMap((p) => {
    const rot = (p.rot * Math.PI) / 180;
    const [half, tall] = [SEAT_REACH * scale, SEAT_H * scale];
    return Array.from({ length: 21 }, (_, i) => i / 20)
      .flatMap((f) => [[-half, tall * f], [half, tall * f], [half * (2 * f - 1), tall]])
      .map(([across, up]) => ({
        x: (p.x / 100) * w + across * Math.cos(rot) + up * Math.sin(rot),
        y: (p.y / 100) * h + across * Math.sin(rot) - up * Math.cos(rot),
      }));
  });
  const top = (ODDS_TOP / 100) * h;
  let width = Math.min(w * 0.22, (((ODDS_BOTTOM - ODDS_TOP) / 100) * h) / ODDS_RATIO);
  const touches = () =>
    edge.some((e) => ODDS_X.some((x) => Math.abs(e.x - (x / 100) * w) < width / 2 + CLEAR) && e.y > top - CLEAR && e.y < top + width * ODDS_RATIO + CLEAR);
  while (width > 50 && touches()) width -= 2;
  return width;
}

/** The dealer's area, label and both rows of cards (once they're laid out). */
const DEALER_H = 28 + 8 + DEALER_CARD_W * (243 / 167) * 2 + 6;
/** How far down the felt it starts (percent). */
const DEALER_TOP = 3;

/** The widest the dealer's cards get: all seven in a row, before they're laid out. */
const DEALER_SET_W = DEALER_CARD_W * (1 + 6 * DEALER_STEP);

/** The status under the print (and on the room page): "Place your bets" between hands, as at blackjack. */
export function statusText(view: PaiGowView | null, remainingMs: number | null, myUserId?: number) {
  if (!view) return "Connecting…";
  const secs = remainingMs != null ? Math.ceil(remainingMs / 1000) : null;
  switch (view.phase) {
    case "waiting":
      // As at blackjack.
      return secs != null ? `Bets close in ${secs}s` : "Place your bets";
    case "dealing":
      return "Dealing…";
    case "setting": {
      const k = view.seats.findIndex((s) => !!s && s.userId === myUserId);
      const mineToSet = k >= 0 && view.inRound[k] && !view.sets[k] && !view.surrendered[k];
      const left = secs != null ? ` · ${secs}s` : "";
      return mineToSet ? `Set your hand${left}` : `Players are setting their hands${left}`;
    }
    case "done":
      return view.dealerSet && aceHighPaiGow(view.dealerSet) ? "Dealer has ace-high pai gow · All hands push" : "Hands are paid";
  }
}

/**
 * The Pai Gow table. Wide screens get the full oval with all six seats; phones (and
 * anything taller than it is wide) show the dealer and a single seat: yours, or
 * else the first one taken.
 */
export default function PaiGowTable({
  snap,
  myUserId,
  compact = false,
  onMoveSeat,
  onSpot,
  onNarrow,
}: {
  snap: PaiGowSnapshot | null;
  myUserId?: number;
  /** The small preview on the room page. */
  compact?: boolean;
  /** Seated players can move to an open seat between rounds (the play page passes this). */
  onMoveSeat?: (seat: number) => void;
  /** Clicks on your betting spots between rounds (the play page passes this). */
  onSpot?: PgSpotHandler;
  /** Told whether the table's laid out narrow (a phone, or an upright tablet): your End turn buttons go on the table then. */
  onNarrow?: (narrow: boolean) => void;
}) {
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

  const view = snap?.view ?? null;
  const setting = useHandSettingContext();
  const phone = usePhone();
  const { remainingMs, elapsedMs } = useTableClock(snap);
  const narrow = felt.w > 0 && (felt.w < 640 || felt.h > felt.w * 0.85);
  useEffect(() => onNarrow?.(narrow), [narrow, onNarrow]);
  // A wide but very short table (a phone held sideways): no room for the print, and the
  // status pill goes out to the left so it doesn't sit on your seat.
  const short = !compact && !narrow && felt.h > 0 && felt.h < SHORT_FELT_H;
  // Where on the felt the print and status pill are. The dealer's cards are sized to
  // come down to just above them, and your hand to start just below.
  const statusRef = useRef<HTMLDivElement>(null);
  const [middle, setMiddle] = useState({ top: 0, bottom: 0 });
  useLayoutEffect(() => {
    const el = statusRef.current;
    if (!el) return;
    const measure = () => setMiddle({ top: el.offsetTop, bottom: el.offsetTop + el.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [felt.w, felt.h, narrow, short]);
  const style = themeVars("pai-gow");
  const seats = view?.seats ?? Array<PaiGowSeat | null>(PG_RULES.seats).fill(null);
  const taken = seats.filter(Boolean).length;
  const status = statusText(view, remainingMs, myUserId);
  const betweenRounds = view?.phase === "waiting";
  // Between rounds you can move to the nearest open seat either side. Seat 0 is
  // first base, on the far right, so left is up the numbers.
  const myIndex = seats.findIndex((s) => !!s && s.userId === myUserId);
  const openToward = (step: 1 | -1) => {
    for (let k = myIndex + step; k >= 0 && k < seats.length; k += step) if (!seats[k]) return k;
    return -1;
  };
  const moveTo = (k: number) => (k >= 0 && onMoveSeat ? () => onMoveSeat(k) : undefined);
  const myMoves: SeatMoves | undefined =
    myIndex >= 0 && betweenRounds && onMoveSeat ? { left: moveTo(openToward(1)), right: moveTo(openToward(-1)) } : undefined;
  const mySpots = myIndex >= 0 && betweenRounds ? onSpot : undefined;
  const banner = view?.phase === "done" && <JackpotBanner bets={pgWonBets(view.seats, view.results)} />;
  const flashing = view?.phase === "dealing" && view.start != null && elapsedMs < PG_TIMING.flashMs;

  /** What to show in seat k's boxes right now. */
  const seatCards = (k: number): SeatCards => {
    if (!view) return { kind: "none" };
    if (view.surrendered[k]) return { kind: "surrendered" };
    const set = view.sets[k];
    if (set) return { kind: "set", ...set };
    const isMe = !!seats[k] && seats[k]!.userId === myUserId;
    if (isMe && setting?.active) return { kind: "setting" };
    const cards = view.hands[k] ?? [];
    if (!cards.length || !stackLanded(view, k, elapsedMs)) return { kind: "none" };
    // Your cards come up big at the bottom once it's time to set them.
    if (isMe && view.phase !== "dealing") return { kind: "none" };
    return { kind: "stack", cards };
  };
  /** Whether seat k holds an envy token: from when their cards land to the end of the round. */
  const hasEnvy = (k: number) => (seats[k]?.bets.fortuneBonus ?? 0) >= PG_RULES.envyMinBet && !!view?.inRound[k] && !betweenRounds && stackLanded(view, k, elapsedMs);
  const dealerCards = view && view.dealer.length && stackLanded(view, PG_RULES.seats, elapsedMs) ? view.dealer : [];
  // Once the deal's done, the empty seats go and the rest close up round you.
  const collapsed = view?.phase === "setting" || view?.phase === "done";
  // Your own seat grows then, with its bets tucked away.
  const grown = collapsed && myIndex >= 0;
  const sliding = useSlideWhenChanged(view ? collapsed : null);

  if (narrow) {
    const dealerRoom = (middle.top || 0.35 * felt.h) - (DEALER_TOP / 100) * felt.h - 10;
    const dealerScale = felt.h ? Math.max(0.3, Math.min(dealerRoom / DEALER_H, (0.9 * felt.w) / DEALER_SET_W)) : 1;
    // On a phone, your buttons go up here, between the status and your hand.
    const phoneSeat = phone && grown;
    // Your buttons go up here too (on a tablet as well): there's no room beside your cards below.
    const buttonsUp = grown;
    const buttonsTop = (middle.bottom || 0.4 * felt.h) + 8;
    const seatTop = buttonsTop + (buttonsUp ? PHONE_BUTTONS_H : 0);
    // Its natural height, with the note under it (or room for a second line on the name plate).
    const seatH = (phoneSeat ? PHONE_GROWN_H : grown ? GROWN_H : SEAT_H) + (taken > 1 ? 40 : 18);
    const seatScale = felt.h
      ? Math.max(0.3, Math.min((0.97 * felt.h - seatTop - TAG_H) / (seatH - TAG_H), ((grown ? 0.9 : 0.8) * felt.w) / (phoneSeat ? 2 * PHONE_BETS_W + boxW(BOX_SIZE.L) + 16 : SEAT_W)))
      : 1;
    const mine = seats.findIndex((s) => !!s && s.userId === myUserId);
    const shownIndex = mine >= 0 ? mine : Math.max(0, seats.findIndex(Boolean));
    const shown = seats[shownIndex];
    return (
      <div
        ref={feltRef}
        className="relative h-full w-full overflow-hidden rounded-t-[1.75rem] rounded-b-[50%_14%] border-[6px] border-[#150d08] felt-charcoal bj-table shadow-[inset_0_0_60px_rgba(0,0,0,0.55),0_12px_30px_rgba(0,0,0,0.5)]"
        style={style}
      >
        <div className="absolute left-1/2 z-20 -translate-x-1/2" style={{ top: `${DEALER_TOP}%` }}>
          <div style={{ zoom: dealerScale }}>
            <DealerArea cards={dealerCards} set={view?.dealerSet ?? null} labelClass="text-lg" />
          </div>
        </div>
        {/*
          No room beside the dealer here, so the odds go where their cards will be, between
          rounds: one at a time, with arrows to switch.
        */}
        {betweenRounds && felt.h > 0 && (
          <OddsCarousel
            className="absolute inset-x-0"
            style={{ top: (DEALER_TOP / 100) * felt.h + 36 * dealerScale }}
            items={ODDS_ART.map((src) => (
              <OddsArt
                key={src}
                src={src}
                width={Math.min(0.8 * felt.w - CAROUSEL_ARROWS_W, (dealerRoom - 36 * dealerScale) / ODDS_RATIO)}
              />
            ))}
          />
        )}
        {/* The status pill always sits at the same height; the print goes above it. */}
        <div
          ref={statusRef}
          className="pointer-events-none absolute inset-x-0 bottom-[60.5%] flex flex-col items-center gap-2"
        >
          {!grown && <Print className="px-3 text-[clamp(10px,2.6vw,17px)]" />}
          <Status text={status} className="text-xs sm:text-sm" />
        </div>
        {buttonsUp && setting?.active && (
          <div className="bj-plain absolute inset-x-0 flex justify-center" style={{ top: buttonsTop }}>
            <TurnButtons setting={setting} row />
          </div>
        )}
        <div className="absolute left-1/2 -translate-x-1/2" style={{ top: seatTop }}>
          <div className="w-max" style={{ zoom: seatScale }}>
          <SeatLayout
            seat={shown}
            isMe={!!shown && shown.userId === myUserId}
            cards={shown ? seatCards(shownIndex) : { kind: "none" }}
            betweenRounds={betweenRounds}
            result={view?.results[shownIndex] ?? null}
            moves={shownIndex === myIndex ? myMoves : undefined}
            onSpot={shownIndex === myIndex ? mySpots : undefined}
            tuckBets={grown}
            tagScale={(shownIndex === myIndex ? MY_TAG_SCALE : TAG_SCALE) / seatScale}
            phone={phoneSeat}
            envy={hasEnvy(shownIndex)}
          />
          {taken > 1 && (
            <p className="bj-plain mt-6 text-center text-xs text-stone-400">+{taken - 1} more at the table</p>
          )}
          </div>
        </div>
        {flashing && <StartFlash n={view!.start!} />}
        {banner}
      </div>
    );
  }

  const w = felt.w || 16;
  const h = felt.h || 10;
  const fullSpots = curveSpots(FULL_ALONG, w, h);

  // Seats as big as fits (worked out for the full table, so they don't change size
  // when it closes up): not overlapping a neighbour, and below the print.
  // The name plates keep one size, whatever the seats'.
  const tag = (k: number) => (compact ? 0.5 : short ? 0.7 : k === myIndex ? MY_TAG_SCALE : TAG_SCALE);
  let seatScale = 1.2;
  if (felt.h) {
    for (const p of fullSpots) {
      const room = (p.y / 100) * felt.h - 0.4 * felt.h;
      seatScale = Math.min(seatScale, (room / Math.cos((p.rot * Math.PI) / 180) - TAG_H * MY_TAG_SCALE) / (SEAT_H - TAG_H));
    }
    // Neighbours mustn't touch, at their feet or (as they lean in toward the middle) at their tops.
    const fits = (scale: number) =>
      fullSpots.slice(1).every((b, k) => {
        const a = fullSpots[k];
        const ends = (p: SeatSpot) => {
          const x = (p.x / 100) * felt.w;
          const y = (p.y / 100) * felt.h;
          const r = (p.rot * Math.PI) / 180;
          const up = SEAT_H * scale;
          return [
            { x, y },
            { x: x + up * Math.sin(r), y: y - up * Math.cos(r) },
          ];
        };
        const [a0, a1] = ends(a);
        const [b0, b1] = ends(b);
        const need = SEAT_W * scale * 1.02;
        return Math.hypot(b0.x - a0.x, b0.y - a0.y) >= need && Math.hypot(b1.x - a1.x, b1.y - a1.y) >= need;
      });
    while (seatScale > 0.3 && !fits(seatScale)) seatScale -= 0.01;
  }
  seatScale = Math.max(0.3, seatScale);

  // Once the table closes up, your own seat grows to fill the space under the status
  // pill, with your neighbours moving out of its way.
  let myScale = seatScale;
  let gap = SEAT_STEP;
  if (grown && felt.h) {
    const me = curveSpots([0.5], w, h)[0];
    const room = (GROWN_Y / 100) * h - (middle.bottom || 0.5 * h) - 6;
    myScale = Math.max(seatScale, Math.min(4, (room - TAG_H * MY_TAG_SCALE) / (GROWN_H - TAG_H)));
    const need = (SEAT_W / 2) * (myScale + seatScale) + 8;
    // A neighbour leans in, so it's nearest at its feet or its top.
    const clear = (g: number) => {
      const p = curveSpots([0.5 + g], w, h)[0];
      const x = (Math.abs(p.x - me.x) / 100) * w;
      return Math.min(x, x - SEAT_H * seatScale * Math.sin((Math.abs(p.rot) * Math.PI) / 180)) >= need;
    };
    while (gap < 0.35 && !clear(gap)) gap += 0.01;
  }
  const closed = collapsedSeats(seats, myUserId, gap, (SEAT_W * seatScale * 1.6) / curveLength(w, h));
  const spots = collapsed
    ? curveSpots(closed.along, w, h).map((p, k) => (k === myIndex ? { x: SEAT_CX, y: GROWN_Y, rot: 0 } : p))
    : fullSpots;
  const scaleOf = (k: number) => (!collapsed ? seatScale : k === myIndex ? myScale : seatScale * closed.shrink[k]);
  // The dealer's two rows (once laid out) come down to just above the felt print.
  const dealerRoom = (middle.top || 0.33 * felt.h) - (DEALER_TOP / 100) * felt.h - 8;
  const dealerScale = felt.h ? Math.max(0.3, dealerRoom / DEALER_H) : 1;

  return (
    <div
      ref={feltRef}
      className="relative h-full w-full overflow-hidden rounded-t-[2.5rem] rounded-b-[50%_38%] border-[10px] border-[#150d08] felt-charcoal bj-table shadow-[inset_0_0_90px_rgba(0,0,0,0.55),0_20px_50px_rgba(0,0,0,0.5)]"
      style={style}
    >
      <div className="absolute left-1/2 z-20 -translate-x-1/2" style={{ top: `${DEALER_TOP}%` }}>
        <div style={{ zoom: dealerScale }}>
        <DealerArea cards={dealerCards} set={view?.dealerSet ?? null} labelClass={compact ? "text-sm" : "text-lg"} />
        </div>
      </div>

      {/* The side bets' printed odds, either side of the dealer as at blackjack. */}
      {felt.h > 0 &&
        ODDS_ART.map((src, i) => (
          <div key={src} className="absolute -translate-x-1/2" style={{ left: `${ODDS_X[i]}%`, top: `${ODDS_TOP}%` }}>
            <OddsArt src={src} width={oddsWidth(fullSpots, seatScale, w, h)} />
          </div>
        ))}

      <div ref={statusRef} className="pointer-events-none absolute inset-x-0 top-[33%] text-center">
        {!short && (
          <>
            <Print
              className={`whitespace-nowrap tracking-[0.15em] ${compact ? "text-[clamp(0.5rem,0.85vw,0.7rem)]" : "text-[clamp(0.7rem,1.2vw,1.05rem)]"}`}
            />
            <Status text={status} className={compact ? "mt-2 text-xs" : "mt-4 text-sm md:text-base"} />
          </>
        )}
      </div>
      {short && (
        <div className="pointer-events-none absolute left-[4%] top-[55%] max-w-[28%] -translate-y-1/2">
          <Status text={status} className="w-auto! text-center text-xs" />
        </div>
      )}

      {spots.map((p, k) => {
        const gone = collapsed && !seats[k];
        return (
          <div
            key={k}
            className={`absolute w-max origin-bottom ${gone ? "pointer-events-none opacity-0" : "opacity-100"}`}
            // Bottom-centre on the spot, then turned about that point to face the middle.
            // Closing up: the empty seats fade first, then the rest slide round.
            style={{
              left: `${p.x}%`,
              top: `${p.y}%`,
              transform: `translate(-50%, -100%) rotate(${p.rot}deg) scale(${scaleOf(k)})`,
              // Only while closing up after the deal: any other move (opening back
              // out, the window resizing, the footer changing height) is instant.
              transition: sliding
                ? "opacity 500ms ease, left 700ms ease 500ms, top 700ms ease 500ms, transform 700ms ease 500ms"
                : "opacity 500ms ease",
            }}
          >
            <SeatLayout
              seat={seats[k]}
              isMe={!!seats[k] && seats[k]!.userId === myUserId}
              cards={seatCards(k)}
              betweenRounds={betweenRounds}
              result={view?.results[k] ?? null}
              moves={k === myIndex ? myMoves : undefined}
              onSpot={k === myIndex ? mySpots : undefined}
              tuckBets={grown && k === myIndex}
              tagScale={tag(k) / scaleOf(k)}
              sliding={sliding}
              envy={hasEnvy(k)}
            />
          </div>
        );
      })}

      {flashing && <StartFlash n={view!.start!} />}
      {banner}
    </div>
  );
}

/** The pill under the print saying what's going on. */
function Status({ text, className = "" }: { text: string; className?: string }) {
  return (
    <p className={`mx-auto w-max rounded-full bg-black/35 px-4 py-1 font-semibold text-secondary ${className}`}>{text}</p>
  );
}

function Print({ className = "" }: { className?: string }) {
  return (
    <p className={`text-center uppercase text-secondary opacity-(--table-print-opacity) ${className}`}>{PRINT}</p>
  );
}
