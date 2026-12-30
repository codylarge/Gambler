import { useEffect, type ReactNode } from "react";
import { BAC_PAYS, BAC_RULES, BAC_SIDE_BET_INFO, BANKER_DRAWS_AGAINST } from "../../../../shared/baccarat";

/**
 * How to play, for someone who's never played: opened from the ? by Leave table. Click
 * outside it, the ×, or press Esc to close.
 */
export default function BaccaratRules({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-3 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-label="How to play Baccarat"
        onClick={(e) => e.stopPropagation()}
        className="bj-plain relative max-h-full w-full max-w-2xl select-text overflow-y-auto rounded-2xl border border-primary/30 bg-[#0c2416] p-5 text-sm leading-relaxed text-stone-200 shadow-2xl shadow-black/60 sm:p-7 sm:text-[15px]"
      >
        <button
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-3 text-2xl text-stone-500 hover:text-stone-200"
        >
          ×
        </button>
        <h2 className="font-display text-2xl font-bold text-primary">How to play Baccarat</h2>
        <p className="mt-1 text-stone-400">No decisions to make: you just pick a side. The cards do the rest.</p>

        <Section title="1. Pick a side">
          <p>
            Two hands are dealt: one called <B>Player</B> and one called <B>Banker</B>. They're just names: you aren't the
            Player and the house isn't the Banker. Bet on whichever hand you think will end up <B>closer to 9</B>, or bet
            that they'll <B>tie</B>. You can bet on more than one.
          </p>
        </Section>

        <Section title="2. What the cards are worth">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Ace = <B>1</B>, 2 to 9 = <B>face value</B>, 10, J, Q, K = <B>0</B>.
            </li>
            <li>
              Add them up and <B>only keep the last digit</B>: 7 + 8 = 15, which counts as <B>5</B>. So a hand is always
              worth 0 to 9.
            </li>
          </ul>
        </Section>

        <Section title="3. The deal">
          <p>
            Each hand gets two cards. If either hand has <B>8 or 9</B> with those two, that's a <B>natural</B>: nobody
            draws, and the higher hand wins. Otherwise, each hand might get one more card, following fixed rules:
          </p>
          <h4 className="mt-3 font-semibold text-tertiary">Player goes first</h4>
          <Table
            head={["Player's total", "Player…"]}
            rows={[
              ["0 to 5", <Draw key="d" />],
              ["6 or 7", <Stand key="s" />],
            ]}
          />
          <h4 className="mt-4 font-semibold text-secondary">Then Banker</h4>
          <p>
            If Player <B>stood</B> (kept two cards), Banker plays the same way: draws on 0 to 5, stands on 6 or 7.
          </p>
          <p className="mt-2">
            If Player <B>drew</B> a third card, Banker's move depends on its own total and on what Player's third card
            was:
          </p>
          <Table
            head={["Banker's total", "Draws if Player's 3rd card is", "Stands if it's"]}
            rows={BANKER_DRAWS_AGAINST.map((r) => [r.total, r.draws, r.stands])}
          />
          <p className="mt-2 text-stone-400">
            You never have to remember this: the dealer does it all. It's here so you can follow along.
          </p>
        </Section>

        <Section title="4. What it pays">
          <Table
            head={["Bet", "Wins when", "Pays"]}
            rows={[
              ["Player", "Player's hand is higher", `${BAC_PAYS.player} to 1`],
              [
                "Banker",
                <>
                  Banker's hand is higher. <span className="text-amber-300">Except:</span> if Banker wins with{" "}
                  <B>three cards totalling 7</B>, Banker bets push (you get your bet back)
                </>,
                `${BAC_PAYS.banker} to 1`,
              ],
              ["Tie", "Both hands have the same total", `${BAC_PAYS.tie} to 1`],
              [BAC_SIDE_BET_INFO.dragon.name, BAC_SIDE_BET_INFO.dragon.wins, `${BAC_PAYS.dragon} to 1`],
              [BAC_SIDE_BET_INFO.panda.name, BAC_SIDE_BET_INFO.panda.wins, `${BAC_PAYS.panda} to 1`],
            ]}
          />
          <p className="mt-2">
            On a <B>tie</B>, Player and Banker bets push: they're returned, not lost. "Pays 8 to 1" means a 10 bet wins 80
            (and you keep your 10).
          </p>
          <p className="mt-2 text-stone-400">
            This is <B>no-commission</B> baccarat: at many casinos a Banker win only pays 95% (a 5% commission). Here it
            pays in full, and the one Banker push makes up for it.
          </p>
        </Section>

        <Section title="5. Playing at this table">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Pick a chip at the bottom, then click a bet on <B>your seat</B> (the lit-up one with your name). Click again to
              add more. Right-click a bet to take the last chip back, or press <B>Clear</B>.
            </li>
            <li>
              The box next to TIE is the side bet. Use the <B>◀ ▶ arrows</B> to switch it between{" "}
              {BAC_SIDE_BET_INFO.dragon.name} and {BAC_SIDE_BET_INFO.panda.name}. A side bet needs a Player, Banker or Tie bet
              too.
            </li>
            <li>
              The bets on Player, Banker and Tie together must be at least <B>{BAC_RULES.minBet}</B>. Press <B>Deal</B> when
              you're ready. With others at the table, the cards go out when everyone's ready, or when the timer runs out.
            </li>
            <li>
              <B>Repeat</B> puts last round's bets back and deals.
            </li>
            <li>
              The <B>scoreboard</B> at the top left of the table shows every hand since the shoe was shuffled
              (click it for the full board): <span className="text-red-400">red</span> Banker,{" "}
              <span className="text-blue-400">blue</span> Player, <span className="text-emerald-400">green</span> Tie,
              with a <span className="text-yellow-300">yellow</span> dot inside for a natural. On the big road a streak
              runs down one column, and a new column starts each time the other side wins.
            </li>
          </ul>
        </Section>

        <Section title="Good to know">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Banker wins a little more often than Player (about 46% of hands against 45%; ties are about 9%), because Banker
              acts second.
            </li>
            <li>
              House edge, lower is better for you: <B>Banker 1.0%</B>, <B>Player 1.2%</B>, Dragon 7 7.6%, Panda 8 10.2%, Tie
              14.4%. Player and Banker are the best bets in the casino; Tie and the side bets are long shots.
            </li>
            <li>
              Every hand is independent. The scoreboard is fun to watch, but streaks don't predict the next result.
            </li>
          </ul>
        </Section>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-5">
      <h3 className="mb-1.5 font-display text-lg font-bold text-stone-100">{title}</h3>
      {children}
    </section>
  );
}

const B = ({ children }: { children: ReactNode }) => <strong className="font-semibold text-white">{children}</strong>;
const Draw = () => <span className="font-semibold text-emerald-400">Draws a third card</span>;
const Stand = () => <span className="font-semibold text-amber-300">Stands</span>;

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="mt-2 overflow-x-auto rounded-lg border border-white/10">
      <table className="w-full border-collapse text-left">
        <thead className="bg-white/5 text-xs uppercase tracking-wider text-stone-400">
          <tr>
            {head.map((h) => (
              <th key={h} className="px-3 py-2 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-white/10 align-top">
              {r.map((cell, j) => (
                <td key={j} className={`px-3 py-1.5 ${j === 0 ? "whitespace-nowrap font-semibold text-stone-100" : ""}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
