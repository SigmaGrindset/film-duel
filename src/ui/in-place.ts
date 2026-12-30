import { flushSync } from "react-dom";

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Empty room above and below the films (the padding of `.feed`). Near the start or the end of a list there is too little to
 * scroll, and only with some room can the next film stand where the last one was.
 */
const ABOVE = "--room-above";
const BELOW = "--room-below";
const room = (list: HTMLElement, side: string) => parseFloat(list.style.getPropertyValue(side)) || 0;
function setRoom(list: HTMLElement, side: string, size: number) {
  if (size > 0) list.style.setProperty(side, `${size}px`);
  else list.style.removeProperty(side);
}

/** How far into the films the top of the list is, not counting the room. Below 0 when there is room in view above them. */
const position = (list: HTMLElement) => list.scrollTop - room(list, ABOVE);

/** How tall everything in the list is together, not counting the room. */
function height(list: HTMLElement) {
  const [first, last] = [list.firstElementChild, list.lastElementChild];
  return first && last ? last.getBoundingClientRect().bottom - first.getBoundingClientRect().top : 0;
}

/** Scrolls to that position, with just enough room to get there. */
function show(list: HTMLElement, at: number) {
  setRoom(list, ABOVE, Math.max(0, -at));
  setRoom(list, BELOW, at > 0 ? Math.max(0, Math.ceil(at + list.clientHeight - height(list))) : 0);
  if (Math.abs(list.scrollTop - Math.max(0, at)) >= 0.5) list.scrollTop = Math.max(0, at);
}

/** Starts a list at the top, without any room left from before. */
export function toTop(list: HTMLElement | null) {
  if (list) show(list, 0);
}

/** Takes away the room the owner has scrolled past, once the scrolling has stopped. Gives the way to stop. */
export function closeRoom(list: HTMLElement): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const scrolled = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (room(list, ABOVE) > 0 || room(list, BELOW) > 0) show(list, position(list));
    }, 150);
  };
  list.addEventListener("scroll", scrolled, { passive: true });
  return () => {
    clearTimeout(timer);
    list.removeEventListener("scroll", scrolled);
  };
}

/**
 * Runs `act`, which takes the film of the pressed button off the list, and leaves the next film's buttons exactly where the
 * pressed ones were, wherever the list is scrolled and however tall either film is. So the finger or the mouse can stay where
 * it is, film after film. After the last film the ones before it end above the finger, so it is not suddenly on one of them.
 */
export function replaceInPlace(list: HTMLElement | null, pressed: HTMLElement, act: () => void, byKeyboard: boolean) {
  const row = pressed.closest(".actions")!;
  const next = pressed.closest("[data-film]")?.nextElementSibling;
  const y = row.getBoundingClientRect().top;
  const which = [...row.querySelectorAll("button")].indexOf(pressed as HTMLButtonElement);
  const answered = row.classList.contains("asking");
  const before = list ? position(list) : 0;
  flushSync(act);

  if (!list) return;
  const nextRow = next?.querySelector(".actions");
  if (nextRow) show(list, position(list) + nextRow.getBoundingClientRect().top - y);
  else if (list.querySelector("[data-film]")) show(list, Math.max(0, Math.min(before, height(list) - (y - list.getBoundingClientRect().top))));
  else toTop(list);
  if (!nextRow) return;

  if (!still()) next!.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
  if (byKeyboard) {
    // After an answer to the question, the button that asks it for the next film. Otherwise the same button again.
    const same = answered ? nextRow.querySelector<HTMLElement>("button[aria-expanded]") : nextRow.querySelectorAll("button")[which];
    (same ?? nextRow.querySelector("button"))?.focus({ preventScroll: true });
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
