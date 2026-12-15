import type { PointerEvent as ReactPointerEvent } from "react";

// ---- Dragging things (cards, chips) onto places ----
// Done with pointer events rather than the browser's own drag and drop, which goes
// wrong as soon as anything on the page is selected (it drags the selection instead)
// and doesn't work on touch screens.
//
// Something draggable calls startDrag from its onPointerDown (and needs the class
// `touch-none`, so a finger drags it rather than scrolling). Somewhere it can be
// dropped has a `data-drop` attribute, and gets `data-drop-over` while it's the one
// that'd be dropped on (style it with `data-drop-over:`).

/** How far the pointer moves before it's a drag rather than a click (px). */
const START_PX = 6;
/** A drop this close to a place still counts (px). */
const SLACK_PX = 28;

/** Stops the drag that's going on, if there is one. */
let cancelCurrent: (() => void) | null = null;

export interface DragOptions {
  /** What follows the pointer: copies of these. */
  sources: () => Element[];
  /** Can be dropped on places whose `data-drop` starts with this. */
  accepts: string;
  /** Dropped on a place: the rest of its `data-drop`. */
  onDrop: (place: string) => void;
}

/** Begin a drag, if the pointer goes on to move far enough (otherwise it's a click, as normal). */
export function startDrag(e: ReactPointerEvent, { sources, accepts, onDrop }: DragOptions) {
  if (e.button !== 0 || !e.isPrimary) return;
  cancelCurrent?.();

  const grabbed = e.currentTarget;
  const id = e.pointerId;
  const touch = e.pointerType === "touch";
  const from = { x: e.clientX, y: e.clientY };
  let ghost: HTMLElement | null = null;
  let faded: HTMLElement[] = [];
  let over: Element | null = null;

  const setOver = (el: Element | null) => {
    if (el === over) return;
    over?.removeAttribute("data-drop-over");
    el?.setAttribute("data-drop-over", "");
    over = el;
  };

  /** The nearest place to the pointer, if it's near enough. */
  const placeAt = (x: number, y: number) => {
    let best: Element | null = null;
    let bestDist = SLACK_PX;
    for (const el of document.querySelectorAll(`[data-drop^="${accepts}"]`)) {
      const r = el.getBoundingClientRect();
      const dist = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (dist < bestDist) {
        best = el;
        bestDist = dist;
      }
    }
    return best;
  };

  const begin = () => {
    window.getSelection()?.removeAllRanges();
    try {
      grabbed.setPointerCapture(id); // so letting go outside the window still counts
    } catch {
      // It's gone from the page: carry on without.
    }
    const els = sources();
    const { width, height } = (els[0] ?? grabbed).getBoundingClientRect();
    ghost = document.createElement("div");
    ghost.style.cssText = `position:fixed;left:0;top:0;z-index:100;pointer-events:none;cursor:grabbing;--cw:${width}px`;
    els.forEach((el, n) => {
      const copy = el.cloneNode(true) as HTMLElement;
      const left = (n - (els.length - 1) / 2) * width * 0.35 - width / 2;
      // Under a finger it's held a little above, so it can be seen.
      const top = -height * (touch ? 0.85 : 0.5);
      copy.style.cssText += `;position:absolute;animation:none;max-width:none;margin:0;width:${width}px;height:${height}px;left:${left}px;top:${top}px`;
      ghost!.append(copy);
    });
    document.body.append(ghost);
    faded = els.filter((el): el is HTMLElement => el instanceof HTMLElement);
    for (const el of faded) el.style.opacity = "0.35";
  };

  const stop = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("contextmenu", onMenu);
    window.removeEventListener("blur", stop);
    if (cancelCurrent === stop) cancelCurrent = null;
    ghost?.remove();
    for (const el of faded) el.style.opacity = "";
    setOver(null);
  };

  const onMove = (m: PointerEvent) => {
    if (m.pointerId !== id) return;
    if (m.buttons === 0) return stop(); // let go without us hearing about it
    if (!ghost) {
      if (Math.hypot(m.clientX - from.x, m.clientY - from.y) < START_PX) return;
      begin();
    }
    ghost!.style.transform = `translate(${m.clientX}px, ${m.clientY}px)`;
    setOver(placeAt(m.clientX, m.clientY));
  };

  const onUp = (u: PointerEvent) => {
    if (u.pointerId !== id) return;
    const dragged = !!ghost;
    const place = dragged ? placeAt(u.clientX, u.clientY)?.getAttribute("data-drop") : null;
    stop();
    if (!dragged) return;
    // Letting go isn't also a click.
    const noClick = (c: MouseEvent) => {
      c.stopPropagation();
      c.preventDefault();
    };
    window.addEventListener("click", noClick, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", noClick, { capture: true }), 50);
    if (place) onDrop(place.slice(accepts.length));
  };

  const onCancel = (c: PointerEvent) => c.pointerId === id && stop();
  const onKey = (k: KeyboardEvent) => k.key === "Escape" && stop();
  // A long press on a touch screen shouldn't open a menu mid-drag.
  const onMenu = (c: Event) => c.preventDefault();

  cancelCurrent = stop;
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey);
  window.addEventListener("contextmenu", onMenu);
  window.addEventListener("blur", stop);
}
