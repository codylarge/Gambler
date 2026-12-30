import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import {
  BAC_BET_SPOTS,
  BAC_RULES,
  BAC_SEAT_NUMBERS,
  BAC_SIDE_BET_INFO,
  BAC_SIDE_BETS,
  BAC_SPOT_NAMES,
  bacWonBets,
  cardTimes,
  dealSequence,
  handTotal,
  type BacBetSpot,
  type BacCoup,
  type BacHand,
  type BacResult,
  type BacSideBet,
  type BacWinner,
  type BaccaratSeat,
  type BaccaratView,
} from "../../../../shared/baccarat";
import JackpotBanner from "../../components/JackpotBanner";
import BaccaratBoard, { BOARD_RATIO } from "./BaccaratBoard";
import PlayingCard from "../../components/PlayingCard";
import type { Card } from "../../../../shared/blackjack";
import type { BaccaratSnapshot } from "../../realtime";
import { themeVars } from "../../tableTheme";
import { chipFor } from "../blackjack/BlackjackTable";
import { useTableClock } from "../paigow/PaiGowTable";

/** Clicks on your betting areas: place the selected chip (or pick one), or take one back. */
export type BacSpotHandler = (spot: BacBetSpot, el: Element, action: "place" | "undo") => void;
/** The arrows by your side bet: switch it to this one. */
export type BacSideHandler = (kind: BacSideBet) => void;

// ---------- The layout, in the table's own units ----------
// The whole table is one SVG, 1000 × 610: a straight top edge by the dealer, then a
// half circle round the players. Every seat has a wedge of the fan, and each wedge is
// cut into rings: from the rail in, the seat number, PLAYER, BANKER, then TIE and the
// side bet side by side. Each betting area is its own shape, so it can take clicks,
// chips and a glow. The fan runs right up to the rail (its stroke's inner edge, at RIM - 7).

const VB = { w: 1000, h: 610 };
/** The middle of the fan (the circles' centre), just under the dealer. */
const C = { x: 500, y: 110 };
/** The felt's edge round the players (the rail sits on it). */
const RIM = 480;
/**
 * Each ring's inner and outer radius, each only a little deeper than its lettering.
 * The seat's own ring, outermost, shows its number or the name of whoever's sitting
 * there. The innermost (`bet`) holds TIE on the left and the side bet on the right.
 */
/**
 * PREVIEW: open the table with ?stacked in the address to see TIE on a ring of its own
 * and both side bets side by side on a ring above it (in place of one side bet box with
 * arrows). Only the drawing changes: there's still one side bet per seat, so clicking
 * the other side bet's box switches to it.
 */
const STACKED = typeof location !== "undefined" && new URLSearchParams(location.search).has("stacked");

const RING = {
  /** Only drawn in the STACKED preview: the two side bets, Dragon left, Panda right. */
  side: [256, 300],
  bet: [300, 346],
  banker: [346, 384],
  player: [384, 424],
  seat: [424, 473],
} as const;
/** How much of the innermost ring, from the left, is TIE (the rest, an even half, is the side bet). */
const TIE_SHARE = 0.5;
/** The side bet's artwork, and the arrows either side of it on your own seat (table units). */
const SIDE_ICON = 40;
const SIDE_ARROW = { x: 24.5, w: 6, h: 12 };
/** The fan runs from here on the left round to here on the right (degrees, 0 = straight right, 90 = straight down). */
const FROM = 168;
const TO = 12;
const SPAN = (FROM - TO) / BAC_RULES.seats;
/** The fan's innermost edge. */
const INNER = STACKED ? RING.side[0] : RING.bet[0];

/** Seat k's wedge: its left edge, right edge and middle, and where TIE ends and the side bet starts (degrees). */
function wedge(k: number) {
  const a0 = FROM - k * SPAN;
  return { a0, a1: a0 - SPAN, mid: a0 - SPAN / 2, split: STACKED ? a0 - SPAN / 2 : a0 - SPAN * TIE_SHARE };
}

const rad = (deg: number) => (deg * Math.PI) / 180;
function pt(r: number, deg: number): [number, number] {
  return [C.x + r * Math.cos(rad(deg)), C.y + r * Math.sin(rad(deg))];
}
const f = (n: number) => n.toFixed(1);

/** A piece of a ring: radii r0 to r1, from angle a0 round to a1 (left to right). */
function ringPiece(r0: number, r1: number, a0: number, a1: number) {
  const [p1, p2, p3, p4] = [pt(r1, a0), pt(r1, a1), pt(r0, a1), pt(r0, a0)];
  return `M${f(p1[0])},${f(p1[1])} A${r1},${r1} 0 0 0 ${f(p2[0])},${f(p2[1])} L${f(p3[0])},${f(p3[1])} A${r0},${r0} 0 0 1 ${f(p4[0])},${f(p4[1])} Z`;
}

/** An arc from a0 round to a1 at radius r, left to right, for writing along. */
function arcPath(r: number, a0: number, a1: number) {
  const [p1, p2] = [pt(r, a0), pt(r, a1)];
  return `M${f(p1[0])},${f(p1[1])} A${r},${r} 0 0 0 ${f(p2[0])},${f(p2[1])}`;
}

/** The felt: a straight top with rounded corners, the sides down to the fan's middle, then the half circle. */
const FELT_PATH = (() => {
  const top = 22;
  const corner = 46;
  const [l, r] = [C.x - RIM, C.x + RIM];
  return [
    `M${l},${C.y}`,
    `L${l},${top + corner}`,
    `Q${l},${top} ${l + corner},${top}`,
    `L${r - corner},${top}`,
    `Q${r},${top} ${r},${top + corner}`,
    `L${r},${C.y}`,
    `A${RIM},${RIM} 0 0 1 ${l},${C.y}`,
    "Z",
  ].join(" ");
})();

const LINE: CSSProperties = { stroke: "var(--table-tertiary)", strokeOpacity: 0.85, fill: "none" };
const PRINT: CSSProperties = { opacity: "var(--table-print-opacity)" as unknown as number };

// ---------- Drawing ----------

/**
 * Seat k's wedge: its betting areas and their names, and by the rail the seat number,
 * or the name of whoever's sitting there (the name tag at this table).
 */
function SeatWedge({
  k,
  seat,
  mine,
  idBase,
  onSpot,
  onSide,
  result,
}: {
  k: number;
  seat: BaccaratSeat | null;
  mine: boolean;
  idBase: string;
  /** Clicks on this seat's betting areas (yours, while bets are open). */
  onSpot?: BacSpotHandler;
  /** The arrows that switch the side bet (yours, while bets are open). */
  onSide?: BacSideHandler;
  /** Once the round's over: how this seat's bets did. */
  result?: BacResult | null;
}) {
  const sideBet = BAC_SIDE_BET_INFO[seat?.sideBet ?? "dragon"];
  /** The side bet before or after this one in the list, round and round. */
  const nextSide = (dir: 1 | -1) => {
    const i = BAC_SIDE_BETS.indexOf(seat?.sideBet ?? "dragon");
    return BAC_SIDE_BETS[(i + dir + BAC_SIDE_BETS.length) % BAC_SIDE_BETS.length]!;
  };
  const { a0, a1, mid, split } = wedge(k);
  const id = (ring: string) => `${idBase}-${ring}-${k}`;
  /**
   * A betting area. Yours are lit up and, while bets are open, take clicks (right-click
   * takes a chip back) and chips dragged onto them, and light up more under the pointer.
   */
  const spot = (name: BacBetSpot, d: string) => (
    <path
      data-spot={name}
      d={d}
      {...(onSpot && {
        "data-drop": `chip:${name}`,
        onClick: (e: MouseEvent<SVGPathElement>) => onSpot(name, e.currentTarget, "place"),
        onContextMenu: (e: MouseEvent<SVGPathElement>) => {
          e.preventDefault();
          onSpot(name, e.currentTarget, "undo");
        },
      })}
      className={
        mine
          ? `[fill-opacity:0.13] ${onSpot ? "cursor-pointer transition-[fill-opacity] hover:[fill-opacity:0.3] data-drop-over:[fill-opacity:0.42]" : ""}`
          : ""
      }
      style={
        mine
          ? { fill: "var(--table-primary)", stroke: "var(--table-primary)", strokeWidth: 2.5 }
          : { fill: "transparent", stroke: "none" }
      }
    >
      <title>{name === "side" ? sideBet.name : BAC_SPOT_NAMES[name]}</title>
    </path>
  );
  /** Writing along a ring, centred between angles from and to (the whole wedge unless given). */
  const label = (
    ring: keyof typeof RING,
    text: string,
    fill: string,
    size: number,
    spacing = 3,
    style: CSSProperties = PRINT,
    [from, to] = [a0, a1],
  ) => {
    const [r0, r1] = RING[ring];
    // The letters stand up from the line toward the middle of the fan, so the line runs a
    // little outside the ring's middle for them to sit centred in it.
    const r = (r0 + r1) / 2 + size * 0.35;
    return (
      <>
        <path id={id(ring)} d={arcPath(r, from, to)} fill="none" />
        {/* Clicks go through the lettering to the betting area under it. */}
        <text style={{ fill, pointerEvents: "none", ...style }} fontSize={size} letterSpacing={spacing} textAnchor="middle">
          <textPath href={`#${id(ring)}`} startOffset="50%">
            {text}
          </textPath>
        </text>
      </>
    );
  };
  // The side bet's artwork sits in the middle of its half of the ring, facing the dealer.
  const sideMid = (split + a1) / 2;
  const [sx, sy] = pt((RING.bet[0] + RING.bet[1]) / 2, sideMid);
  // The STACKED preview: each side bet in its own half of the side ring.
  const sideR = (RING.side[0] + RING.side[1]) / 2;
  const sideBox = (kind: BacSideBet) => (kind === "dragon" ? { from: a0, to: split } : { from: split, to: a1 });
  const chosenSide = seat?.sideBet ?? "dragon";
  const chosenBox = sideBox(chosenSide);
  // The name tag: as big as the strip allows, smaller for a long name to fit the arc.
  const seatR = (RING.seat[0] + RING.seat[1]) / 2;
  const arcLength = seatR * rad(SPAN) * 0.86;
  const nameSize = seat ? Math.min(26, arcLength / (seat.username.length * 0.62)) : 0;
  // Where each bet's chips sit: the middle of its area.
  const betR = (RING.bet[0] + RING.bet[1]) / 2;
  const chipAt: Record<BacBetSpot, { r: number; a: number }> = {
    player: { r: (RING.player[0] + RING.player[1]) / 2, a: mid },
    banker: { r: (RING.banker[0] + RING.banker[1]) / 2, a: mid },
    tie: STACKED ? { r: betR, a: mid } : { r: betR, a: (a0 + split) / 2 },
    side: STACKED ? { r: sideR, a: (chosenBox.from + chosenBox.to) / 2 } : { r: betR, a: sideMid },
  };

  return (
    <g data-seat={k}>
      {/* The betting areas. */}
      {spot("player", ringPiece(...RING.player, a0, a1))}
      {spot("banker", ringPiece(...RING.banker, a0, a1))}
      {STACKED ? (
        <>
          {spot("tie", ringPiece(...RING.bet, a0, a1))}
          {spot("side", ringPiece(...RING.side, chosenBox.from, chosenBox.to))}
          {BAC_SIDE_BETS.filter((b) => b !== chosenSide).map((b) => (
            // The side bet not chosen: clicking it switches to it.
            <path
              key={b}
              d={ringPiece(...RING.side, sideBox(b).from, sideBox(b).to)}
              onClick={onSide && (() => onSide(b))}
              className={onSide ? "cursor-pointer" : ""}
              style={{ fill: "transparent", stroke: "none" }}
            >
              <title>{onSide ? `Switch to ${BAC_SIDE_BET_INFO[b].name}` : BAC_SIDE_BET_INFO[b].name}</title>
            </path>
          ))}
        </>
      ) : (
        <>
          {spot("tie", ringPiece(...RING.bet, a0, split))}
          {spot("side", ringPiece(...RING.bet, split, a1))}
        </>
      )}
      {/* Sized to fit their arcs: the rings get shorter toward the middle. */}
      {label("player", "PLAYER", "var(--table-tertiary)", 21, 1.5)}
      {label("banker", "BANKER", "var(--table-secondary)", 20, 1)}
      {label("bet", "TIE", "#f4efe0", STACKED ? 20 : 18, 3, PRINT, STACKED ? [a0, a1] : [a0, split])}
      {/* The STACKED preview: both side bets' artwork. */}
      {STACKED &&
        BAC_SIDE_BETS.map((b) => {
          const { from, to } = sideBox(b);
          const a = (from + to) / 2;
          const [x, y] = pt(sideR, a);
          const size = RING.side[1] - RING.side[0] - 6;
          return (
            <image
              key={b}
              href={BAC_SIDE_BET_INFO[b].art}
              x={x - size / 2}
              y={y - size / 2}
              width={size}
              height={size}
              transform={`rotate(${f(a - 90)} ${f(x)} ${f(y)})`}
              style={{ pointerEvents: "none" }}
            />
          );
        })}
      {/* The side bet chosen, and on your seat the arrows that switch it (left goes back, right goes on). */}
      {!STACKED && <g transform={`translate(${f(sx)} ${f(sy)}) rotate(${f(sideMid - 90)})`}>
        <image
          key={sideBet.art}
          href={sideBet.art}
          x={-SIDE_ICON / 2}
          y={-SIDE_ICON / 2}
          width={SIDE_ICON}
          height={SIDE_ICON}
          className="animate-pop"
          style={{ pointerEvents: "none", transformBox: "fill-box", transformOrigin: "center" }}
        />
        {onSide &&
          ([-1, 1] as const).map((dir) => {
            const { x, w, h } = SIDE_ARROW;
            const next = nextSide(dir);
            return (
              <g
                key={dir}
                onClick={() => onSide(next)}
                onContextMenu={(e) => e.preventDefault()}
                className="group cursor-pointer"
              >
                {/* A bigger target than the arrow itself. */}
                <rect x={dir * x - 6} y={-15} width={12} height={30} fill="transparent" />
                <path
                  d={`M${f(dir * (x + w / 2))},0 L${f(dir * (x - w / 2))},${-h / 2} L${f(dir * (x - w / 2))},${h / 2} Z`}
                  className="transition-opacity group-hover:opacity-100"
                  style={{ fill: "var(--table-primary)", opacity: 0.75, pointerEvents: "none" }}
                />
                <title>{`Switch to ${BAC_SIDE_BET_INFO[next].name}`}</title>
              </g>
            );
          })}
      </g>}
      {/* By the rail: the seat number, or whoever's sitting there (in your colour if it's you). */}
      {seat ? (
        <>
          {mine && (
            <path d={ringPiece(RING.seat[0], RING.seat[1], a0, a1)} style={{ fill: "var(--table-primary)", fillOpacity: 0.22 }} />
          )}
          {label(
            "seat",
            seat.username,
            mine ? "var(--table-primary)" : "#f4efe0",
            nameSize,
            0.5,
            seat.connected ? {} : { opacity: 0.45 },
          )}
          <title>{seat.connected ? seat.username : `${seat.username}: reconnecting…`}</title>
        </>
      ) : (
        label("seat", String(BAC_SEAT_NUMBERS[k]), "var(--table-tertiary)", 34, 0)
      )}
      {/* The chips on each bet, on top of everything. */}
      {seat &&
        BAC_BET_SPOTS.map((b) =>
          seat.bets[b] ? (
            <SpotChips key={b} amount={seat.bets[b]} net={result && (b === "side" ? result.side : result[b])?.net} {...chipAt[b]} />
          ) : null,
        )}
    </g>
  );
}

/** The size of a chip on the felt (table units). */
const CHIP = 32;

/**
 * Chips on a bet, at radius r and angle a: the chip for the amount, with the amount on
 * a tag across its foot, turned to face the dealer like everything else in the wedge.
 * Once the round's settled (`net` given), a winning bet's tag shows what it won, a push
 * says so, and a losing bet's chips fade.
 */
function SpotChips({ amount, r, a, net }: { amount: number; r: number; a: number; net?: number | null }) {
  const [x, y] = pt(r, a);
  const settled = net != null;
  const text = !settled ? amount.toLocaleString() : net > 0 ? `+${net.toLocaleString()}` : net === 0 ? "Push" : amount.toLocaleString();
  const tagW = text.length * 6.4 + 10;
  const tone = settled && net > 0 ? "#6ee7a0" : settled && net === 0 ? "#e7e5e4" : "var(--table-secondary)";
  return (
    <g
      transform={`translate(${f(x)} ${f(y)}) rotate(${f(a - 90)})`}
      style={{ pointerEvents: "none", opacity: settled && net < 0 ? 0.3 : 1, transition: "opacity 0.6s" }}
    >
      <image
        key={chipFor(amount)}
        href={`/assets/chips/chip_${chipFor(amount)}.webp`}
        x={-CHIP / 2}
        y={-CHIP / 2 - 3}
        width={CHIP}
        height={CHIP}
        className="animate-pop"
        style={{ filter: "drop-shadow(0 2px 2px rgba(0,0,0,0.6))", transformBox: "fill-box", transformOrigin: "center" }}
      />
      <rect x={-tagW / 2} y={CHIP / 2 - 9} width={tagW} height={13} rx={6.5} fill="rgba(0,0,0,0.72)" />
      <text
        y={CHIP / 2 - 2.5}
        dy="0.35em"
        fontSize={11}
        fontWeight={600}
        textAnchor="middle"
        className="bj-plain"
        style={{ fill: tone, fontVariantNumeric: "tabular-nums" }}
      >
        {text}
      </text>
    </g>
  );
}

/** A straight line across the rings, from radius r0 out to r1, at angle a. */
function Spoke({ r0, r1, a }: { r0: number; r1: number; a: number }) {
  const [[x0, y0], [x1, y1]] = [pt(r0, a), pt(r1, a)];
  return <line x1={f(x0)} y1={f(y0)} x2={f(x1)} y2={f(y1)} />;
}

/**
 * The lines: the ring circles across the fan, the spokes between the seats, and in each
 * seat the line between TIE and the side bet. The seats' strip is left open toward the
 * rail, as on a real table: the spokes just stop short of it.
 */
/** The line splitting the innermost ring: TIE | side bet, or in the STACKED preview Dragon | Panda. */
const splitSpoke = STACKED ? { r0: RING.side[0], r1: RING.side[1] } : { r0: RING.bet[0], r1: RING.bet[1] };

function FanLines() {
  const rings = [...(STACKED ? [RING.side[0]] : []), RING.bet[0], RING.banker[0], RING.player[0], RING.seat[0]];
  return (
    <g style={{ ...LINE, strokeWidth: 2.5, pointerEvents: "none" }}>
      {rings.map((r) => (
        <path key={r} d={arcPath(r, FROM, TO)} />
      ))}
      {Array.from({ length: BAC_RULES.seats + 1 }, (_, i) => (
        <Spoke key={i} r0={INNER} r1={RING.seat[1]} a={FROM - i * SPAN} />
      ))}
      {Array.from({ length: BAC_RULES.seats }, (_, k) => (
        <Spoke key={`split${k}`} {...splitSpoke} a={wedge(k).split} />
      ))}
    </g>
  );
}

/**
 * PLAYER | BANKER in the middle, where those two hands will be dealt: level with the
 * ends of the fan, with a line between them twice as tall as the lettering.
 */
function HandLabels({ winner }: { winner: BacWinner | null }) {
  const size = 40;
  const baseline = HAND_LABEL_Y + size * 0.35;
  // Once the round's over the winning side glows and the other fades (a tie: both stay).
  const look = (side: "player" | "banker"): CSSProperties =>
    !winner || winner === "tie"
      ? {}
      : winner === side
        ? { filter: "drop-shadow(0 0 10px currentColor)", opacity: 1 }
        : { opacity: 0.3 };
  return (
    <g style={{ ...PRINT, pointerEvents: "none" }}>
      <text
        x={C.x - 22}
        y={baseline}
        fontSize={size}
        letterSpacing={3}
        textAnchor="end"
        style={{ fill: "var(--table-tertiary)", color: "var(--table-tertiary)", transition: "opacity 0.4s", ...look("player") }}
      >
        PLAYER
      </text>
      <line x1={C.x} y1={HAND_LABEL_Y - size} x2={C.x} y2={HAND_LABEL_Y + size} style={{ ...LINE, strokeWidth: 2.5 }} />
      <text
        x={C.x + 22}
        y={baseline}
        fontSize={size}
        letterSpacing={3}
        style={{ fill: "var(--table-secondary)", color: "var(--table-secondary)", transition: "opacity 0.4s", ...look("banker") }}
      >
        BANKER
      </text>
    </g>
  );
}

/** Where PLAYER | BANKER sit: halfway across the fan's end, where it meets the side of the table. */
const HAND_LABEL_Y = C.y + ((INNER + RING.seat[1]) / 2) * Math.sin(rad(180 - FROM));

/** The whole table, drawn to fit the box it's given (it keeps its shape). */
function TableSvg({
  seats,
  myIndex,
  idBase,
  onSpot,
  onSide,
  results,
  winner,
}: {
  seats: (BaccaratSeat | null)[];
  myIndex: number;
  idBase: string;
  onSpot?: BacSpotHandler;
  onSide?: BacSideHandler;
  /** Once the round's over: how each seat did, and which hand won. */
  results: (BacResult | null)[];
  winner: BacWinner | null;
}) {
  return (
    <svg viewBox={`0 0 ${VB.w} ${VB.h}`} className="block h-full w-full overflow-visible" aria-label="The Baccarat table">
      <defs>
        <radialGradient id={`${idBase}-felt`} cx="50%" cy="38%" r="70%">
          <stop offset="0%" stopColor="#1f7a47" />
          <stop offset="40%" stopColor="#17623a" />
          <stop offset="70%" stopColor="#0f4b2b" />
          <stop offset="100%" stopColor="#062a17" />
        </radialGradient>
      </defs>
      {/* The rail, then the felt inside it. */}
      <path d={FELT_PATH} fill={`url(#${idBase}-felt)`} stroke="#150d08" strokeWidth={14} strokeLinejoin="round" />
      <path d={FELT_PATH} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={2} transform="translate(0 1)" />
      <HandLabels winner={winner} />
      <FanLines />
      {Array.from({ length: BAC_RULES.seats }, (_, k) => (
        <SeatWedge
          key={k}
          k={k}
          seat={seats[k] ?? null}
          mine={k === myIndex}
          idBase={idBase}
          onSpot={k === myIndex ? onSpot : undefined}
          onSide={k === myIndex ? onSide : undefined}
          result={results[k]}
        />
      ))}
    </svg>
  );
}

/**
 * Your seat's wedge on its own, turned upright and big: on an upright phone the whole
 * table's too small to bet on, so your bets come up under it.
 */
function MyWedge({
  k,
  seat,
  idBase,
  onSpot,
  onSide,
  result,
}: {
  k: number;
  seat: BaccaratSeat;
  idBase: string;
  onSpot?: BacSpotHandler;
  onSide?: BacSideHandler;
  result: BacResult | null;
}) {
  const { a0, a1, mid, split } = wedge(k);
  const [inner, outer] = [INNER, RING.seat[1]];
  // Turned to point straight down, the wedge sits in this box.
  const half = outer * Math.sin(rad(SPAN / 2)) + 8;
  const top = C.y + inner * Math.cos(rad(SPAN / 2)) - 8;
  const bottom = C.y + outer + 6;
  return (
    <svg viewBox={`${f(C.x - half)} ${f(top)} ${f(2 * half)} ${f(bottom - top)}`} className="absolute inset-0 block h-full w-full" aria-label="Your bets">
      <g transform={`rotate(${f(90 - mid)} ${C.x} ${C.y})`}>
        <path d={ringPiece(inner, outer, a0, a1)} fill="#17623a" stroke="#150d08" strokeWidth={8} />
        {/* Its own lines, under the betting areas and chips. */}
        <g style={{ ...LINE, strokeWidth: 2.5, pointerEvents: "none" }}>
          <path d={ringPiece(inner, outer, a0, a1)} />
          {[...(STACKED ? [RING.bet[0]] : []), RING.banker[0], RING.player[0], RING.seat[0]].map((r) => (
            <path key={r} d={arcPath(r, a0, a1)} />
          ))}
          <Spoke {...splitSpoke} a={split} />
        </g>
        <SeatWedge k={k} seat={seat} mine idBase={`${idBase}-mine`} onSpot={onSpot} onSide={onSide} result={result} />
      </g>
    </svg>
  );
}

// ---------- The cards ----------

/** Where the two hands are dealt: right on top of PLAYER | BANKER, as at a real table (table units). */
const HANDS_H = 88;
const HANDS = { x: 230, y: HAND_LABEL_Y - HANDS_H / 2, w: 540, h: HANDS_H };

/** How far the deal has got: how many cards are up, in the order they're dealt (all of them once it's over). */
function cardsUp(view: BaccaratView | null, elapsedMs: number) {
  const coup = view?.coup;
  if (!coup) return 0;
  if (view.phase !== "dealing") return dealSequence(coup).length;
  return cardTimes(coup).filter((t) => elapsedMs >= t).length;
}

/** The cards of each hand that are up so far. */
function upCards(coup: BacCoup, up: number) {
  const seq = dealSequence(coup).slice(0, up);
  return {
    player: seq.filter(([h]) => h === "player").map(([, i]) => coup.player[i]!),
    banker: seq.filter(([h]) => h === "banker").map(([, i]) => coup.banker[i]!),
  };
}

/** A card's height for its width. */
const CARD_RATIO = 243 / 167;
/**
 * Each card's width, in hundredths of the hands' box width (cqw): on the table, and the
 * most that fits on its own (each half holds the total, a sideways card and two upright).
 */
const CARD_CQW = 10.5;
const CARD_CQW_MAX = 11;

/**
 * The two hands, across the box they're given: Player's cards on the left of the line,
 * Banker's on the right, with each hand's total on the outside. A third card is dealt
 * sideways on the outside, as casinos do (so you can see at a glance who drew), and the
 * first two stay put. `winner`: lit up once the round's over.
 */
function Hands({
  coup,
  up,
  winner,
  cardCqw = CARD_CQW,
}: {
  coup: BacCoup;
  up: number;
  winner: BacWinner | null;
  /** How big the cards are (see CARD_CQW). */
  cardCqw?: number;
}) {
  const cards = upCards(coup, up);
  const upright = (c: Card, i: number) => (
    <PlayingCard key={`${c.rank}${c.suit}${i}`} card={c} className="shrink-0" style={{ width: `${cardCqw}cqw` }} />
  );
  // Turned on its side: its box is as wide as a card is tall.
  const sideways = (c: Card) => (
    <div
      key={`${c.rank}${c.suit}3`}
      className="relative shrink-0"
      style={{ width: `${cardCqw * CARD_RATIO}cqw`, height: `${cardCqw}cqw` }}
    >
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rotate-90" style={{ width: `${cardCqw}cqw` }}>
        <PlayingCard card={c} className="w-full" />
      </div>
    </div>
  );
  const hand = (side: "player" | "banker") => {
    const list = cards[side];
    const won = winner === side || winner === "tie";
    const total = list.length > 0 && (
      <div
        key="total"
        className={`bj-plain grid size-[6cqw] shrink-0 place-items-center rounded-full font-bold tabular-nums shadow-md shadow-black/40 transition ${
          won && winner ? "bg-white text-black ring-2 ring-primary" : "bg-black/70 text-white"
        } text-[3.6cqw]`}
        title={`${side === "player" ? "Player" : "Banker"} has ${handTotal(list)}`}
      >
        {handTotal(list)}
      </div>
    );
    const firstTwo = list.slice(0, 2).map(upright);
    const third = list[2] ? sideways(list[2]) : null;
    // Out from the line: Player's run leftwards, Banker's rightwards.
    const row = side === "player" ? [total, third, ...firstTwo] : [...firstTwo, third, total];
    return (
      <div
        // Centred over the hand's name, as the boxes are on a real table.
        className={`flex w-1/2 items-center justify-center gap-[1.2cqw] ${side === "player" ? "pl-[2cqw]" : "pr-[2cqw]"}`}
      >
        {row}
      </div>
    );
  };
  return (
    <div className="@container flex h-full w-full items-center">
      {hand("player")}
      {hand("banker")}
    </div>
  );
}

/** The round's result in words, e.g. "Banker wins, 7 vs 5" (not "to": that reads as odds), and anything special about it. */
export function resultLine(coup: BacCoup): { text: string; extra: string | null } {
  const { winner, playerTotal: p, bankerTotal: b } = coup;
  const text =
    winner === "tie" ? `Tie at ${p}` : winner === "player" ? `Player wins, ${p} vs ${b}` : `Banker wins, ${b} vs ${p}`;
  const extra = coup.dragon7
    ? "Dragon 7! Banker bets push"
    : coup.panda8
      ? "Panda 8!"
      : coup.natural
        ? `Natural ${Math.max(p, b)}`
        : null;
  return { text, extra };
}

/** In the felt's top left corner: opens the scoreboard. */
function ScoreboardButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      className="absolute whitespace-nowrap rounded-full border border-[#d6a630]/80 bg-black/45 px-[max(8px,1.4cqw)] py-[max(3px,0.6cqw)] text-[max(11px,1.5cqw)] font-semibold tracking-wide text-[#f6d877] transition hover:bg-black/65"
      // As far in from the top of the felt as from its side.
      style={{ left: "5%", top: "8.5%" }}
      title="Open the scoreboard"
    >
      View board
    </button>
  );
}

/** The whole scoreboard in a 1000x800 window (✕, Esc or a click outside closes it). */
export function ScoreboardModal({ history, onClose }: { history: BacHand[]; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-3 backdrop-blur-sm" onClick={onClose}>
      <div
        className="relative"
        // 1000x800 where there's room, smaller (same shape) where there isn't.
        style={{ width: `min(1000px, 96vw, calc((100dvh - 1.5rem) * ${BOARD_RATIO}))` }}
        onClick={(e) => e.stopPropagation()}
      >
        <BaccaratBoard history={history} />
        <button
          onClick={onClose}
          className="bj-plain absolute right-2 top-2 grid size-9 place-items-center rounded-full bg-white/10 text-lg text-stone-200 hover:bg-white/20"
          aria-label="Close the scoreboard"
        >
          ✕
        </button>
      </div>
    </div>
  );
}

const pct = (n: number, of: number) => `${(n / of) * 100}%`;

/**
 * The Baccarat table: green felt, PLAYER | BANKER in the middle where the two hands are
 * dealt, and the seven seats' betting areas fanned out round the rail, with everyone's
 * chips on them. The cards are turned up one at a time on the deal's schedule.
 */
export default function BaccaratTable({
  snap,
  myUserId,
  compact = false,
  onSpot,
  onSide,
}: {
  snap: BaccaratSnapshot | null;
  myUserId?: number;
  /** The small preview on the room page. */
  compact?: boolean;
  /** Clicks on your betting areas (the play page passes this). */
  onSpot?: BacSpotHandler;
  /** The arrows by your side bet (the play page passes this). */
  onSide?: BacSideHandler;
}) {
  const idBase = useId().replace(/:/g, "");
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { remainingMs, elapsedMs } = useTableClock(snap);
  const [boardOpen, setBoardOpen] = useState(false);
  const closeBoard = useCallback(() => setBoardOpen(false), []);

  const view = snap?.view ?? null;
  const seats = view?.seats ?? Array<BaccaratSeat | null>(BAC_RULES.seats).fill(null);
  const myIndex = seats.findIndex((s) => !!s && s.userId === myUserId);
  const coup = view?.coup ?? null;
  const up = cardsUp(view, elapsedMs);
  const allUp = !!coup && up === dealSequence(coup).length;
  const done = view?.phase === "done";
  const results = done ? view!.results : seats.map(() => null);
  const winner = done && coup ? coup.winner : null;

  // What's going on, by the dealer.
  let status: string;
  let extra: string | null = null;
  if (!view) status = "Connecting…";
  else if (!seats.some(Boolean)) status = "No one's seated yet";
  else if (view.phase === "waiting")
    status = remainingMs != null ? `Place your bets · ${Math.ceil(remainingMs / 1000)}s` : "Place your bets";
  else if (coup && allUp) ({ text: status, extra } = resultLine(coup));
  else if (coup && up >= 4) {
    // The pause before a third card: say who's drawing.
    const [next] = dealSequence(coup)[up]!;
    status = `${next === "player" ? "Player" : "Banker"} draws a third card`;
  } else status = "Dealing…";

  // An upright phone: the table across the top, the cards and your own bets big underneath.
  const portrait = !compact && box.h > box.w * 1.1;
  const closeUp = portrait && myIndex >= 0;
  // The table keeps its shape, as big as fits.
  const ratio = VB.w / VB.h;
  const tableW = box.w ? Math.min(box.w, (closeUp ? box.h * 0.4 : box.h) * ratio) : 0;
  const tableH = tableW / ratio;
  // A small table has no room for the status by the dealer: it goes above the table.
  const statusOutside = tableW > 0 && tableW < 600 && !compact;
  const statusPill = (
    // One line, so it stays clear of the cards just under it.
    <p
      key={status}
      className={`animate-pop w-max max-w-full rounded-full bg-black/40 px-4 py-1 text-center font-semibold ${
        winner ? "text-white" : "text-secondary"
      } ${compact || statusOutside ? "text-xs" : "text-sm md:text-base"}`}
    >
      {status}
      {extra && <span className="font-bold text-primary"> · {extra}</span>}
    </p>
  );

  return (
    <div ref={boxRef} className="bj-table flex h-full w-full items-center justify-center" style={themeVars("baccarat")}>
      <div className="flex h-full w-full min-w-0 flex-col items-center justify-center gap-3">
      {statusOutside && statusPill}
      {tableW > 0 && (
        <div className="@container relative shrink-0" style={{ width: tableW, height: tableH }}>
          <TableSvg
            seats={seats}
            myIndex={myIndex}
            idBase={idBase}
            onSpot={onSpot}
            onSide={onSide}
            results={results}
            winner={winner}
          />
          {!compact && view && <ScoreboardButton onOpen={() => setBoardOpen(true)} />}
          {/* The two hands, in the bowl of the fan. */}
          {coup && (
            <div
              className="pointer-events-none absolute"
              style={{ left: pct(HANDS.x, VB.w), top: pct(HANDS.y, VB.h), width: pct(HANDS.w, VB.w), height: pct(HANDS.h, VB.h) }}
            >
              <Hands coup={coup} up={up} winner={winner} />
            </div>
          )}
          {/* The status, up by the dealer. */}
          {!statusOutside && (
            <div className="absolute left-1/2 -translate-x-1/2" style={{ top: `${(36 / VB.h) * 100}%` }}>
              {statusPill}
            </div>
          )}
          {done && !compact && <JackpotBanner bets={bacWonBets(seats, view!.results)} className="rounded-[3%]" />}
        </div>
      )}
      {closeUp && (
        <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1">
          {/* The cards again, big enough to read. */}
          {coup && (
            <div className="w-full max-w-md shrink-0">
              <Hands coup={coup} up={up} winner={winner} cardCqw={CARD_CQW_MAX} />
            </div>
          )}
          <p className="bj-plain text-xs uppercase tracking-[0.2em] text-stone-400">Your bets</p>
          {/* Takes whatever room is left (the wedge drawn inside it, so it can't push the rest off screen). */}
          <div className="relative min-h-0 w-full flex-1">
            <MyWedge
              k={myIndex}
              seat={seats[myIndex]!}
              idBase={idBase}
              onSpot={onSpot}
              onSide={onSide}
              result={results[myIndex] ?? null}
            />
          </div>
        </div>
      )}
      </div>
      {boardOpen && view && <ScoreboardModal history={view.history} onClose={closeBoard} />}
    </div>
  );
}
