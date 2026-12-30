import type { Place } from "@/server/library";
import type { Settings } from "@/server/settings";
import type { Tap } from "@/taste/types";
import { call, Offline } from "./api";
import { duelStore } from "./duel-store";
import { createChanges, hiddenPlace, leaving, nonePlace, readWhenIdle, saveFilm, type Changeable } from "./film-changes";
import { pageQueue, type SaveQueue } from "./save-queue";
import { sortStore } from "./sort-store";

/** A hidden film. `gone`: what became of it ("may be suggested again"), which a message says. */
export type HiddenItem = Changeable & { card: Settings["hidden"][number] };
/** A film taken out of the ranking, with the answer it had. */
export type UnrankedItem = Changeable & { card: Settings["unranked"][number] };
export type List = "hidden" | "unranked";
export type View = {
  /** The minimum IMDb rating on screen (null: off). */
  minRating: number | null;
  /** The last save of the rating failed, and the screen is back at what the server holds. */
  ratingNotSaved: boolean;
  hidden: HiddenItem[];
  unranked: UnrankedItem[];
  /** Which lists are open. Both are closed whenever the page is opened. */
  open: Record<List, boolean>;
  /** Counts full reads, so the screen can go back to the top for a new one. */
  generation: number;
  loaded: boolean;
  /** Waiting for fresh settings after the page was opened. */
  loading: boolean;
  /** The load failed and there is nothing to show instead. */
  loadFailed: "offline" | "error" | null;
  /** The load failed and the older settings are shown. */
  offline: boolean;
};
/** What the server renders: nothing is loaded there. */
export const emptyView: View = {
  minRating: null, ratingNotSaved: false, hidden: [], unranked: [], open: { hidden: false, unranked: false },
  generation: 0, loaded: false, loading: true, loadFailed: null, offline: false,
};

/** What Settings tells the other screens' stores. Passed in, so tests can use their own. */
export type Others = {
  /** The film was changed here: the quick sort drops it from its Undo history and its queue. */
  forgetInSort(id: number): void;
  /** The film left the ranking again: no duel pair may hold it. */
  forgetInDuels(id: number): void;
};

const hiddenItem = (card: HiddenItem["card"]): HiddenItem => ({ card, gone: null, premiseHidden: false, notSaved: false });
const unrankedItem = (card: UnrankedItem["card"]): UnrankedItem => ({ card, gone: null, premiseHidden: false, notSaved: false });
const unrankedPlace = (tap: Tap): Place => ({ state: "unranked", tap, skipped: false });

/**
 * Settings. It loads when the page shows, and each time it is shown again, with a loading state until the fresh data
 * is there. The rating and Restore show at once and are saved in the background through `queue`, shared with the other
 * screens. A save that failed puts the screen back to what the server last accepted. Films with `gone` stay in the lists,
 * for Undo, until the page is opened again.
 */
export function createSettingsStore(queue: SaveQueue, others: Others) {
  let view = emptyView;
  const listeners = new Set<() => void>();
  let shown = false;
  /** Counts loads, so only the newest may apply. */
  let loads = 0;

  /** The rating: what the server last accepted, how many saves are not done, and whether one failed since. */
  let accepted: number | null = null;
  let saving = 0;
  let failed: { say: boolean } | null = null;
  /** Counts rating taps, so a load can tell that one was made while it waited. */
  let taps = 0;

  function set(patch: Partial<View>) {
    view = { ...view, ...patch };
    listeners.forEach((listener) => listener());
  }
  const hiddenChanges = createChanges<HiddenItem>(queue, { items: () => view.hidden, setItems: (hidden) => set({ hidden }) });
  const unrankedChanges = createChanges<UnrankedItem>(queue, { items: () => view.unranked, setItems: (unranked) => set({ unranked }) });
  const changes = { count: () => taps + hiddenChanges.count() + unrankedChanges.count() };

  async function load(): Promise<void> {
    const mine = ++loads;
    let fresh: Settings | null;
    try {
      fresh = await readWhenIdle(queue, changes, () => shown && mine === loads, () => call<Settings>("/api/settings"));
    } catch (error) {
      if (!shown || mine !== loads || leaving(error)) return;
      // Keep the older settings when there are some.
      if (view.loaded) set({ loading: false, offline: true });
      else set({ loading: false, loadFailed: error instanceof Offline ? "offline" : "error" });
      return;
    }
    if (!fresh) return;
    hiddenChanges.reset();
    unrankedChanges.reset();
    accepted = fresh.minRating;
    failed = null;
    set({
      minRating: fresh.minRating,
      ratingNotSaved: false,
      hidden: fresh.hidden.map(hiddenItem),
      unranked: fresh.unranked.map(unrankedItem),
      generation: view.generation + 1,
      loaded: true,
      loading: false,
      loadFailed: null,
      offline: false,
    });
  }

  /** When the last rating save is done and one had failed, the screen shows what the server holds, and says so if that differs. */
  function putBackRating() {
    if (saving > 0 || !failed) return;
    set({ minRating: accepted, ratingNotSaved: failed.say && view.minRating !== accepted });
    failed = null;
  }

  const hiddenOf = (id: number) => view.hidden.find((i) => i.card.id === id && !i.gone);
  const unrankedOf = (id: number) => view.unranked.find((i) => i.card.id === id && !i.gone);

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getView: () => view,
    show() {
      shown = true;
      set({ loading: true, loadFailed: null, open: { hidden: false, unranked: false } });
      void load();
    },
    hide() {
      shown = false;
      loads++;
      // Loading when the page shows again, so the old data is never on screen or tapped.
      set({ loading: true });
    },
    /** For "Try again". */
    retry() {
      set({ loading: true, loadFailed: null });
      void load();
    },
    toggle: (list: List) => set({ open: { ...view.open, [list]: !view.open[list] } }),

    /** The minimum rating (null: off). */
    choose(minRating: number | null) {
      if (minRating === view.minRating) return;
      taps++;
      saving++;
      set({ minRating, ratingNotSaved: false });
      queue.add(
        async () => {
          try {
            await call("/api/settings", { method: "PUT", body: { minRating } });
            accepted = minRating;
          } finally {
            saving--;
          }
          putBackRating();
        },
        (error) => {
          // A later tap may still change what the server holds, so the screen is put back when the last save is done.
          failed = { say: !leaving(error) };
          putBackRating();
        },
      );
    },

    restoreHidden(id: number) {
      const item = hiddenOf(id);
      if (!item) return;
      others.forgetInSort(id);
      hiddenChanges.change(id, { gone: `${item.card.title} may be suggested again` }, () => saveFilm(id, nonePlace));
    },
    /** Undo: hidden again. */
    undoHidden(id: number) {
      if (!view.hidden.some((i) => i.card.id === id && i.gone)) return;
      others.forgetInSort(id);
      hiddenChanges.change(id, { gone: null }, () => saveFilm(id, hiddenPlace));
    },
    restoreUnranked(id: number) {
      const item = unrankedOf(id);
      if (!item) return;
      others.forgetInSort(id);
      unrankedChanges.change(id, { gone: `${item.card.title} is in your ranking again` }, () =>
        saveFilm(id, { state: "sorted", tap: item.card.tap, skipped: false }),
      );
    },
    /** Undo: not ranked again, with the tap it had. */
    undoUnranked(id: number) {
      const item = view.unranked.find((i) => i.card.id === id && i.gone);
      if (!item) return;
      others.forgetInSort(id);
      others.forgetInDuels(id);
      unrankedChanges.change(id, { gone: null }, () => saveFilm(id, unrankedPlace(item.card.tap)));
    },
  };
}

/** One store for the whole page load, so saves that are running survive leaving the page. Making it loads nothing. */
export const settingsStore = createSettingsStore(pageQueue, {
  forgetInSort: (id) => sortStore.forget(id),
  forgetInDuels: (id) => duelStore.forget(id),
});
