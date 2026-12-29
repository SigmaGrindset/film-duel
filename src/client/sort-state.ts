import type { Place } from "@/server/library";
import type { FilmTile, SortState, Tap } from "@/taste/types";

export type Choice = Tap | "skip";
/** One film answered on this screen. `n` is when (counting up), so `history` keeps them in order, for Undo. */
export type Entry = { film: FilmTile; choice: Choice; n: number };
export type Sort = SortState & { history: Entry[] };

/** Where a film goes for an answer. */
export const placeFor = (choice: Choice): Place =>
  choice === "skip" ? { state: "unsorted", tap: null, skipped: true } : { state: "sorted", tap: choice, skipped: false };
/** Where every film in the queue was before, so where Undo sends it. */
export const unsortedPlace: Place = { state: "unsorted", tap: null, skipped: false };

const counted = (s: Sort, { choice }: Entry, step: 1 | -1) => ({
  sorted: s.sorted + (choice === "skip" ? 0 : step),
  loved: s.loved + (choice === "loved" ? step : 0),
});

/** Answers the film on top, as answer number `n`. Null when there is none. */
export function answer(s: Sort, choice: Choice, n: number): { sort: Sort; entry: Entry } | null {
  const [film, ...queue] = s.queue;
  if (!film) return null;
  const entry = { film, choice, n };
  return { entry, sort: { ...s, ...counted(s, entry, 1), queue, history: [...s.history, entry] } };
}

/** Undoes one answer: the film is back on top and the counts as before. */
export function takeBack(s: Sort, entry: Entry): Sort {
  if (!s.history.includes(entry)) return s;
  return { ...s, ...counted(s, entry, -1), queue: [entry.film, ...s.queue], history: s.history.filter((e) => e !== entry) };
}

/**
 * Puts a film where the server has it: `to` is the answer the server holds, or null when it holds the film unsorted
 * (then it goes on top). Gives back the same sort when the screen already agrees.
 */
export function settle(s: Sort, film: FilmTile, to: Entry | null): Sort {
  const now = s.history.find((e) => e.film.id === film.id) ?? null;
  if (now === to && (to || s.queue.some((f) => f.id === film.id))) return s;
  const without = now ? takeBack(s, now) : s;
  const queue = without.queue.filter((f) => f.id !== film.id);
  if (!to) return { ...without, queue: [film, ...queue] };
  const history = [...without.history, to].sort((a, b) => a.n - b.n);
  return { ...without, ...counted(without, to, 1), queue, history };
}
