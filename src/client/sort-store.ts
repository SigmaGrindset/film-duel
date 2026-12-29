import type { SortState } from "@/taste/types";
import { call, Offline } from "./api";
import { createSaveQueue } from "./save-queue";
import { answer, placeFor, putBack, takeBack, unsortedPlace, type Choice, type Sort } from "./sort-state";

export type View = { sort: Sort | null; loadFailed: "offline" | "error" | null; notSaved: boolean; starting: boolean };

const save = (filmId: number, place: object) => call(`/api/library/${filmId}`, { method: "PUT", body: place });

/**
 * The quick sort's data. It loads when the screen shows (again each time it is shown again), answers at once and saves
 * in the background. An answer that fails to save is taken back, with the counts.
 */
export function createSortStore() {
  let view: View = { sort: null, loadFailed: null, notSaved: false, starting: false };
  const listeners = new Set<() => void>();
  let shown = false;
  /** Counts answers, so a load can tell that one was made while it waited. */
  let answers = 0;
  /** A load was thrown away because saves were running, so it must be done again when they finish. */
  let behind = false;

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
    const saving = queue.pending() > 0;
    try {
      const fresh = await call<SortState>("/api/sort");
      if (!shown) return;
      // This answer may have been read before taps that are still being saved, so it must not replace them.
      if (saving || queue.pending() > 0 || answers !== started) {
        if (queue.pending() === 0) await load();
        else behind = true;
        return;
      }
      set({ sort: { ...fresh, history: view.sort?.history ?? [] }, loadFailed: null });
    } catch (error) {
      // Keep what is on screen when only a refresh failed.
      if (shown && !view.sort) set({ loadFailed: error instanceof Offline ? "offline" : "error" });
    }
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
      const made = view.sort && answer(view.sort, choice);
      if (!made) return;
      answers++;
      set({ sort: made.sort, notSaved: false });
      queue.add(
        () => save(made.entry.film.id, placeFor(choice)),
        () => set({ sort: takeBack(current(), made.entry), notSaved: true }),
      );
    },
    undo() {
      const entry = view.sort?.history.at(-1);
      if (!view.sort || !entry) return;
      answers++;
      set({ sort: takeBack(view.sort, entry), notSaved: false });
      queue.add(
        () => save(entry.film.id, unsortedPlace),
        () => set({ sort: putBack(current(), entry), notSaved: true }),
      );
    },
    async startDueling() {
      set({ starting: true, notSaved: false });
      try {
        await call("/api/sort", { method: "PUT", body: { dueling: true } });
        set({ sort: { ...current(), dueling: true }, starting: false });
      } catch {
        set({ starting: false, notSaved: true });
      }
    },
  };
}
