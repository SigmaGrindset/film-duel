import type { Place } from "@/server/library";
import { ApiError, call } from "./api";
import type { SaveQueue } from "./save-queue";

/** The browser is already on its way to the login, so the screen should stay quiet. */
export const leaving = (error: unknown) => error instanceof ApiError && error.leaving;

export const watchlistPlace: Place = { state: "watchlist", tap: null, skipped: false };
export const hiddenPlace: Place = { state: "hidden", tap: null, skipped: false };
/** Where Undo sends a film in For you: as if it had never been answered. */
export const nonePlace: Place = { state: "none", tap: null, skipped: false };

/** What the message says after "Seen it" or "Watched". */
export const seenText = (name: string, place: Place) => {
  if (place.skipped || !place.tap) return `You've seen ${name}. Sort it later in My films`;
  return place.tap === "meh" ? `${name} was meh` : `You ${place.tap} ${name}`;
};

/** `undo`: the film goes back on the watchlist with the date it had. */
export const saveFilm = (id: number, place: Place, undo = false) =>
  call(`/api/library/${id}`, { method: "PUT", body: undo ? { ...place, undo } : place });

/** A film on a list screen: what the owner did with it since the list loaded. */
export type Changeable = {
  card: { id: number };
  /** What happened to the film ("Arrival is on your watchlist"). The card leaves the list and a message says it. Null: the card shows. */
  gone: string | null;
  premiseHidden: boolean;
  /** The last save for this film failed, and the card is as the server has it. */
  notSaved: boolean;
};

/**
 * What the list screens do with a film the owner changes: show it at once, save it through `queue`, and when a save
 * failed put the film back to what the server last accepted, with a message. `screen` reads and writes the items on screen.
 * `fields` are the fields of an item that the server holds, and so are put back: `gone` and `premiseHidden` unless said otherwise.
 */
export function createChanges<I extends Changeable>(
  queue: SaveQueue,
  screen: { items(): I[]; setItems(items: I[]): void },
  options: { fields?: (keyof I)[] } = {},
) {
  type Server = Partial<I>;
  const fields = options.fields ?? (["gone", "premiseHidden"] as (keyof I)[]);
  const held = (i: I): Server => Object.fromEntries(fields.map((f) => [f, i[f]])) as Server;
  /** Counts changes made on screen, so a load can tell that one was made while it waited. */
  let changes = 0;
  /** Per film: what the server last accepted, and how many saves for it are not done. */
  const accepted = new Map<number, Server>();
  const waiting = new Map<number, number>();
  /** Films with a failed save, and whether to say so. They are put back when their last save is done. */
  const failed = new Map<number, boolean>();

  return {
    count: () => changes,
    /** A fresh list is on screen: nothing is waiting for the server any more. */
    reset() {
      accepted.clear();
      waiting.clear();
      failed.clear();
    },
    /** Something else changed the film on the server (an add). Shows `after`, unless a save for the film waits: the owner's later tap wins. */
    settle(id: number, after: Server) {
      if (waiting.get(id)) return;
      screen.setItems(screen.items().map((i) => (i.card.id === id ? { ...i, ...after, notSaved: false } : i)));
    },
    /** Changes what is on screen for a film at once and saves it. `after` is what the server then holds; `save` is how it is told. */
    change(id: number, after: Server, save: () => Promise<unknown>) {
      const at = screen.items().findIndex((i) => i.card.id === id);
      if (at < 0) return;
      const now = screen.items()[at];
      // With nothing waiting, what is on screen is what the server holds.
      if (!waiting.get(id)) accepted.set(id, held(now));
      waiting.set(id, (waiting.get(id) ?? 0) + 1);
      changes++;
      const edit = (patch: Partial<I>) => screen.setItems(screen.items().map((i) => (i.card.id === id ? { ...i, ...patch } : i)));
      edit({ ...after, notSaved: false });
      const putBack = () => {
        if (waiting.get(id) || !failed.has(id)) return;
        const server = accepted.get(id)!;
        const now = screen.items().find((i) => i.card.id === id)!;
        // Say so only when the screen had to change: a tap that failed but was undone leaves nothing to say.
        const changed = fields.some((f) => now[f] !== server[f]);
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
    },
  };
}

/**
 * Reads a list once no save is running and none was made meanwhile, so a film just changed does not come back as it was.
 * Gives null when `wanted()` turned false. Throws what `read` throws.
 */
export async function readWhenIdle<T>(
  queue: SaveQueue,
  changes: { count(): number },
  wanted: () => boolean,
  read: () => Promise<T>,
): Promise<T | null> {
  for (;;) {
    // A list read while a save runs may still hold the film just answered.
    await queue.idle();
    if (!wanted()) return null;
    const started = changes.count();
    const fresh = await read();
    if (!wanted()) return null;
    if (queue.pending() > 0 || changes.count() !== started) continue;
    return fresh;
  }
}
