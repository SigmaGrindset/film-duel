import type { Place } from "@/server/library";
import { call } from "./api";
import { leaving } from "./film-changes";

/** A new film's details and rating come from large files, so an add may take a while. */
const GIVES_UP_AFTER = 65_000;

/** `adding`: it is running. `failed`: it did not work, and "Try again" is on the watchlist. */
export type AddRow = { id: number; title: string; place: Place; status: "adding" | "failed" };
export type AddResult = "added" | "already" | "failed" | "left";
export type AddView = { rows: AddRow[] };

/**
 * Adds films from the search. They run beside the save queue, so a slow one holds up no other save. Adds of different
 * films run at the same time, two for the same film one after the other. The rows are what the watchlist says about
 * them: "Adding X", and "Couldn't add X" until a new try works. Lives for the whole page load, so leaving the page loses nothing.
 */
export function createAddStore() {
  let view: AddView = { rows: [] };
  const listeners = new Set<() => void>();
  const added = new Set<(id: number, place: Place) => void>();
  /** Per film, the last add that was asked for. */
  const tails = new Map<number, Promise<unknown>>();

  function setRows(change: (rows: AddRow[]) => AddRow[]) {
    view = { rows: change(view.rows) };
    listeners.forEach((listener) => listener());
  }
  const without = (id: number) => (rows: AddRow[]) => rows.filter((r) => r.id !== id);
  const mark = (row: AddRow) => (rows: AddRow[]) => (rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row]);

  function add(film: { id: number; title: string }, place: Place): Promise<AddResult> {
    // A watchlist add says so on the watchlist. A film that already has a row follows its latest try.
    if (place.state === "watchlist" || view.rows.some((r) => r.id === film.id)) setRows(mark({ ...film, place, status: "adding" }));
    const run = async (): Promise<AddResult> => {
      try {
        const { result } = await call<{ result: "added" | "already" }>(`/api/library/${film.id}`, { method: "POST", body: place, giveUpAfter: GIVES_UP_AFTER });
        setRows(without(film.id));
        if (result === "added") added.forEach((listener) => listener(film.id, place));
        return result;
      } catch (error) {
        if (leaving(error)) {
          setRows(without(film.id));
          return "left";
        }
        setRows(mark({ ...film, place, status: "failed" }));
        return "failed";
      }
    };
    const result = (tails.get(film.id) ?? Promise.resolve()).then(run);
    tails.set(film.id, result);
    return result;
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getView: () => view,
    add,
    /** "Try again" on a failed row. */
    retry(id: number) {
      const row = view.rows.find((r) => r.id === id && r.status === "failed");
      if (row) void add(row, row.place);
    },
    /** `listener` is told of each film that was added (not "already"), and where. */
    onAdded(listener: (id: number, place: Place) => void) {
      added.add(listener);
      return () => void added.delete(listener);
    },
  };
}
export type AddStore = ReturnType<typeof createAddStore>;

export const addStore = createAddStore();
