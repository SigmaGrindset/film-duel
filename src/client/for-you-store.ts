import type { Place } from "@/server/library";
import type { Card } from "@/taste/types";
import { call, Offline } from "./api";
import { createChanges, hiddenPlace, leaving, readWhenIdle, saveFilm, seenText, watchlistPlace, nonePlace, type Changeable } from "./film-changes";
import { createSaveQueue, pageQueue, type SaveQueue } from "./save-queue";

/** One film on screen: its card, and what the owner did with it since the list loaded. */
export type Item = Changeable & { card: Card };
export type View = {
  items: Item[];
  /** How many of `items` are on screen. */
  visible: number;
  /** Counts lists, so the screen can go back to the top for a new one. */
  generation: number;
  /** A list has been loaded since the page opened. */
  loaded: boolean;
  /** Waiting for the fresh list after the tab opened. */
  loading: boolean;
  /** Pulled down, and the list is loading behind the old one. */
  reloading: boolean;
  /** The load failed and there is no list to show instead. */
  loadFailed: "offline" | "error" | null;
  /** The load failed and the older list is shown. */
  offline: boolean;
  loved: number;
  complete: boolean;
  /** Films are being fetched, and there are no cards to show meanwhile. */
  finding: boolean;
  /** The fetching failed, and there are no cards to show. */
  findFailed: boolean;
};
/** What the server renders: nothing is loaded there. */
export const emptyView: View = {
  items: [], visible: 0, generation: 0, loaded: false, loading: true, reloading: false, loadFailed: null, offline: false,
  loved: 0, complete: true, finding: false, findFailed: false,
};

const FIRST = 20;
const MORE = 20;
const MIN_LOVED = 5;
/** The refresh fetches from TMDB and may take minutes. */
const REFRESH_GIVES_UP_AFTER = 300_000;

/**
 * The For you list. It loads when the tab shows, and each time it is shown again, with a loading state until the fresh
 * list is there. An answer replaces the card at once and is saved in the background, one save at a time. A film whose
 * save failed goes back to what the server last accepted, with a message. Films the list still lacks are fetched in the
 * background, one refresh at a time.
 */
export function createForYouStore(queue: SaveQueue = createSaveQueue(() => {})) {
  let view = emptyView;
  const listeners = new Set<() => void>();
  let shown = false;
  /** Counts loads, so only the newest one may apply. */
  let loads = 0;
  /** A refresh is running (it may outlive leaving the tab), or has failed. */
  let refreshing = false;
  let refreshFailed = false;
  /** A refresh was started since the tab was opened or pulled down. */
  let triedThisOpen = false;
  const changes = createChanges<Item>(queue, { items: () => view.items, setItems: (items) => set({ items }) });

  function set(patch: Partial<View>) {
    view = { ...view, ...patch };
    const empty = view.items.length === 0 && view.loved >= MIN_LOVED;
    view = { ...view, finding: empty && refreshing, findFailed: empty && refreshFailed && !refreshing };
    listeners.forEach((listener) => listener());
  }

  function startRefresh() {
    refreshing = true;
    refreshFailed = false;
    triedThisOpen = true;
    set({});
    call("/api/suggestions/refresh", { method: "POST", giveUpAfter: REFRESH_GIVES_UP_AFTER }).then(
      () => {
        refreshing = false;
        // Cards that are on screen stay as they are: the new order shows at the next open or pull down.
        if (shown && view.items.length === 0) void load("again");
        else set({});
      },
      (error) => {
        refreshing = false;
        refreshFailed = !leaving(error);
        set({});
      },
    );
  }

  async function load(kind: "open" | "pull" | "again"): Promise<void> {
    const mine = ++loads;
    if (kind === "pull") set({ reloading: true });
    let fresh: { cards: Card[]; loved: number; complete: boolean } | null;
    try {
      fresh = await readWhenIdle(queue, changes, () => shown && mine === loads, () => call("/api/suggestions"));
    } catch (error) {
      if (!shown || mine !== loads) return;
      // However a load ends, "Updating" ends with it.
      if (leaving(error)) set({ reloading: false });
      // Keep the older list when there is one.
      else if (view.loaded) set({ loading: false, reloading: false, offline: true });
      else set({ loading: false, reloading: false, loadFailed: error instanceof Offline ? "offline" : "error" });
      return;
    }
    if (!fresh) return;
    changes.reset();
    refreshFailed = false;
    set({
      items: fresh.cards.map((card) => ({ card, gone: null, premiseHidden: false, notSaved: false })),
      visible: FIRST, generation: view.generation + 1, loaded: true, loading: false, reloading: false, loadFailed: null,
      offline: false, loved: fresh.loved, complete: fresh.complete,
    });
    if (!fresh.complete && fresh.loved >= MIN_LOVED && !refreshing) {
      // A refresh that already ran and still left nothing to show must not run again, or "Finding" would never end.
      if (triedThisOpen && kind === "again") {
        refreshFailed = view.items.length === 0;
        set({});
      } else if (!triedThisOpen) startRefresh();
    }
  }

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
      triedThisOpen = false;
      refreshFailed = false;
      set({ loading: true, reloading: false, loadFailed: null });
      void load("open");
    },
    hide() {
      shown = false;
      loads++;
      // Already loading when the tab shows again, so the old list is never on screen or tapped.
      set({ loading: true, reloading: false });
    },
    /** For "Try again": loads when there is no list, else fetches again. */
    retry() {
      if (!view.loaded) {
        set({ loading: true, loadFailed: null });
        void load("open");
      } else if (refreshFailed && !refreshing) startRefresh();
      else void load("pull");
    },
    /** Pull down: loads again behind the list on screen. */
    reload() {
      if (view.loading || view.reloading) return;
      triedThisOpen = false;
      void load("pull");
    },
    /** Shows the next 20 cards of the list that is loaded. */
    more() {
      set({ visible: Math.min(view.visible + MORE, view.items.length) });
    },
    watchlist: (id: number) => answer(id, `${title(id)} is on your watchlist`, watchlistPlace),
    notInterested: (id: number) => answer(id, `${title(id)} won't be suggested again`, hiddenPlace),
    /** "Seen it": `place` is the answer from the tap picker, a tap or a skip. */
    seen: (id: number, place: Place) => answer(id, seenText(title(id), place), place),
    undo: (id: number) => changes.change(id, { gone: null }, () => saveFilm(id, nonePlace)),
    hidePremise: (id: number) => changes.change(id, { premiseHidden: true }, () => call(`/api/premises/${id}`, { method: "PUT" })),
    showPremise: (id: number) => changes.change(id, { premiseHidden: false }, () => call(`/api/premises/${id}`, { method: "DELETE" })),
  };
}

/** One store for the whole page load, so saves that are running and a refresh survive leaving the tab. Making it loads nothing. */
export const forYouStore = createForYouStore(pageQueue);
