import { jackpots, type WonBet } from "../../../shared/wins";

/**
 * "NAME JACKPOT" and the amount, over the table, for every bet won at 30 to 1 or
 * better this round (shared/wins.ts). Any game can show it with its settled bets.
 */
export default function JackpotBanner({ bets, className = "" }: { bets: WonBet[]; className?: string }) {
  const list = jackpots(bets);
  if (!list.length) return null;
  return (
    <div
      className={`pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-4 bg-black/65 ${className}`}
      role="status"
    >
      {list.map((j) => (
        <div key={j.userId} className="animate-pop text-center">
          <div className="font-display text-[clamp(1.6rem,6vw,4rem)] font-black uppercase leading-none tracking-wide text-gold-300 [text-shadow:0_0_18px_rgba(250,204,21,0.75),0_3px_0_rgba(0,0,0,0.6)]">
            {j.username} Jackpot
          </div>
          <div className="mt-2 font-display text-[clamp(1.2rem,4vw,2.6rem)] font-bold tabular-nums text-white [text-shadow:0_2px_6px_rgba(0,0,0,0.8)]">
            +{j.won.toLocaleString()}
          </div>
        </div>
      ))}
    </div>
  );
}
