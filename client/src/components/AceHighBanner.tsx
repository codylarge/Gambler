/** "Ace High", over the whole Pai Gow table, when the dealer turns one up (in the jackpots' style). */
export default function AceHighBanner() {
  return (
    <div
      className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/65"
      role="status"
    >
      <div className="animate-pop text-center">
        <div className="font-display text-[clamp(2rem,7vw,5rem)] font-black uppercase leading-none tracking-wide text-gold-300 [text-shadow:0_0_18px_rgba(250,204,21,0.75),0_3px_0_rgba(0,0,0,0.6)]">
          Ace High
        </div>
        <div className="mt-2 font-display text-[clamp(1.1rem,3vw,2rem)] font-bold text-white [text-shadow:0_2px_6px_rgba(0,0,0,0.8)]">
          All hands push
        </div>
      </div>
    </div>
  );
}
