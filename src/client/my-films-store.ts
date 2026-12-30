import type { Place } from "@/server/library";
import type { MyFilms } from "@/server/my-films";
import type { Tap } from "@/taste/types";
import { call, Offline } from "./api";
import type { AddStore } from "./add-store";
import { addStore } from "./add-store";
import { duelStore } from "./duel-store";
import { createChanges, leaving, nonePlace, readWhenIdle, saveFilm, seenText, type Changeable } from "./film-changes";
import { pageQueue, type SaveQueue } from "./save-queue";
import { sortStore, type Left } from "./sort-store";

export type Part = "ranking" | "taste" | "unsorted";
/** A film in the ranking. `tap` is its answer on screen. `gone`: what became of it ("Arrival isn't ranked any more"), which a message says. */
export type RankItem = Changeable & { card: MyFilms["ranking"][number]; tap: Tap; canUndo: boolean };
/** A film not sorted yet. `skipped`: the owner skipped it in the quick sort. */
export type UnsortedItem = Changeable & { card: MyFilms["unsorted"][number]; skipped: boolean };
export type View = {
  ranking: RankItem[];
  unsorted: UnsortedItem[];
  taste: string[];
  part: Part;
  /** Counts full reads, so the screen can go back to the top for a new one. */
  generation: number;
  /** A list has been loaded since the page opened. */
  loaded: boolean;
  /** Waiting for the fresh lists after the tab opened. */
  loading: boolean;
  /** The load failed and there is nothing to show instead. */
  loadFailed: "offline" | "error" | null;
  /** The load failed and the older lists are shown. */
  offline: boolean;
  /** "Continue sorting" is being saved, or its save failed. */
  continuing: boolean;
  continueFailed: boolean;
};
/** What the server renders: nothing is loaded there. */
export const emptyView: View = {
  ranking: [], unsorted: [], taste: [], part: "ranking", generation: 0, loaded: false, loading: true, loadFailed: null, offline: false,
  continuing: false, continueFailed: false,
};

/** What My films tells the other screens' stores, or asks of them. Passed in, so tests can use their own. */
export type Others = {
  /** The film was changed here: the quick sort drops it from its Undo history and its queue. */
  forgetInSort(id: number): void;
  /** The film left the ranking: no duel pair may hold it. */
  forgetInDuels(id: number): void;
  /** Saves that dueling is off. */
  stopDueling(): Promise<Left>;
};

const rankItem = (card: MyFilms["ranking"][number]): RankItem => ({ card, tap: card.tap, gone: null, premiseHidden: false, notSaved: false, canUndo: false });
const unsortedItem = (card: MyFilms["unsorted"][number]): UnsortedItem => ({ card, skipped: card.skipped, gone: null, premiseHidden: false, notSaved: false });
const sortedPlace = (tap: Tap): Place => ({ state: "sorted", tap, skipped: false });

/**
 * My films. It loads when the tab shows, and each time it is shown again, with a loading state until the fresh lists
 * are there. An answer shows at once and is saved in the background through `queue`, shared with the other screens. When
 * saves are done the ranking and the taste are read again, and the film moves to its place. Films with `gone` ("isn't ranked
 * any more", "You loved X") stay in the lists, for Undo, until the ranking is read again, or until the screen is opened again for Unsorted.
 */
export function createMyFilmsStore(queue: SaveQueue, adds: AddStore, others: Others) {
  let view = emptyView;
  const listeners = new Set<() => void>();
  let shown = false;
  /** Count loads and reads after saves, so only the newest of each may apply. A load makes the reads before it stale. */
  let loads = 0;
  let reads = 0;
  /** A read was asked for the ranking too, and none has done it yet. */
  let wantRanking = false;
  /** A film was added from the search while the load was on its way: the load may not hold it. */
  let staleLoad = false;
  /** A row is open: the ranking and Unsorted may not move. */
  let holding = false;
  /** A read that landed while a row was open, and how many changes had been made when it was done. */
  let aside: { fresh: MyFilms; at: number } | null = null;

  function set(patch: Partial<View>) {
    view = { ...view, ...patch };
    listeners.forEach((listener) => listener());
  }
  const rankChanges = createChanges<RankItem>(queue, { items: () => view.ranking, setItems: (ranking) => set({ ranking }) }, { fields: ["gone", "tap"] });
  const unsortedChanges = createChanges<UnsortedItem>(queue, { items: () => view.unsorted, setItems: (unsorted) => set({ unsorted }) });
  const changes = { count: () => rankChanges.count() + unsortedChanges.count() };
  const read = () => call<MyFilms>("/api/my-films");

  async function load(): Promise<void> {
    const mine = ++loads;
    reads++;
    let fresh: MyFilms | null;
    try {
      fresh = await readWhenIdle(queue, changes, () => shown && mine === loads, read);
    } catch (error) {
      if (!shown || mine !== loads || leaving(error)) return;
      // Keep the older lists when there are some.
      if (view.loaded) set({ loading: false, offline: true });
      else set({ loading: false, loadFailed: error instanceof Offline ? "offline" : "error" });
      return;
    }
    if (!fresh) return;
    rankChanges.reset();
    unsortedChanges.reset();
    wantRanking = false;
    aside = null;
    set({
      ranking: fresh.ranking.map(rankItem),
      unsorted: fresh.unsorted.map(unsortedItem),
      taste: fresh.taste,
      generation: view.generation + 1,
      loaded: true,
      loading: false,
      loadFailed: null,
      offline: false,
    });
    if (staleLoad) {
      staleLoad = false;
      void refresh(true);
    }
  }

  /**
   * Reads again once no save is running. The taste is always taken. The ranking is only when asked (`ranking`), so a film
   * just taken out keeps its place and its Undo. Films new in Unsorted go on top, and the rest stays as it is.
   */
  async function refresh(ranking: boolean) {
    if (!shown || view.loading) return;
    wantRanking ||= ranking;
    const mine = ++reads;
    const loadNow = loads;
    let fresh: MyFilms | null;
    try {
      fresh = await readWhenIdle(queue, changes, () => shown && mine === reads && loadNow === loads, read);
    } catch (error) {
      // The screen stays as it is, and the next opening reads again. With no answer at all the owner is told.
      if (shown && mine === reads && loadNow === loads && error instanceof Offline) set({ offline: true });
      return;
    }
    if (!fresh) return;
    // The taste is a plain list that may change at any time. The ranking and Unsorted wait for the open row to close.
    set({ taste: fresh.taste, offline: false });
    if (!wantRanking) return;
    if (holding) aside = { fresh, at: changes.count() };
    else applyRanking(fresh);
  }

  function applyRanking(fresh: MyFilms) {
    aside = null;
    wantRanking = false;
    // A film whose save failed keeps its message through a read caused by another film.
    const unsaved = new Set(view.ranking.filter((i) => i.notSaved).map((i) => i.card.id));
    const patch: Partial<View> = { ranking: fresh.ranking.map((card) => ({ ...rankItem(card), notSaved: unsaved.has(card.id) })) };
    // Films new in Unsorted go on top, and the rest stays as it is.
    const have = new Set(view.unsorted.map((i) => i.card.id));
    const news = fresh.unsorted.filter((f) => !have.has(f.id)).map(unsortedItem);
    if (news.length > 0) patch.unsorted = [...news, ...view.unsorted];
    set(patch);
  }

  /** A save worked: read again when all are done. Not waited for: the read waits for this very save. */
  const saved = (ranking: boolean) => () => void refresh(ranking);

  adds.onSettled(({ held }) => {
    // Adds to the watchlist show nothing here.
    if (!held || !shown || (held.state !== "sorted" && held.state !== "unsorted")) return;
    if (view.loading) staleLoad = true;
    else void refresh(true);
  });

  const rankOf = (id: number) => view.ranking.find((i) => i.card.id === id && !i.gone);
  const unsortedOf = (id: number) => view.unsorted.find((i) => i.card.id === id && !i.gone);
  const outOfYourFilms = (title: string) => `${title} is out of your films`;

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
      reads++;
      staleLoad = false;
      holding = false;
      aside = null;
      // Already loading when the tab shows again, so the old lists are never on screen or tapped.
      set({ loading: true });
    },
    /** For "Try again". */
    retry() {
      set({ loading: true, loadFailed: null });
      void load();
    },
    setPart: (part: Part) => set({ part }),
    /**
     * A row is open (true) or none is (false). While one is open the lists do not move under the owner's finger: a read that
     * lands is put aside, and when the row closes the newest result is used.
     */
    holdRows(on: boolean) {
      if (on === holding) return;
      holding = on;
      if (on || !aside) return;
      const { fresh, at } = aside;
      aside = null;
      // A change made since means the result may be out of date: read again.
      if (at === changes.count() && queue.pending() === 0) applyRanking(fresh);
      else void refresh(true);
    },

    /** A film in the ranking gets another answer. */
    answer(id: number, tap: Tap) {
      const item = rankOf(id);
      if (!item || item.tap === tap) return;
      others.forgetInSort(id);
      rankChanges.change(id, { tap }, () => saveFilm(id, sortedPlace(tap)).then(saved(true)));
    },
    /** "Don't rank it": still seen, so Undo works, and the film can be restored in Settings. */
    unrank(id: number) {
      const item = rankOf(id);
      if (!item) return;
      others.forgetInSort(id);
      others.forgetInDuels(id);
      const text = `${item.card.title} isn't ranked any more. You can restore it in Settings`;
      rankChanges.change(id, { gone: text, canUndo: true }, () => saveFilm(id, { state: "unranked", tap: item.tap, skipped: false }).then(saved(false)));
    },
    /** "I haven't seen it": the duels are deleted, so there is no Undo. */
    remove(id: number) {
      const item = rankOf(id);
      if (!item) return;
      others.forgetInSort(id);
      others.forgetInDuels(id);
      rankChanges.change(id, { gone: outOfYourFilms(item.card.title), canUndo: false }, () => saveFilm(id, nonePlace).then(saved(false)));
    },
    /** Undo of "Don't rank it". */
    restore(id: number) {
      const item = view.ranking.find((i) => i.card.id === id && i.gone && i.canUndo);
      if (!item) return;
      others.forgetInSort(id);
      rankChanges.change(id, { gone: null }, () => saveFilm(id, sortedPlace(item.tap)).then(saved(false)));
    },

    /** A film not sorted yet gets an answer. */
    sortUnsorted(id: number, tap: Tap) {
      const item = unsortedOf(id);
      if (!item) return;
      const place = sortedPlace(tap);
      others.forgetInSort(id);
      unsortedChanges.change(id, { gone: seenText(item.card.title, place) }, () => saveFilm(id, place).then(saved(true)));
    },
    removeUnsorted(id: number) {
      const item = unsortedOf(id);
      if (!item) return;
      others.forgetInSort(id);
      unsortedChanges.change(id, { gone: outOfYourFilms(item.card.title) }, () => saveFilm(id, nonePlace).then(saved(true)));
    },
    /** Puts the film back as unsorted, skipped as it was. */
    undoUnsorted(id: number) {
      const item = view.unsorted.find((i) => i.card.id === id && i.gone);
      if (!item) return;
      others.forgetInSort(id);
      others.forgetInDuels(id);
      unsortedChanges.change(id, { gone: null }, () => saveFilm(id, { state: "unsorted", tap: null, skipped: item.skipped }).then(saved(true)));
    },

    /** "Continue sorting": dueling is saved as off, and the answer is known here before the page changes. */
    async continueSorting(): Promise<Left> {
      set({ continuing: true, continueFailed: false });
      const result = await others.stopDueling();
      set({ continuing: false, continueFailed: result === "failed" });
      return result;
    },
  };
}

/** One store for the whole page load, so saves that are running survive leaving the tab, and so does the part chosen. Making it loads nothing. */
export const myFilmsStore = createMyFilmsStore(pageQueue, addStore, {
  forgetInSort: (id) => sortStore.forget(id),
  forgetInDuels: (id) => duelStore.forget(id),
  stopDueling: () => sortStore.stopDueling(),
});
