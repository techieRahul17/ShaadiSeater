import { type PointerEvent as ReactPointerEvent, useEffect, useRef } from "react";

/** Starts following the mouse from a guest's seat or row. */
export type Grab = (e: ReactPointerEvent, guestId: string) => void;

interface Options {
  onStart: (guestId: string) => void;
  /** The table under the pointer changed. */
  onOver: (tableId: string | null) => void;
  /** Let go: over a table, or null for anywhere else and for Escape. */
  onEnd: (tableId: string | null) => void;
}

const FAR_ENOUGH = 5; // pixels before a press counts as a drag and not a click
const EDGE = 70; // this close to the top or bottom of the window, the page scrolls along

const tableAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<SVGElement | HTMLElement>("[data-table]")?.dataset.table ?? null;

/**
 * Drag a guest with the mouse or a pen. Touch is left alone, because a finger on the plan is
 * usually scrolling: there, guests are moved with the Move button.
 * The label that follows the pointer is moved directly, so the plan isn't drawn again on every move.
 */
export function useGuestDrag(options: Options) {
  const label = useRef<HTMLDivElement>(null);
  const latest = useRef(options);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => {
    latest.current = options;
  });
  useEffect(() => () => stop.current?.(), []);

  const grab: Grab = (e, guestId) => {
    if (e.button !== 0 || e.pointerType === "touch" || stop.current) return;
    const from = { x: e.clientX, y: e.clientY };
    let at = from;
    let over: string | null = null;
    let dragging = false;
    let scroller: ReturnType<typeof setInterval> | undefined;

    const follow = () => {
      if (label.current) label.current.style.transform = `translate(${at.x + 14}px, ${at.y + 14}px)`;
      const now = tableAt(at.x, at.y);
      if (now !== over) latest.current.onOver((over = now));
    };
    const move = (ev: PointerEvent) => {
      at = { x: ev.clientX, y: ev.clientY };
      if (!dragging) {
        if (Math.hypot(at.x - from.x, at.y - from.y) < FAR_ENOUGH) return;
        dragging = true;
        document.body.classList.add("is-dragging");
        latest.current.onStart(guestId);
        scroller = setInterval(() => {
          const by = at.y < EDGE ? -14 : at.y > window.innerHeight - EDGE ? 14 : 0;
          if (!by) return;
          window.scrollBy(0, by);
          follow();
        }, 16);
      }
      ev.preventDefault();
      follow();
    };
    const finish = (tableId: string | null) => {
      stop.current?.();
      if (dragging) latest.current.onEnd(tableId);
    };
    const up = (ev: PointerEvent) => {
      if (dragging) {
        // The browser still sends a click after this, which would select the table.
        const swallow = (c: MouseEvent) => c.stopPropagation();
        window.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
      }
      finish(tableAt(ev.clientX, ev.clientY));
    };
    const cancel = () => finish(null);
    const key = (ev: KeyboardEvent) => ev.key === "Escape" && cancel();

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key);
    stop.current = () => {
      stop.current = null;
      clearInterval(scroller);
      document.body.classList.remove("is-dragging");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key);
    };
  };

  return { grab, label };
}
