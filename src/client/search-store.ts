import type { Place } from "@/server/library";
import type { FilmTile } from "@/taste/types";
import { ApiError, call } from "./api";
import { addStore, type AddStore } from "./add-store";
import { leaving } from "./film-changes";

const WAIT = 300;
export const MAX_TITLE = 200;

/** A film found, and where it is for the owner as the screen shows it. `notSaved`: an add for it failed. */
export type Result = { film: FilmTile; place: Place["state"]; notSaved: boolean };
export type View = {
  /** What is in the field. */
  query: string;
  /** `unavailable`: the server failed. `offline`: no answer at all. */
  status: "idle" | "searching" | "ready" | "unavailable" | "offline";
  /** Null until the first answer, and after a failure. */
  results: Result[] | null;
};
export const emptyView: View = { query: "", status: "idle", results: null };

/**
 * The film search. It starts 300 ms after typing stops, or at once with Enter, and never twice for the same title in a
 * row. An answer that comes after a newer search was started is thrown away. A later search keeps the old results on
 * screen until the new ones are there. Adds from a result go through `adds`; a result follows its last tap until all adds
 * of the film are done, and then what the server holds.
 */
export function createSearchStore(adds: AddStore) {
  let view = emptyView;
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Counts searches and clearings, so only the newest answer may apply. */
  let searches = 0;
  /** The title of the search whose answer is on screen or on its way. */
  let last: string | null = null;
  /** Counts the lists of results, so an add can tell the list it was made on from a newer one. */
  let lists = 0;
  /** Per film with adds not done: where its result was before the first tap, and the list it was on. */
  const taps = new Map<number, { before: Place["state"]; list: number }>();

  function set(patch: Partial<View>) {
    view = { ...view, ...patch };
    listeners.forEach((listener) => listener());
  }
  const stopWaiting = () => {
    clearTimeout(timer);
    timer = undefined;
  };

  async function search(title: string) {
    const mine = ++searches;
    last = title;
    set({ status: "searching" });
    try {
      const { films } = await call<{ films: (FilmTile & { place: Place["state"] })[] }>(`/api/search?title=${encodeURIComponent(title)}`);
      if (mine !== searches) return;
      lists++;
      set({ status: "ready", results: films.map(({ place, ...film }) => ({ film, place, notSaved: false })) });
    } catch (error) {
      if (mine !== searches || leaving(error)) return;
      // Typing the same title again must try again.
      last = null;
      set({ status: error instanceof ApiError ? "unavailable" : "offline", results: null });
    }
  }

  /** Searches the trimmed field now, unless it is empty (then nothing shows) or was just searched. */
  function start() {
    stopWaiting();
    const title = view.query.trim();
    if (title === "") {
      searches++;
      last = null;
      set({ status: "idle", results: null });
    } else if (title !== last) void search(title);
  }

  const edit = (id: number, patch: Partial<Result>) =>
    set({ results: view.results?.map((r) => (r.film.id === id ? { ...r, ...patch } : r)) ?? null });

  adds.onSettled(({ id, result, held }) => {
    const tap = taps.get(id);
    taps.delete(id);
    if (!tap || tap.list !== lists) return;
    // The film is where an add that worked put it, or where it was before the first tap.
    if (result === "failed") edit(id, { place: held?.state ?? tap.before, notSaved: true });
    // The screen was out of date: the right places come from the same search again.
    else if (result === "already" && last !== null) void search(last);
  });

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getView: () => view,
    /** The page opened: empty. */
    show() {
      stopWaiting();
      searches++;
      lists++;
      last = null;
      set(emptyView);
    },
    /** Nothing of this page is kept: a page that stays alive hidden must not show the old search when it opens, and an add that ends later must not search. */
    hide() {
      stopWaiting();
      searches++;
      lists++;
      last = null;
      set(emptyView);
    },
    type(text: string) {
      set({ query: text.slice(0, MAX_TITLE) });
      stopWaiting();
      // An empty field clears at once. Anything else waits for the typing to stop.
      if (view.query.trim() === "") start();
      else timer = setTimeout(start, WAIT);
    },
    /** Enter. */
    submit: start,
    /** For "Try again". */
    retry() {
      last = null;
      start();
    },
    /** "Watchlist" or "Seen it" on a result: it changes at once, and goes back if the add fails. */
    add(id: number, place: Place) {
      const result = view.results?.find((r) => r.film.id === id);
      if (!result) return;
      const open = taps.get(id);
      taps.set(id, open?.list === lists ? open : { before: result.place, list: lists });
      edit(id, { place: place.state, notSaved: false });
      void adds.add(result.film, place);
    },
  };
}

export const searchStore = createSearchStore(addStore);
