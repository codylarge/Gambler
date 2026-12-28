import { useCallback, useEffect, useRef, useState } from "react";
import { CHIP_VALUES } from "../games/blackjack/BlackjackTable";

/**
 * Placing chips, the same at every table: the selected chip goes onto whichever
 * betting spot you click (with none selected, a chip menu opens by the spot: the chip
 * picked from it is selected and placed there), and
 * right-clicking a spot takes the last one back. Chips can be dragged onto spots too. Esc deselects the chip.
 */
export function useChipPlacement<Spot extends string>({
  open,
  place,
  undo,
}: {
  /** Bets can be placed now. */
  open: boolean;
  place: (spot: Spot, amount: number) => void;
  undo: (spot: Spot) => void;
}) {
  const [chip, setChip] = useState<number | null>(null);
  /** The spot the chip menu was opened for, and where it is on screen. */
  const [menuFor, setMenuFor] = useState<{ spot: Spot; anchor: DOMRect } | null>(null);
  const close = useCallback(() => setMenuFor(null), []);
  useEffect(() => {
    if (!open) setMenuFor(null);
  }, [open]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setChip(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Any element will do (an SVG shape too): it's only used for where to put the menu.
  const onSpot = (spot: Spot, el: Element, action: "place" | "undo") => {
    if (action === "undo") undo(spot);
    else if (chip) place(spot, chip);
    else setMenuFor({ spot, anchor: el.getBoundingClientRect() });
  };
  const menu = menuFor && (
    <ChipMenu
      anchor={menuFor.anchor}
      // The chip picked is selected, and goes on the spot that was clicked.
      onPick={(v) => {
        setChip(v);
        place(menuFor.spot, v);
        close();
      }}
      onClose={close}
    />
  );
  /** A chip dragged onto a spot. */
  const dropChip = (spot: string, amount: number) => place(spot as Spot, amount);
  return { chip, setChip, onSpot, dropChip, menu };
}

/**
 * The chips, in a little menu by the betting spot you clicked with no chip selected.
 * Picking one selects it (as if picked from the bar below), places it on that spot and
 * closes the menu.
 * Clicking anywhere else, Esc, scrolling or resizing also closes it.
 */
function ChipMenu({
  anchor,
  onPick,
  onClose,
}: {
  anchor: DOMRect;
  onPick: (chip: number) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    // Opened by a click: start listening once that click is over.
    const id = setTimeout(() => window.addEventListener("pointerdown", onDown));
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    return () => {
      clearTimeout(id);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  // Above the spot (below it if there's no room), kept on screen.
  const W = 300;
  const H = 72;
  const left = Math.max(8, Math.min(window.innerWidth - W - 8, anchor.left + anchor.width / 2 - W / 2));
  const above = anchor.top - H - 10 >= 8;
  const top = above ? anchor.top - H - 10 : anchor.bottom + 10;

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Pick a chip"
      className="animate-pop fixed z-50 flex items-center justify-center gap-2 rounded-2xl border border-primary/50 bg-gradient-to-b from-[#303033] to-[#121213] px-3 shadow-[0_12px_40px_rgba(0,0,0,0.6)]"
      style={{ left, top, width: W, height: H }}
    >
      {CHIP_VALUES.map((v) => (
        <button
          key={v}
          role="menuitem"
          onClick={() => onPick(v)}
          title={`Select ${v}`}
          className="rounded-full transition hover:-translate-y-1"
        >
          <img src={`/assets/chips/chip_${v}.webp`} alt={`${v} chip`} draggable={false} className="h-12 w-12 drop-shadow-lg" />
        </button>
      ))}
    </div>
  );
}
