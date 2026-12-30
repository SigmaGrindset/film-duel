import type { Place } from "@/server/library";
import { call } from "./api";
import { leaving } from "./film-changes";

/** A new film's details and rating come from large files, so an add may take a while. */
const GIVES_UP_AFTER = 65_000;

/** `adding`: it is running. `failed`: it did not work, and "Try again" is on the watchlist. */
export type AddRow = { id: number; title: string; place: Place; status: "adding" | "failed" };
export type AddResult = "added" | "already" | "failed" | "left";
export type AddView = { rows: AddRow[] };
/** All adds of a film are done. `result` is the last one's; `held` is where an add that worked put the film, last one wins, or null. */
export type Settled = { id: number; result: AddResult; held: Place | null };

/**
 * Adds films from the search. They run beside the save queue, so a slow one holds up no other save. Adds of different
 * films run at the same time, two for the same film one after the other. The rows are what the watchlist says about
 * them: "Adding X", and "Couldn't add X" until a new try works. Lives for the whole page load, so leaving the page loses nothing.
 * While another add for a film waits, the end of an earlier one changes nothing: the screens are told when the last is done.
 */
export function createAddStore() {
  let view: AddView = { rows: [] };
  const listeners = new Set<() => void>();
  const settled = new Set<(settled: Settled) => void>();
  /** Per film with adds not done: how many, and where an add that worked put it. */
  const open = new Map<number, { pending: number; held: Place | null }>();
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
    const mine = open.get(film.id) ?? { pending: 0, held: null };
    mine.pending++;
    open.set(film.id, mine);
    /** One add is done. Only the last one for the film changes the screens. */
    const done = (result: AddResult): AddResult => {
      if (--mine.pending > 0) return result;
      open.delete(film.id);
      if (result === "failed") setRows(mark({ ...film, place, status: "failed" }));
      else setRows(without(film.id));
      if (result !== "left") settled.forEach((listener) => listener({ id: film.id, result, held: mine.held }));
      return result;
    };
    const run = async (): Promise<AddResult> => {
      try {
        const { result } = await call<{ result: "added" | "already" }>(`/api/library/${film.id}`, { method: "POST", body: place, giveUpAfter: GIVES_UP_AFTER });
        if (result === "added") mine.held = place;
        return done(result);
      } catch (error) {
        return done(leaving(error) ? "left" : "failed");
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
    /** `listener` is told when the last add of a film is done. Nothing is told when the browser is leaving for the login. */
    onSettled(listener: (settled: Settled) => void) {
      settled.add(listener);
      return () => void settled.delete(listener);
    },
  };
}
export type AddStore = ReturnType<typeof createAddStore>;

export const addStore = createAddStore();
