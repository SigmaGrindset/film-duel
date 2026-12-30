import { flushSync } from "react-dom";

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Runs `act`, which takes the film of the pressed button off the list, and leaves the next film's buttons exactly where the
 * pressed ones were, however tall either film is. So the finger or the mouse can stay where it is, film after film.
 */
export function replaceInPlace(list: HTMLElement | null, pressed: HTMLElement, act: () => void, byKeyboard: boolean) {
  const row = pressed.closest(".actions");
  const next = pressed.closest("[data-film]")?.nextElementSibling;
  const at = row?.getBoundingClientRect().top;
  const which = row ? [...row.querySelectorAll("button")].indexOf(pressed as HTMLButtonElement) : 0;
  flushSync(act);

  const nextRow = next?.querySelector(".actions");
  if (!list || !nextRow || at === undefined) return;
  list.scrollTop += nextRow.getBoundingClientRect().top - at;
  if (!still()) next!.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
  if (byKeyboard) {
    const buttons = nextRow.querySelectorAll("button");
    (buttons[which] ?? buttons[0])?.focus({ preventScroll: true });
  }
}

/** Runs `act`, which puts a film back on the list, and shows where it is. */
export function bringBack(list: HTMLElement | null, id: number, act: () => void) {
  flushSync(act);
  const film = list?.querySelector(`[data-film="${id}"]`);
  if (!film) return;
  film.scrollIntoView({ block: "nearest", behavior: "instant" });
  if (!still()) film.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 300, easing: "ease-out" });
}
