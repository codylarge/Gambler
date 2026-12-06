// Print the basic strategy chart the hints use:  npx tsx test/print-chart.ts  (from server/)
import { chartCell } from "../../shared/strategy.js";
import type { Card } from "../../shared/blackjack.js";
const c = (r: string): Card => ({ rank: r as Card["rank"], suit: "clubs" });
const UPS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "A"];
console.log("       " + UPS.map((u) => u.padStart(2)).join(" "));
const row = (l: string, a: string, b: string) => console.log(l.padEnd(7) + UPS.map((u) => chartCell([c(a), c(b)], c(u)).padStart(2)).join(" "));
const hard: Record<number, [string, string]> = { 5: ["2","3"], 6: ["2","4"], 7: ["2","5"], 8: ["2","6"], 9: ["2","7"], 10: ["2","8"], 11: ["2","9"], 12: ["10","2"], 13: ["10","3"], 14: ["10","4"], 15: ["10","5"], 16: ["10","6"], 17: ["10","7"] };
for (const [t, [a, b]] of Object.entries(hard)) row(`H${t}`, a, b);
for (const x of ["2","3","4","5","6","7","8","9"]) row(`A,${x}`, "A", x);
for (const x of ["2","3","4","5","6","7","8","9","10","A"]) row(`${x},${x}`, x, x);
