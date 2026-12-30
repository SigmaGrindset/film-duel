import type { WatchlistCard } from "@/server/watchlist";
import type { Place } from "@/server/library";
import { call, Offline } from "./api";
import type { AddStore } from "./add-store";
import { addStore } from "./add-store";
import { createChanges, leaving, nonePlace, readWhenIdle, saveFilm, seenText, watchlistPlace, type Changeable } from "./film-changes";
import { pageQueue, type SaveQueue } from "./save-queue";

/** One film on the watchlist: its card, and what the owner did with it since the list loaded. */
export type Item = Changeable & { card: WatchlistCard };
export type Order = "newest" | "best";
export type View = {
  items: Item[];
  /** Counts lists, so the screen can go back to the top for a new one. */
  generation: number;
  /** A list has been loaded since the page opened. */
  loaded: boolean;
  /** Waiting for the fresh list after the tab opened. */
  loading: boolean;
  /** The load failed and there is no list to show instead. */
  loadFailed: "offline" | "error" | null;
  /** The load failed and the older list is shown. */
  offline: boolean;
  order: Order;
  /** Two films or more, and one of them matches the favourites: then the order can be chosen. */
  canSort: boolean;
};
/** What the server renders: nothing is loaded there. */
export const emptyView: View = { items: [], generation: 0, loaded: false, loading: true, loadFailed: null, offline: false, order: "newest", canSort: false };

/** Newest first, equal dates by film id as the server does. */
const newest = (a: Item, b: Item) => (a.card.addedAt < b.card.addedAt ? 1 : a.card.addedAt > b.card.addedAt ? -1 : a.card.id - b.card.id);
const arranged = (items: Item[], order: Order) =>
  [...items].sort(order === "best" ? (a, b) => b.card.score - a.card.score || newest(a, b) : newest);

/**
 * The watchlist. It loads when the tab shows, and each time it is shown again, with a loading state until the fresh list is
 * there. "Watched" and "Remove" replace the card at once and are saved in the background through `queue`, shared with For
 * you. A film added from the search (`adds`) shows on top when its add is done, and nothing else on screen moves.
 */
export function createWatchlistStore(queue: SaveQueue, adds: AddStore) {
  let view = emptyView;
  const listeners = new Set<() => void>();
  let shown = false;
  /** Counts loads, so only the newest one may apply. */
  let loads = 0;
  /** Films added to the watchlist while the list was loading: the list may not hold them. */
  const unmerged = new Set<number>();
  /** Counts finished adds, so a note can be told from the list's request: only an add after the request is news to that list. */
  let settles = 0;
  /** What the list was last asked at (`settles` then). */
  let requested = 0;
  /** Films added as seen that no list on screen knows of: a list may still hold their cards. Gone once a load has used them, whether it worked or failed. */
  const unseen = new Map<number, { place: Place; at: number }>();

  function set(patch: Partial<View>) {
    view = { ...view, ...patch };
    view = { ...view, canSort: view.items.length >= 2 && view.items.some((i) => i.card.score > 0) };
    listeners.forEach((listener) => listener());
  }
  const changes = createChanges<Item>(queue, { items: () => view.items, setItems: (items) => set({ items }) });

  async function load(): Promise<void> {
    const mine = ++loads;
    let fresh: { cards: WatchlistCard[] } | null;
    try {
      fresh = await readWhenIdle(queue, changes, () => shown && mine === loads, () => {
        requested = settles;
        return call("/api/watchlist");
      });
    } catch (error) {
      if (!shown || mine !== loads || leaving(error)) return;
      // Keep the older list when there is one, and what was added as seen since is not on it.
      // A note is used once: `gone` is in the items now, and Undo must not be undone by the next failed load.
      if (view.loaded) {
        set({ loading: false, offline: true });
        for (const [id, { place }] of unseen) seenByAdd(id, place);
        unseen.clear();
      }
      else set({ loading: false, loadFailed: error instanceof Offline ? "offline" : "error" });
      return;
    }
    if (!fresh) return;
    changes.reset();
    const items = fresh.cards.map((card): Item => ({ card, gone: null, premiseHidden: false, notSaved: false }));
    set({ items: arranged(items, view.order), generation: view.generation + 1, loaded: true, loading: false, loadFailed: null, offline: false });
    // An add done before the list was asked for is in the list already.
    for (const [id, { place, at }] of unseen) if (at > requested) seenByAdd(id, place);
    unseen.clear();
    if (unmerged.size > 0) void merge();
  }

  /** A film was added as seen, so its card leaves the list and a message says so, as after "Watched". */
  function seenByAdd(id: number, place: Place) {
    if (view.items.some((i) => i.card.id === id)) changes.settle(id, { gone: seenText(title(id), place) });
  }

  /** Puts the cards of films added meanwhile on top. Anything else on screen stays as it is. */
  async function merge() {
    const wanted = [...unmerged];
    unmerged.clear();
    let fresh: { cards: WatchlistCard[] };
    try {
      fresh = await call("/api/watchlist");
    } catch {
      // The next time the tab opens has the film anyway.
      return;
    }
    if (!shown) return;
    const cards = fresh.cards.filter((c) => wanted.includes(c.id));
    // A film that was removed and then added again is still in the items as gone, and the new card replaces it.
    const stale = (i: Item) => i.gone !== null && cards.some((c) => c.id === i.card.id);
    const present = new Set(view.items.filter((i) => !stale(i)).map((i) => i.card.id));
    const news = cards.filter((c) => !present.has(c.id)).map((card): Item => ({ card, gone: null, premiseHidden: false, notSaved: false }));
    if (news.length > 0) set({ items: [...news, ...view.items.filter((i) => !stale(i))] });
  }

  adds.onSettled(({ id, held }) => {
    if (!held) return;
    settles++;
    // The last add decides: a film put elsewhere is not seen any more.
    unseen.delete(id);
    if (held.state === "watchlist") {
      if (!shown) return;
      unmerged.add(id);
      if (!view.loading) void merge();
    } else if (held.state !== "none" && held.state !== "hidden") {
      // Not on screen, or a list on its way that may be too old to know: noted for the list that shows next.
      if (!shown || view.loading) unseen.set(id, { place: held, at: settles });
      else seenByAdd(id, held);
    }
  });

  const title = (id: number) => view.items.find((i) => i.card.id === id)?.card.title ?? "";
  const answer = (id: number, text: string, place: Place) => changes.change(id, { gone: text }, () => saveFilm(id, place));

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getView: () => view,
    show() {
      shown = true;
      set({ loading: true, loadFailed: null });
      void load();
    },
    hide() {
      shown = false;
      loads++;
      unmerged.clear();
      // Already loading when the tab shows again, so the old list is never on screen or tapped.
      set({ loading: true });
    },
    /** For "Try again". */
    retry() {
      set({ loading: true, loadFailed: null });
      void load();
    },
    setOrder: (order: Order) => set({ order, items: arranged(view.items, order) }),
    /** "Watched": `place` is the answer from the tap picker, a tap or a skip. */
    seen: (id: number, place: Place) => answer(id, seenText(title(id), place), place),
    remove: (id: number) => answer(id, `${title(id)} is off your watchlist`, nonePlace),
    hidePremise: (id: number) => changes.change(id, { premiseHidden: true }, () => call(`/api/premises/${id}`, { method: "PUT" })),
    showPremise: (id: number) => changes.change(id, { premiseHidden: false }, () => call(`/api/premises/${id}`, { method: "DELETE" })),
    /** The film is back on the watchlist with the date it had. */
    undo: (id: number) => changes.change(id, { gone: null }, () => saveFilm(id, watchlistPlace, true)),
  };
}

/** One store for the whole page load, so saves that are running survive leaving the tab, and so does the order chosen. Making it loads nothing. */
export const watchlistStore = createWatchlistStore(pageQueue, addStore);
