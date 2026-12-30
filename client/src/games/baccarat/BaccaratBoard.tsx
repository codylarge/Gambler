import { useId } from "react";
import {
  BAC_SIDE_BET_INFO,
  ROAD_ROWS,
  beadPlate,
  bigRoad,
  roadStats,
  type BacHand,
  type RoadCell,
} from "../../../../shared/baccarat";

// The scoreboard screen casinos put by a baccarat table: black, the name across the
// top; the bead plate (every round in order) and the tallies; and the big road (each
// streak down a column of its own) right across the bottom. One SVG, so it scales to
// whatever room it's given. Laid out in its own units.

const PAD = 10;
const CELL = 20;
const GRID_H = ROAD_ROWS * CELL;
type Rect = { x: number; y: number; w: number; h: number };
type Layout = { W: number; H: number; bead: Rect & { cols: number }; key: Rect; road: Rect & { cols: number } };

/**
 * As at the casino: the bead plate and the tallies side by side over the big road.
 * Shaped 5:4 (it opens in a 1000x800 window), so the grids keep only their newest columns.
 */
const LAYOUT: Layout = (() => {
  const W = 400;
  const beadCols = 7;
  const keyX = PAD + beadCols * CELL + 10;
  const road = { x: PAD, y: 58 + GRID_H + 12, w: W - 2 * PAD, h: GRID_H, cols: (W - 2 * PAD) / CELL };
  return {
    W,
    H: road.y + GRID_H + PAD,
    bead: { x: PAD, y: 58, w: beadCols * CELL, h: GRID_H, cols: beadCols },
    key: { x: keyX, y: 58, w: W - PAD - keyX, h: GRID_H },
    road,
  };
})();

/** The colours: as on the casino boards. */
const COLOR = { banker: "#c81e28", player: "#2347b8", tie: "#2b9338", natural: "#ffd21f" } as const;
/** The blackjack table's lettering (see index.css), so the board matches the tables. */
const TABLE_FONT = "'GM Hightop', Inter, system-ui, sans-serif";
/** The board itself: deep maroon behind white grids in gold frames, the tallies on gold. */
const BOARD = {
  backTop: "#3b0c0e",
  backBottom: "#140304",
  paperTop: "#ffffff",
  paperBottom: "#f1f1f1",
  frame: "#d6a630",
  line: "#cfcfcf",
  goldLight: "#f6d877",
  gold: "#d9a634",
  goldDark: "#9c6a1c",
  ink: "#4a2a08",
} as const;

/** The gradients every board uses: the paper, the maroon back and the gold. */
function Defs({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={`${id}-paper`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={BOARD.paperTop} />
        <stop offset="100%" stopColor={BOARD.paperBottom} />
      </linearGradient>
      <radialGradient id={`${id}-back`} cx="0.5" cy="0" r="1.1">
        <stop offset="0%" stopColor={BOARD.backTop} />
        <stop offset="100%" stopColor={BOARD.backBottom} />
      </radialGradient>
      <linearGradient id={`${id}-gold`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={BOARD.goldLight} />
        <stop offset="55%" stopColor={BOARD.gold} />
        <stop offset="100%" stopColor={BOARD.goldDark} />
      </linearGradient>
      {/* Round pictures for the Panda 8 and Dragon 7 cells. */}
      <clipPath id={`${id}-round`} clipPathUnits="objectBoundingBox">
        <circle cx={0.5} cy={0.5} r={0.5} />
      </clipPath>
    </defs>
  );
}

/** The whole board: `history` is every round since the shuffle, oldest first. */
export default function BaccaratBoard({ history }: { history: BacHand[] }) {
  const id = useId().replace(/:/g, "");
  const stats = roadStats(history);
  const { W, H, bead, key, road } = LAYOUT;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="Scoreboard">
      <Defs id={id} />
      <rect width={W} height={H} rx={8} fill={`url(#${id}-back)`} />
      <text
        x={PAD + 14}
        y={40}
        fontSize={27}
        letterSpacing={13}
        fill={`url(#${id}-gold)`}
        style={{ fontFamily: "Baccarat, 'GM Hightop', serif" }}
      >
        BACCARAT
      </text>
      {/* 百家樂: baccarat in Chinese, as on the boards in the casinos. */}
      <text
        x={262}
        y={40}
        fontSize={26}
        letterSpacing={4}
        fill={`url(#${id}-gold)`}
        style={{ fontFamily: "'Noto Serif TC', 'PMingLiU', 'MingLiU', 'Songti TC', 'SimSun', serif", fontWeight: 700 }}
        lang="zh-Hant"
      >
        百家樂
      </text>

      <Grid x={bead.x} y={bead.y} cols={bead.cols} paper={`url(#${id}-paper)`} />
      <Cells cells={latest(beadPlate(history), bead.cols)} x={bead.x} y={bead.y} clip={`url(#${id}-round)`} />

      <Key stats={stats} clip={`url(#${id}-round)`} box={key} gold={`url(#${id}-gold)`} />

      <Grid x={road.x} y={road.y} cols={road.cols} paper={`url(#${id}-paper)`} />
      <Cells cells={latest(bigRoad(history), road.cols)} x={road.x} y={road.y} clip={`url(#${id}-round)`} />
    </svg>
  );
}

/** The full board's shape, width over height. */
export const BOARD_RATIO = LAYOUT.W / LAYOUT.H;

/** Only the newest `cols` columns fit: the older ones scroll off the left, renumbered from 0. */
function latest(cells: RoadCell[], cols: number) {
  const last = cells.reduce((m, c) => Math.max(m, c.col), -1);
  const from = Math.max(0, last + 1 - cols);
  return cells.filter((c) => c.col >= from).map((c) => ({ ...c, col: c.col - from }));
}

/** A grid of six rows, on the board's yellow paper. */
function Grid({ x, y, cols, paper }: { x: number; y: number; cols: number; paper: string }) {
  const w = cols * CELL;
  return (
    <g>
      <rect x={x} y={y} width={w} height={GRID_H} fill={paper} stroke={BOARD.frame} strokeWidth={2.5} />
      <g stroke={BOARD.line} strokeWidth={0.6}>
        {Array.from({ length: cols - 1 }, (_, i) => (
          <line key={`c${i}`} x1={x + (i + 1) * CELL} y1={y} x2={x + (i + 1) * CELL} y2={y + GRID_H} />
        ))}
        {Array.from({ length: ROAD_ROWS - 1 }, (_, i) => (
          <line key={`r${i}`} x1={x} y1={y + (i + 1) * CELL} x2={x + w} y2={y + (i + 1) * CELL} />
        ))}
      </g>
    </g>
  );
}

/** The rounds on a grid. The newest gets a white ring. */
function Cells({ cells, x, y, clip }: { cells: RoadCell[]; x: number; y: number; clip: string }) {
  return (
    <g>
      {cells.map((c, i) => (
        <Bead
          key={i}
          hand={c.hand}
          cx={x + c.col * CELL + CELL / 2}
          cy={y + c.row * CELL + CELL / 2}
          clip={clip}
          newest={i === cells.length - 1}
        />
      ))}
    </g>
  );
}

/**
 * One round: a circle in the winner's colour (green for a tie), with a yellow dot in
 * the middle for a natural. A Panda 8 or Dragon 7 shows its picture instead, ringed in
 * the winner's colour.
 */
function Bead({ hand, cx, cy, clip, newest, r = CELL * 0.42 }: { hand: BacHand; cx: number; cy: number; clip: string; newest?: boolean; r?: number }) {
  const color = COLOR[hand.winner];
  const art = hand.panda8 ? BAC_SIDE_BET_INFO.panda.art : hand.dragon7 ? BAC_SIDE_BET_INFO.dragon.art : null;
  return (
    <g>
      {art ? (
        <>
          <circle cx={cx} cy={cy} r={r} fill={hand.panda8 ? "#ffffff" : "#2a1208"} />
          <image href={art} x={cx - r} y={cy - r} width={2 * r} height={2 * r} clipPath={clip} />
          <circle cx={cx} cy={cy} r={r} fill="none" stroke={color} strokeWidth={r * 0.22} />
        </>
      ) : (
        <>
          <circle cx={cx} cy={cy} r={r} fill={color} stroke="rgba(0,0,0,0.25)" strokeWidth={0.8} />
          {hand.natural && <circle cx={cx} cy={cy} r={r * 0.46} fill={COLOR.natural} />}
        </>
      )}
      {newest && <circle cx={cx} cy={cy} r={r + 1.6} fill="none" stroke="#1c1c1c" strokeWidth={1.4} />}
    </g>
  );
}

/** The tallies, in a gold-edged box: hands, Banker, Player, naturals and ties, and the Panda 8s and Dragon 7s. */
function Key({ stats, clip, box: KEY, gold }: { stats: ReturnType<typeof roadStats>; clip: string; box: Rect; gold: string }) {
  const rows: [string, number, string | null][] = [
    ["HANDS", stats.hands, null],
    ["BANKER", stats.banker, COLOR.banker],
    ["PLAYER", stats.player, COLOR.player],
    ["NATURAL", stats.natural, COLOR.natural],
    ["TIE", stats.tie, COLOR.tie],
  ];
  const lineH = (KEY.h - 16) / rows.length;
  const text = { fontFamily: TABLE_FONT, fill: BOARD.ink, fontWeight: 700 };
  // The two side bets' pictures, ringed, with how often they've hit under them.
  const badge = (i: number, hand: BacHand, count: number, ring: string) => {
    const cx = KEY.x + KEY.w - 72 + i * 44;
    const cy = KEY.y + KEY.h / 2 - 8;
    return (
      <g key={i}>
        <Bead hand={hand} cx={cx} cy={cy} clip={clip} r={18} />
        <circle cx={cx} cy={cy} r={19} fill="none" stroke={ring} strokeWidth={2.5} />
        <text x={cx} y={cy + 38} fontSize={15} textAnchor="middle" style={text}>
          {count}
        </text>
      </g>
    );
  };
  return (
    <g>
      <rect x={KEY.x} y={KEY.y} width={KEY.w} height={KEY.h} fill={gold} stroke={BOARD.goldLight} strokeWidth={2} />
      {rows.map(([label, n, color], i) => {
        const y = KEY.y + 8 + lineH * (i + 0.5);
        return (
          <g key={label}>
            {color && <circle cx={KEY.x + 18} cy={y} r={6.5} fill={color} />}
            <text x={KEY.x + 32} y={y} dy="0.35em" fontSize={14} style={text}>
              {label}
            </text>
            <text x={KEY.x + 126} y={y} dy="0.35em" fontSize={14} textAnchor="end" style={text}>
              {n}
            </text>
          </g>
        );
      })}
      {badge(0, { winner: "player", natural: false, dragon7: false, panda8: true }, stats.panda8, COLOR.player)}
      {badge(1, { winner: "banker", natural: false, dragon7: true, panda8: false }, stats.dragon7, COLOR.banker)}
    </g>
  );
}
