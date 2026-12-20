import { BJ_VARIANTS, wonBets, type BlackjackView } from "../../../../shared/blackjack";
import { jackpots } from "../../../../shared/wins";
import type { SummaryLine } from "../../components/RoundSummary";
import { SPOT_INFO } from "./BlackjackTable";

/** Worth a note by the main bet (won, lost or pushed shows in the amount already). */
const RESULT_NOTES: Partial<Record<string, string>> = { blackjack: "Blackjack", bust: "Bust" };

/** Your round at a blackjack table, for the round summary (null until it's settled, or if you sat out). */
export function blackjackSummary(view: BlackjackView, myUserId?: number) {
  const seat = view.seats.find((s) => s?.userId === myUserId);
  if (view.phase !== "settled" || !seat || seat.roundNet == null || !seat.hands.length) return null;
  const hands = seat.hands;
  const lines: SummaryLine[] = [
    {
      label: "Main bet",
      net: hands.reduce((sum, h) => sum + h.net, 0),
      note: hands.length > 1 ? `${hands.length} hands` : hands[0].result ? RESULT_NOTES[hands[0].result] : undefined,
      zero: "Push",
    },
  ];
  for (const side of BJ_VARIANTS[view.variant].sideBets) {
    const b = seat.sides[side];
    if (b.bet > 0) lines.push({ label: SPOT_INFO[side].label, net: b.net ?? 0, note: b.hand, zero: "Returned" });
  }
  if (seat.insurance?.bet) lines.push({ label: "Insurance", net: seat.insurance.net ?? 0 });
  return {
    // The dealer's cards tell one round from the next.
    key: view.dealer.map((c) => (c ? c.rank + c.suit : "?")).join(),
    lines,
    total: seat.roundNet,
    jackpot: jackpots(wonBets(view.seats)).length > 0,
  };
}
