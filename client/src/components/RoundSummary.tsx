import { useEffect, useState } from "react";
import { formatNet, netColor } from "../format";

/** One line of the summary: a bet and what it did (net), with a note on why if there's room. */
export interface SummaryLine {
  label: string;
  net: number;
  /** e.g. "Four of a kind, 25 to 1". */
  note?: string;
  /** What to say instead of 0, e.g. "Push" or "Returned". */
  zero?: string;
}

/** How long it waits, when there's a jackpot this round, so the jackpot has the screen first. */
const AFTER_JACKPOT_MS = 3_000;

/**
 * The end of a round, for every game: what each of your bets did and the total, on a
 * band right across the middle of the screen (black, see-through, edged in the table's
 * colour), the text centred. Shows for the round `roundKey` while `lines` is given;
 * click it to put it away early.
 */
export default function RoundSummary({
  roundKey,
  lines,
  total,
  jackpot = false,
}: {
  /** Changes each round, so a new round shows again after one was put away. */
  roundKey: string | number;
  /** Null: nothing to show (the round isn't over, or you weren't in it). */
  lines: SummaryLine[] | null;
  total: number;
  /** Someone hit a jackpot: its banner goes first. */
  jackpot?: boolean;
}) {
  const [closed, setClosed] = useState<string | number | null>(null);
  const [waited, setWaited] = useState<string | number | null>(null);
  const shown = !!lines && closed !== roundKey;
  useEffect(() => {
    if (!shown || !jackpot) return;
    const id = setTimeout(() => setWaited(roundKey), AFTER_JACKPOT_MS);
    return () => clearTimeout(id);
  }, [shown, jackpot, roundKey]);
  if (!shown || (jackpot && waited !== roundKey)) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-1/2 z-40 -translate-y-1/2">
      <div
        role="status"
        onClick={() => setClosed(roundKey)}
        title="Click to close"
        className="animate-pop bj-plain pointer-events-auto cursor-pointer border-y-2 border-primary bg-black/80 px-4 py-4 shadow-[0_0_40px_rgba(0,0,0,0.6)] backdrop-blur-[2px] sm:py-5"
      >
        <div className="mx-auto grid w-max max-w-full grid-cols-[auto_auto] items-baseline gap-x-8 gap-y-1.5 text-base sm:text-lg">
          {lines.map((l) => (
            <Row key={l.label} label={l.label} note={l.note} net={l.net} zero={l.zero} />
          ))}
          <div className="col-span-2 my-1 h-px bg-white/20" />
          <Row label="Total" net={total} zero="Even" strong />
        </div>
      </div>
    </div>
  );
}

function Row({ label, note, net, zero = "0", strong = false }: Omit<SummaryLine, "zero"> & { zero?: string; strong?: boolean }) {
  return (
    <>
      <div className={strong ? "font-bold text-white" : "text-stone-200"}>
        {label}
        {note && <span className="block text-sm font-normal text-stone-400 sm:ml-2 sm:inline">{note}</span>}
      </div>
      <div className={`text-right font-bold tabular-nums ${strong ? "text-xl sm:text-2xl" : ""} ${netColor(net)}`}>
        {net === 0 ? zero : formatNet(net)}
      </div>
    </>
  );
}
