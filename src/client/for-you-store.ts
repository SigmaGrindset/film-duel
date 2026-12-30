import type { Place } from "@/server/library";
import type { Card } from "@/taste/types";
import { ApiError, call, Offline } from "./api";
import { createSaveQueue } from "./save-queue";

/** One film on screen: its card, and what the owner did with it since the list loaded. */
export type Item = {
  card: Card;
  /** What happened to the film ("Arrival is on your watchlist"). The card is replaced by a slim row saying it. Null: the card shows. */
  gone: string | null;
  premiseHidden: boolean;
  /** The last save for this film failed, and the card is as the server has it. */
  notSaved: boolean;
};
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

/** The browser is already on its way to the login, so the screen should stay quiet. */
const leaving = (error: unknown) => error instanceof ApiError && error.leaving;

const watchlistPlace: Place = { state: "watchlist", tap: null, skipped: false };
const hiddenPlace: Place = { state: "hidden", tap: null, skipped: false };
/** Where Undo sends a film: as if it had never been answered. */
const nonePlace: Place = { state: "none", tap: null, skipped: false };
/** What the slim row says after "Seen it". */
const seenText = (name: string, place: Place) => {
  if (place.skipped || !place.tap) return `You've seen ${name}. Sort it later in My films`;
  return place.tap === "meh" ? `${name} was meh` : `You ${place.tap} ${name}`;
};

const saveFilm = (id: number, place: Place) => call(`/api/library/${id}`, { method: "PUT", body: place });

type Server = Pick<Item, "gone" | "premiseHidden">;

/**
 * The For you list. It loads when the tab shows, and each time it is shown again, with a loading state until the fresh
 * list is there. An answer replaces the card at once and is saved in the background, one save at a time. A film whose
 * save failed goes back to what the server last accepted, with a message. Films the list still lacks are fetched in the
 * background, one refresh at a time.
 */
export function createForYouStore() {
  let view = emptyView;
  const listeners = new Set<() => void>();
  let shown = false;
  /** Counts loads, so only the newest one may apply. */
  let loads = 0;
  /** Counts changes made on screen, so a load can tell that one was made while it waited. */
  let changes = 0;
  /** A refresh is running (it may outlive leaving the tab), or has failed. */
  let refreshing = false;
  let refreshFailed = false;
  /** A refresh was started since the tab was opened or pulled down. */
  let triedThisOpen = false;
  /** Per film: what the server last accepted, and how many saves for it are not done. */
  const accepted = new Map<number, Server>();
  const waiting = new Map<number, number>();
  /** Films with a failed save, and whether to say so. They are put back when their last save is done. */
  const failed = new Map<number, boolean>();

  const queue = createSaveQueue(() => {});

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
    for (;;) {
      // A list read while a save runs may still hold the film just answered.
      await queue.idle();
      if (!shown || mine !== loads) return;
      const started = changes;
      let fresh: { cards: Card[]; loved: number; complete: boolean };
      try {
        fresh = await call("/api/suggestions");
      } catch (error) {
        if (!shown || mine !== loads) return;
        // However a load ends, "Updating" ends with it.
        if (leaving(error)) set({ reloading: false });
        // Keep the older list when there is one.
        else if (view.loaded) set({ loading: false, reloading: false, offline: true });
        else set({ loading: false, reloading: false, loadFailed: error instanceof Offline ? "offline" : "error" });
        return;
      }
      if (!shown || mine !== loads) return;
      if (queue.pending() > 0 || changes !== started) continue;
      accepted.clear();
      waiting.clear();
      failed.clear();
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
      return;
    }
  }

  /** Changes what is on screen for a film at once and saves it. `after` is what the server then holds; `save` is how it is told. */
  function change(id: number, after: Partial<Server>, save: () => Promise<unknown>) {
    const at = view.items.findIndex((i) => i.card.id === id);
    if (at < 0) return;
    const now = view.items[at];
    // With nothing waiting, what is on screen is what the server holds.
    if (!waiting.get(id)) accepted.set(id, { gone: now.gone, premiseHidden: now.premiseHidden });
    waiting.set(id, (waiting.get(id) ?? 0) + 1);
    changes++;
    const edit = (patch: Partial<Item>) => set({ items: view.items.map((i) => (i.card.id === id ? { ...i, ...patch } : i)) });
    edit({ ...after, notSaved: false });
    const putBack = () => {
      if (waiting.get(id) || !failed.has(id)) return;
      const server = accepted.get(id)!;
      const now = view.items.find((i) => i.card.id === id)!;
      // Say so only when the screen had to change: a tap that failed but was undone leaves nothing to say.
      const changed = now.gone !== server.gone || now.premiseHidden !== server.premiseHidden;
      edit({ ...server, notSaved: failed.get(id)! && changed });
      failed.delete(id);
    };
    queue.add(
      async () => {
        try {
          await save();
          accepted.set(id, { ...accepted.get(id)!, ...after });
        } finally {
          waiting.set(id, waiting.get(id)! - 1);
        }
        putBack();
      },
      (error) => {
        // Later saves for this film may still change what the server holds, so it is put back when the last one is done.
        failed.set(id, !leaving(error));
        putBack();
      },
    );
  }

  const title = (id: number) => view.items.find((i) => i.card.id === id)?.card.title ?? "";
  const answer = (id: number, text: string, place: Place) => change(id, { gone: text }, () => saveFilm(id, place));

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
    undo: (id: number) => change(id, { gone: null }, () => saveFilm(id, nonePlace)),
    hidePremise: (id: number) => change(id, { premiseHidden: true }, () => call(`/api/premises/${id}`, { method: "PUT" })),
    showPremise: (id: number) => change(id, { premiseHidden: false }, () => call(`/api/premises/${id}`, { method: "DELETE" })),
  };
}

/** One store for the whole page load, so saves that are running and a refresh survive leaving the tab. Making it loads nothing. */
export const forYouStore = createForYouStore();
