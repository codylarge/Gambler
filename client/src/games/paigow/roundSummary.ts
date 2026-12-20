import { ACE_HIGH_PAYS, envyTotal, FORTUNE_PAYS, pgWonBets, type PaiGowView } from "../../../../shared/paigow";
import { jackpots } from "../../../../shared/wins";
import type { SummaryLine } from "../../components/RoundSummary";

/** Your round at Pai Gow, for the round summary (null until it's over, or if you weren't in it). */
export function paiGowSummary(view: PaiGowView | null, myUserId?: number) {
  if (view?.phase !== "done") return null;
  const k = view.seats.findIndex((s) => !!s && s.userId === myUserId);
  const r = k >= 0 ? view.results[k] : null;
  if (!r) return null;
  // Only a push needs saying which hand won (winning or losing the main bet takes both).
  const hands = r.outcome === "push" && r.high != null ? `${r.high ? "High" : "Low"} won, ${r.high ? "low" : "high"} lost` : undefined;
  const lines: SummaryLine[] = [
    {
      label: "Main bet",
      net: r.mainNet,
      note: r.outcome === "surrender" ? "Surrendered" : r.acePush ? "Dealer ace high" : hands,
      zero: "Push",
    },
  ];
  const a = r.aceHigh;
  if (a) lines.push({ label: "Ace High", net: a.net, note: a.kind ? `${ACE_HIGH_PAYS[a.kind]} to 1` : undefined });
  const f = r.fortune;
  if (f)
    lines.push({
      label: "Fortune Bonus",
      net: f.net,
      note: f.kind ? `${FORTUNE_PAYS[f.kind].name}, ${FORTUNE_PAYS[f.kind].pays} to 1` : undefined,
    });
  if (r.envy.length)
    lines.push({
      label: "Envy",
      net: envyTotal(r),
      note: r.envy.map((e) => `${e.username}: ${FORTUNE_PAYS[e.kind].name}`).join(", "),
    });
  return {
    key: view.round,
    lines,
    total: r.net,
    jackpot: jackpots(pgWonBets(view.seats, view.results)).length > 0,
  };
}
