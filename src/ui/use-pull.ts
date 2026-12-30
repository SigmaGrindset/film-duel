import { useEffect, useRef, useState } from "react";

/** How far down the finger must go, in pixels, for a pull to count. */
const PULL = 70;

/**
 * Pulling down on a list that is scrolled to the top, for loading it again. Plain touch events on the scrolling element:
 * nothing is held back, so normal scrolling and sideways movement are as before (the page also sets `overscroll-behavior`,
 * so the browser does not reload the page itself). Gives true while the finger is far enough down for a release to count.
 */
export function usePull(list: HTMLElement | null, onPull: () => void): boolean {
  const [ready, setReady] = useState(false);
  const pulled = useRef(onPull);
  useEffect(() => {
    pulled.current = onPull;
  });

  useEffect(() => {
    if (!list) return;
    let from: { x: number; y: number } | null = null;
    let enough = false;
    const reset = () => {
      from = null;
      enough = false;
      setReady(false);
    };
    const start = (event: TouchEvent) => {
      from = event.touches.length === 1 && list.scrollTop <= 0 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
    };
    const move = (event: TouchEvent) => {
      if (!from) return;
      const dx = event.touches[0].clientX - from.x;
      const dy = event.touches[0].clientY - from.y;
      // Upwards, sideways, or the list has moved: this is not a pull.
      if (event.touches.length > 1 || list.scrollTop > 0 || dy < -10 || (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy))) return reset();
      enough = dy > PULL;
      setReady(enough);
    };
    const end = () => {
      const pull = enough;
      reset();
      if (pull) pulled.current();
    };
    list.addEventListener("touchstart", start, { passive: true });
    list.addEventListener("touchmove", move, { passive: true });
    list.addEventListener("touchend", end);
    list.addEventListener("touchcancel", reset);
    return () => {
      list.removeEventListener("touchstart", start);
      list.removeEventListener("touchmove", move);
      list.removeEventListener("touchend", end);
      list.removeEventListener("touchcancel", reset);
    };
  }, [list]);

  return ready;
}
