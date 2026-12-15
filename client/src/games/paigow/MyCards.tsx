import { ACE_HIGH_PAYS, FORTUNE_PAYS, PG_BET_SPOTS, PG_RULES, PG_SPOT_NAMES, pgBetTotal, type PaiGowView, type PgResult } from "../../../../shared/paigow";

import { emitAck } from "../../realtime";
import { BettingBar, BEVEL_STYLE, BTN_TONE, GLOSS } from "../blackjack/BlackjackControls";
import type { CSSProperties } from "react";
import { usePhone } from "../../useMediaQuery";
import type { PgOutcome } from "../../../../shared/paigowHands";
import { useHandSettingContext, type HandSetting } from "./handSetting";
import { PgPlayingCard } from "./PgCards";

/** What happened to your bets, in words. */
function resultText(r: PgResult) {
  const parts = [mainText(r)];
  const a = r.aceHigh;
  if (a)
    parts.push(
      a.kind
        ? `Ace High won ${a.net.toLocaleString()} (${ACE_HIGH_PAYS[a.kind]} to 1)`
        : `Ace High lost ${a.bet.toLocaleString()}`,
    );
  const f = r.fortune;
  if (f)
    parts.push(
      f.kind
        ? `Fortune Bonus won ${f.net.toLocaleString()} (${FORTUNE_PAYS[f.kind].name}, ${FORTUNE_PAYS[f.kind].pays} to 1)`
        : `Fortune Bonus lost ${f.bet.toLocaleString()}`,
    );
  for (const e of r.envy) parts.push(`Envy won ${e.won.toLocaleString()} (${e.username}: ${FORTUNE_PAYS[e.kind].name})`);
  return parts.join(" · ");
}

function mainText(r: PgResult) {
  if (r.outcome === "surrender") return `You surrendered. You lost ${Math.abs(r.mainNet).toLocaleString()}`;
  if (r.acePush) return "Dealer has ace-high pai gow. Push";
  const hands = `High ${r.high ? "won" : "lost"}, low ${r.low ? "won" : "lost"}`;
  if (r.outcome === "win") return `You won ${r.mainNet.toLocaleString()} · ${hands}`;
  if (r.outcome === "lose") return `You lost ${Math.abs(r.mainNet).toLocaleString()} · ${hands}`;
  return `Push. Your bet is returned · ${hands}`;
}

/**
 * Your cards, big along the bottom of the screen while you set your hand. Click
 * cards to pick them (picked ones lift), then click your H or L box on the table,
 * or drag them there. Cards dragged back down here return to your hand. With 5 in
 * H and 2 in L, End turn. Ending without them gives the hand up (see TurnButtons).
 * Between rounds, it's where you ready up for the next deal.
 */
export default function MyCards({
  view,
  myUserId,
  onError,
  chip,
  onChip,
  onDropChip,
}: {
  view: PaiGowView | null;
  myUserId?: number;
  /** The chip selected for placing on the betting spots. */
  chip: number | null;
  onChip: (chip: number | null) => void;
  /** A chip dragged onto a betting spot. */
  onDropChip: (spot: string, chip: number) => void;
  onError: (msg: string) => void;
}) {
  const setting = useHandSettingContext();

  const k = view ? view.seats.findIndex((s) => !!s && s.userId === myUserId) : -1;
  const inRound = !!view && k >= 0 && view.inRound[k];

  const phone = usePhone();

  const send = async (event: string) => {
    const err = await emitAck(event);
    if (err) onError(err);
  };

  // Between rounds: bet (click a chip, then a spot on the table), then Deal.
  if (view?.phase === "waiting" && k >= 0) {
    const me = view.seats[k]!;
    return (
      <BettingBar
        chip={chip}
        onChip={onChip}
        onDropChip={onDropChip}
        total={pgBetTotal(me.bets)}
        lastTotal={pgBetTotal(me.lastBets)}
        lastBets={PG_BET_SPOTS.filter((b) => me.lastBets[b] > 0)
          .map((b) => `${PG_SPOT_NAMES[b]} ${me.lastBets[b].toLocaleString()}`)
          .join(", ")}
        mainBet={me.bets.main}
        minBet={PG_RULES.minBet}
        ready={me.ready}
        onClear={() => send("pg:clear")}
        onRepeat={() => send("pg:repeat")}
        onDeal={() => send("pg:ready")}
      />
    );
  }

  // The round's over: how your bet did.
  const result = view && k >= 0 && view.phase === "done" ? view.results[k] : null;
  if (result) {
    const tone = result.net > 0 ? "text-emerald-400" : result.net < 0 ? "text-red-400" : "text-stone-200";
    return <p className={`text-center text-base font-semibold sm:text-lg ${tone}`}>{resultText(result)}</p>;
  }

  if (setting?.surrendered) {
    return <p className="text-sm text-stone-300">You surrendered this hand.</p>;
  }

  if (!view || !setting || !inRound || (!setting.active && !setting.submitted)) {
    const note = !view
      ? ""
      : k >= 0 && !inRound && view.phase !== "waiting"
        ? "You'll be dealt in next round."
        : view.phase === "dealing"
          ? "Dealing…"
          : "Your cards come up here when they're dealt.";
    return <p className="text-sm text-stone-400">{note}</p>;
  }

  if (setting.submitted) {
    return (
      <p className="text-sm text-stone-300">
        <span className="text-emerald-300">✓</span> Hand set.{" "}
        {view.phase === "setting" ? "Waiting for the others…" : "Next deal coming up."}
      </p>
    );
  }

  const inHand = setting.cards.flatMap((_, i) => (setting.where[i] === null ? [i] : []));
  const note = turnNote(setting);

  return (
    <div
      className="@container relative flex w-full max-w-6xl flex-col items-center gap-1 rounded-xl px-2 data-drop-over:bg-white/5 sm:flex-row sm:justify-center sm:gap-0"
      data-drop="cards:hand"
      // How many cards are left to place: on wider screens the cards' room shrinks as
      // they go, the buttons following them in, till they're dead centre with none left.
      style={{ "--n": inHand.length } as CSSProperties}
    >
      {/* Balances the buttons (and the gap before them), in proportion to the cards left,
          so with all seven the cards are centred. */}
      <div
        aria-hidden
        className="hidden w-[calc((13rem+1.5rem)*var(--n)/7)] shrink-0 transition-[width] duration-300 sm:block"
      />

      {/* On a phone the buttons are up on the table (see PaiGowTable), and anything to say sits just above. */}
      {phone && note && (
        <p className={`absolute inset-x-2 top-0 -translate-y-[calc(100%+0.5rem)] rounded-full bg-black/70 px-3 py-1 text-center text-xs ${note.className}`}>
          {note.text}
        </p>
      )}

      {/* The cards still in your hand. On a phone they're all there is down here, overlapped
          a little more to be bigger, and their room stays all seven's width. Wider, it's
          just the cards left, with the buttons a gap after them. */}
      <div
        className="flex w-[calc(var(--cw)*(1+6*(1-var(--ov))))] shrink-0 transition-[width,margin] duration-300 sm:mr-[calc(1.5rem*min(var(--n),1))] sm:w-[calc(var(--cw)*(var(--n)*(1-var(--ov))+var(--ov)*min(var(--n),1)))] sm:justify-start min-h-[calc(var(--cw)*1.455+0.75rem)] sm:min-h-[calc(var(--cw)*1.455+0.75rem)] items-end justify-center py-1.5 sm:pb-0 sm:pt-3 [--cw:clamp(38px,min(100cqw/4.72,22vh),112px)] [--ov:0.38] sm:[--cw:clamp(38px,min((100cqw-256px)/5.92,15vh),112px)] sm:[--ov:0.18]"
        aria-label="Your cards"
      >
        {inHand.map((i, n) => {
          const picked = setting.selected.includes(i);
          return (
            <button
              key={i}
              data-pg-card={i}
              onPointerDown={(e) => setting.dragStart(i, e)}
              onClick={() => setting.toggle(i)}
              aria-pressed={picked}
              title={picked ? "Put it back" : "Pick this card"}
              className={`shrink-0 touch-none rounded-[7%] transition-transform duration-150 ${
                picked ? "-translate-y-3 ring-4 ring-primary" : "hover:-translate-y-1.5"
              }`}
              style={{ marginLeft: n ? "calc(var(--cw) * -1 * var(--ov))" : 0 }}
            >
              <PgPlayingCard card={setting.cards[i]} />
            </button>
          );
        })}
        {inHand.length === 0 && <p className="self-center text-sm sm:hidden text-stone-400">All your cards are placed.</p>}
      </div>

      {!phone && <TurnButtons setting={setting} />}
    </div>
  );
}

const OUTCOME_SCORE: Record<PgOutcome, number> = { win: 2, push: 1, lose: 0 };
const OUTCOME_VERB: Record<PgOutcome, string> = { win: "wins", push: "pushes", lose: "loses" };

/**
 * What ending your turn now would do. Ending without a full, legal hand gives the
 * hand up (surrenders it). Either way, when there's a better result to be had, it
 * asks first (`warning`): a second click goes ahead.
 */
function endPlan(setting: HandSetting): { action: "end" | "surrender"; warning: string | null } {
  if (setting.aceHigh) return { action: "end", warning: null };
  const best = setting.best;
  const better = best ? `Press ? to see how.` : "";
  if (setting.outcome) {
    const worse = best && OUTCOME_SCORE[best.outcome] > OUTCOME_SCORE[setting.outcome];
    return {
      action: "end",
      warning: worse ? `This hand ${OUTCOME_VERB[setting.outcome]}, but it can ${best.outcome}! ${better}` : null,
    };
  }
  const why = setting.foul ? "Foul: your high hand has to beat your low hand. " : "";
  if (!setting.dealer) return { action: "surrender", warning: `${why}Ending now surrenders your hand.` };
  if (setting.foul || (best && best.outcome !== "lose"))
    return {
      action: "surrender",
      warning: `${why}Ending now surrenders your hand${best && best.outcome !== "lose" ? `, but it can ${best.outcome}! ${better}` : "."}`,
    };
  return { action: "surrender", warning: null };
}

/** A line by the buttons, when something needs saying. */
function turnNote(setting: HandSetting) {
  const plan = endPlan(setting);
  return setting.aceHigh
    ? { text: "Ace high: you push", className: "font-semibold text-amber-300" }
    : setting.confirming && plan.warning
      ? { text: plan.warning, className: "font-semibold text-amber-300" }
      : setting.foul
        ? { text: "Foul: your high hand has to beat your low hand", className: "font-semibold text-red-300" }
        : null;
}

/**
 * End turn and the hint. Ending without a full, legal hand surrenders it (losing
 * half the bet), and anything that'd do worse than it could asks first. On a phone
 * (`row`) they're up on the table above your hand.
 */
export function TurnButtons({ setting, row = false }: { setting: HandSetting; row?: boolean }) {
  const note = turnNote(setting);
  const plan = endPlan(setting);
  const { confirming, setConfirming } = setting;
  const asking = confirming && !!plan.warning;
  const go = () => (plan.action === "surrender" ? setting.surrender() : setting.endTurn());
  const surrendering = plan.action === "surrender";
  const label = asking ? (surrendering ? "Surrender" : "End anyway") : "End turn";
  const lose = `${Math.round(PG_RULES.surrenderLoss * 100)}% of your bet`;

  const endTurn = (
    <button
      onClick={() => (plan.warning && !confirming ? setConfirming(true) : go())}
      onBlur={() => setConfirming(false)}
      disabled={!setting.active}
      style={BEVEL_STYLE}
      className={`${GLOSS} ${asking && surrendering ? BTN_TONE.red : BTN_TONE.gold} whitespace-nowrap ${row ? "w-32 py-2 text-sm" : "flex-1 py-2.5 text-base"}`}
      title={
        setting.aceHigh
          ? "You push: no need to set your hand"
          : surrendering
            ? `Give up this hand, losing ${lose} (put 5 cards in H and 2 in L to play it)`
            : "Lock in your hands"
      }
    >
      {label}
    </button>
  );
  const hint = (
    <button
      onClick={setting.playBest}
      disabled={!setting.best}
      aria-label="Hint"
      title={setting.best ? "Set your cards the best way to play them against the dealer's hand" : "Once the dealer lays out their hand"}
      style={BEVEL_STYLE}
      className={`${GLOSS} ${BTN_TONE.blue} shrink-0 ${row ? "w-11 py-2 text-base" : "w-12 text-xl"}`}
    >
      ?
    </button>
  );

  if (row) {
    return (
      <div className="flex gap-2">
        {endTurn}
        {hint}
      </div>
    );
  }
  return (
    <div className="flex shrink-0 items-center gap-3 sm:w-52 sm:flex-col sm:gap-2">
      <div className="relative flex w-52 shrink-0 gap-2">
        {/* Sits above the buttons without moving them. */}
        {note && (
          <p className={`text-center text-xs sm:absolute sm:inset-x-0 sm:bottom-full sm:mb-1 ${note.className}`}>{note.text}</p>
        )}
        {endTurn}
        {hint}
      </div>
    </div>
  );
}
