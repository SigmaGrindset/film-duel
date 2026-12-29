import type { Place } from "@/server/library";
import type { FilmTile, SortState, Tap } from "@/taste/types";

export type Choice = Tap | "skip";
/** One film answered on this screen. `history` keeps them in order, for Undo. */
export type Entry = { film: FilmTile; choice: Choice };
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

/** Answers the film on top. Null when there is none. */
export function answer(s: Sort, choice: Choice): { sort: Sort; entry: Entry } | null {
  const [film, ...queue] = s.queue;
  if (!film) return null;
  const entry = { film, choice };
  return { entry, sort: { ...s, ...counted(s, entry, 1), queue, history: [...s.history, entry] } };
}

/** Undoes one answer: the film is back on top and the counts as before. Used for Undo and for an answer that could not be saved. */
export function takeBack(s: Sort, entry: Entry): Sort {
  if (!s.history.includes(entry)) return s;
  return { ...s, ...counted(s, entry, -1), queue: [entry.film, ...s.queue], history: s.history.filter((e) => e !== entry) };
}

/** Does an answer again, for an Undo that could not be saved. */
export function putBack(s: Sort, entry: Entry): Sort {
  if (s.history.includes(entry)) return s;
  return { ...s, ...counted(s, entry, 1), queue: s.queue.filter((f) => f.id !== entry.film.id), history: [...s.history, entry] };
}
