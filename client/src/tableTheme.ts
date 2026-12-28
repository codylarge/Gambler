// Each table's colours. Pages showing a table set these as CSS variables
// (themeVars), and the UI uses them through Tailwind as text-primary,
// bg-primary/25, border-tertiary/15 and so on (see index.css).
//
//   primary    the table's accent: buttons (Deal, Insure), the selected chip, your
//              name plate and "(you)", turn timers, bet spot glow, the shoe's deck
//              icons and count switch, the table name, active admin rigs
//   secondary  lettering on the felt: the printed rules, the dealer label, the
//              status ("Place your bets")
//   tertiary   quiet details: card and betting circle outlines, "No one's seated yet"

import { useLayoutEffect, type CSSProperties } from "react";
import type { GameId } from "../../shared/games";

export interface TableTheme {
  primary: string;
  secondary: string;
  tertiary: string;
  /** Text on a primary-coloured button. */
  onPrimary: string;
  /** How strongly the rules are printed on the felt (0-1). */
  printOpacity: number;
}

const GOLD = "#e6c46a";
const PALE_GOLD = "#f3dc9a";
const WHITE = "#ffffff";

const DEFAULT_THEME: TableTheme = {
  primary: GOLD,
  secondary: PALE_GOLD,
  tertiary: WHITE,
  onPrimary: "#3d2600",
  printOpacity: 0.5,
};

export const TABLE_THEMES: Partial<Record<GameId, TableTheme>> = {
  "free-bet": DEFAULT_THEME,
  trilux: {
    primary: "#3b9cff",
    secondary: WHITE,
    tertiary: WHITE,
    onPrimary: WHITE,
    printOpacity: 0.6,
  },
  // White lettering and hand boxes, with the H and L in red.
  "pai-gow": {
    primary: "#e0393e",
    secondary: WHITE,
    tertiary: WHITE,
    onPrimary: WHITE,
    printOpacity: 0.8,
  },
  // The classic: green felt (felt-green), red lettering, gold-yellow lines and accents.
  baccarat: {
    primary: "#e9c440",
    secondary: "#e2343c",
    tertiary: "#e9c440",
    onPrimary: "#3a2a00",
    printOpacity: 0.85,
  },
};

export const tableTheme = (gameId: string): TableTheme => TABLE_THEMES[gameId as GameId] ?? DEFAULT_THEME;

/** The CSS variables for a table's theme, to put on the element that wraps it. */
export function themeVars(gameId: string): CSSProperties {
  const t = tableTheme(gameId);
  return {
    "--table-primary": t.primary,
    "--table-secondary": t.secondary,
    "--table-tertiary": t.tertiary,
    "--table-on-primary": t.onPrimary,
    "--table-print-opacity": t.printOpacity,
  } as CSSProperties;
}

/** Give the whole page a table's colours while it's shown (popups included, which render outside it). */
export function useTableTheme(gameId: string) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const vars = Object.entries(themeVars(gameId));
    for (const [k, v] of vars) root.style.setProperty(k, String(v));
    return () => {
      for (const [k] of vars) root.style.removeProperty(k);
    };
  }, [gameId]);
}
