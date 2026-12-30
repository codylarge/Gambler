import { BAC_PAYS, BAC_SIDE_BET_INFO, bacWonBets, type BaccaratView } from "../../../../shared/baccarat";
import { jackpots } from "../../../../shared/wins";
import type { SummaryLine } from "../../components/RoundSummary";

/** Your round at Baccarat, for the round summary (null until it's over, or if you weren't in it). */
export function baccaratSummary(view: BaccaratView | null, myUserId?: number) {
  if (view?.phase !== "done" || !view.coup) return null;
  const k = view.seats.findIndex((s) => !!s && s.userId === myUserId);
  const r = k >= 0 ? view.results[k] : null;
  if (!r) return null;
  const tie = view.coup.winner === "tie";
  const lines: SummaryLine[] = [];
  if (r.player) lines.push({ label: "Player", net: r.player.net, zero: "Push", note: tie ? "Tie" : undefined });
  if (r.banker)
    lines.push({
      label: "Banker",
      net: r.banker.net,
      zero: "Push",
      note: tie ? "Tie" : view.coup.dragon7 ? "Banker won with a three-card 7" : undefined,
    });
  if (r.tie) lines.push({ label: "Tie", net: r.tie.net, note: tie ? `${BAC_PAYS.tie} to 1` : undefined });
  if (r.side) {
    const info = BAC_SIDE_BET_INFO[r.side.kind];
    lines.push({ label: info.name, net: r.side.net, note: r.side.net > 0 ? `${BAC_PAYS[r.side.kind]} to 1` : undefined });
  }
  return {
    key: view.round,
    lines,
    total: r.net,
    jackpot: jackpots(bacWonBets(view.seats, view.results)).length > 0,
  };
}
