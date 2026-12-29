import type { FilmTile, SortState } from "@/taste/types";
import { ApiError, call, Offline } from "./api";
import { createSaveQueue } from "./save-queue";
import { answer, placeFor, settle, takeBack, unsortedPlace, type Choice, type Entry, type Sort } from "./sort-state";

export type View = { sort: Sort | null; loadFailed: "offline" | "error" | null; notSaved: boolean; starting: boolean };
/** What the server renders: nothing is loaded there. */
export const emptyView: View = { sort: null, loadFailed: null, notSaved: false, starting: false };

/** The browser is already on its way to the login, so the screen should stay quiet. */
const leaving = (error: unknown) => error instanceof ApiError && error.leaving;

const save = (filmId: number, place: object) => call(`/api/library/${filmId}`, { method: "PUT", body: place });

/**
 * The quick sort's data. It loads when the screen shows (again each time it is shown again), answers at once and saves
 * in the background. A film whose saves failed goes back to where the server last accepted it, with the counts.
 */
export function createSortStore() {
  let view = emptyView;
  const listeners = new Set<() => void>();
  let shown = false;
  /** Counts answers, so a load can tell that one was made while it waited. */
  let answers = 0;
  /** A load was thrown away because saves were running, so it must be done again when they finish. */
  let behind = false;
  /** Counts loads, so only the newest one may apply. */
  let loads = 0;
  /** Answers made so far, to keep the Undo history in order. */
  let made = 0;
  /** Per film: the answer the server last accepted (null: unsorted), and how many saves for it are not done. */
  const accepted = new Map<number, Entry | null>();
  const waiting = new Map<number, number>();

  const queue = createSaveQueue(() => {
    if (behind && shown) void load();
  });

  function set(patch: Partial<View>) {
    view = { ...view, ...patch };
    listeners.forEach((listener) => listener());
  }
  const current = () => view.sort!;

  async function load(): Promise<void> {
    behind = false;
    const started = answers;
    const mine = ++loads;
    const saving = queue.pending() > 0;
    try {
      const fresh = await call<SortState>("/api/sort");
      if (!shown || mine !== loads) return;
      // This answer may have been read before taps that are still being saved, so it must not replace them.
      if (saving || queue.pending() > 0 || answers !== started) {
        if (queue.pending() === 0) await load();
        else behind = true;
        return;
      }
      set({ sort: { ...fresh, history: view.sort?.history ?? [] }, loadFailed: null });
    } catch (error) {
      // Keep what is on screen when only a refresh failed.
      if (shown && mine === loads && !view.sort && !leaving(error)) set({ loadFailed: error instanceof Offline ? "offline" : "error" });
    }
  }

  /** Saves where a film goes. `before` is where the server holds it now, `after` where this save puts it. */
  function send(film: FilmTile, before: Entry | null, after: Entry | null, place: object) {
    const id = film.id;
    // With nothing waiting, what is on screen is what the server holds.
    if (!waiting.get(id)) accepted.set(id, before);
    waiting.set(id, (waiting.get(id) ?? 0) + 1);
    queue.add(
      async () => {
        try {
          await save(id, place);
          accepted.set(id, after);
        } finally {
          waiting.set(id, waiting.get(id)! - 1);
        }
      },
      (error) => {
        // A newer save for this film is still waiting and will say where it ends up.
        if (waiting.get(id)) return;
        const fixed = settle(current(), film, accepted.get(id) ?? null);
        if (fixed === current()) return;
        set({ sort: fixed, notSaved: !leaving(error) });
      },
    );
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getView: () => view,
    show() {
      shown = true;
      void load();
    },
    hide() {
      shown = false;
    },
    retry() {
      set({ loadFailed: null });
      void load();
    },
    choose(choice: Choice) {
      const made_ = view.sort && answer(view.sort, choice, ++made);
      if (!made_) return;
      const { entry } = made_;
      answers++;
      set({ sort: made_.sort, notSaved: false });
      send(entry.film, null, entry, placeFor(choice));
    },
    undo() {
      const entry = view.sort?.history.at(-1);
      if (!view.sort || !entry) return;
      answers++;
      set({ sort: takeBack(view.sort, entry), notSaved: false });
      send(entry.film, entry, null, unsortedPlace);
    },
    async startDueling() {
      set({ starting: true, notSaved: false });
      try {
        await call("/api/sort", { method: "PUT", body: { dueling: true } });
        set({ sort: { ...current(), dueling: true }, starting: false });
      } catch (error) {
        set({ starting: false, notSaved: !leaving(error) });
      }
    },
  };
}

/** One store for the whole page load, so saves that are running, the Undo history and a failure survive leaving the tab. Making it loads nothing. */
export const sortStore = createSortStore();
