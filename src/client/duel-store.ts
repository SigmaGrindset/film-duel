import type { FilmTile } from "@/taste/types";
import { ApiError, call, Offline } from "./api";
import { createOutbox, memoryStorage, type Op } from "./duel-outbox";
import { pageQueue, type SaveQueue } from "./save-queue";

export type Pair = [FilmTile, FilmTile];
export type Winner = "a" | "b" | "draw";
/**
 * `pairs[0]` is on screen. `loading`: nothing to show yet. `failed`: the first load did not work. `stalled`: the pairs ran out
 * and no more could be fetched. `few`: fewer than 2 sorted films. `offline`: the last request got no answer.
 */
export type DuelView = {
  pairs: Pair[];
  status: "loading" | "failed" | "stalled" | "few" | "ready";
  failure: "offline" | "error" | null;
  offline: boolean;
  canUndo: boolean;
};
export const emptyView: DuelView = { pairs: [], status: "loading", failure: null, offline: false, canUndo: false };

/** Taps are ignored this long after a new pair appears, so a double tap can't answer the next pair by accident. */
const QUIET_MS = 250;
/** Pairs held behind the one on screen. */
const BEHIND = 5;
/** Waits after a failed request for pairs. The last one repeats. */
const DELAYS = [2000, 5000, 15_000];

const leaving = (error: unknown) => error instanceof ApiError && error.leaving;
const key = ([a, b]: { id: number }[]) => `${a.id}-${b.id}`;

function browserStorage(): Storage {
  try {
    return window.localStorage;
  } catch {
    return memoryStorage();
  }
}

type Deps = { storage?: () => Storage; listen?: (onSignal: () => void) => void; queue?: SaveQueue };

/**
 * The duel's data. It holds the pair on screen and some behind it, answers at once, and hands answers to the outbox, which
 * sends them in the background. It loads pairs when the screen shows, and again each time it is shown again.
 */
export function createDuelStore({ storage = browserStorage, listen, queue = pageQueue }: Deps = {}) {
  let view = emptyView;
  const listeners = new Set<() => void>();
  let shown = false;
  /** Answers made since the page opened, for Undo. */
  const history: { id: string; pair: Pair }[] = [];
  let quietUntil = 0;
  /** Counts requests for pairs, so only the newest one may apply. */
  let loads = 0;
  let fetching = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** A request has worked, so a later empty list is the truth and a failure is not the first one. */
  let loaded = false;
  let outbox: ReturnType<typeof createOutbox> | null = null;

  /** The last request failed, and how. Only shown when there is no pair to show instead. */
  let lastFailure: "offline" | "error" | null = null;
  /** The server had no pairs to give: fewer than 2 sorted films. */
  let empty = false;

  function set(patch: Partial<DuelView>) {
    view = { ...view, ...patch };
    const failure = view.pairs.length === 0 ? lastFailure : null;
    const status = view.pairs.length > 0 ? "ready" : failure ? (loaded ? "stalled" : "failed") : empty ? "few" : "loading";
    view = { ...view, failure, status, canUndo: history.length > 0 };
    listeners.forEach((l) => l());
  }

  async function sendOp(op: Op) {
    try {
      if (op.type === "answer") await call("/api/duels", { method: "POST", body: { id: op.id, a: op.a, b: op.b, winner: op.winner } });
      else await call(`/api/duels/${op.id}`, { method: "DELETE" });
      if (view.offline) set({ offline: false });
    } catch (error) {
      if (error instanceof Offline && !view.offline) set({ offline: true });
      throw error;
    }
  }
  const getOutbox = () => {
    if (outbox) return outbox;
    let where: Storage;
    try {
      where = storage();
    } catch {
      where = memoryStorage();
    }
    return (outbox = createOutbox(where, sendOp, listen));
  };

  function stopTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  /** Fetches more pairs when fewer than 5 are behind the one on screen. */
  async function topUp() {
    if (!shown || fetching || view.pairs.length > BEHIND) return;
    fetching = true;
    stopTimer();
    const mine = ++loads;
    // Pairs that are held, and pairs of answers not yet saved, count as just met.
    const answered = getOutbox().waiting().flatMap((op) => (op.type === "answer" ? [`${op.a}-${op.b}`] : []));
    const waiting = [...view.pairs.map(key), ...answered].join(",");
    try {
      const { pairs } = await call<{ pairs: Pair[] }>(`/api/duels${waiting ? `?waiting=${waiting}` : ""}`);
      if (!shown || mine !== loads) return;
      loaded = true;
      failures = 0;
      const held = new Set(view.pairs.map(key));
      const fresh = pairs.filter((p) => !held.has(key(p)));
      empty = pairs.length === 0;
      lastFailure = null;
      set({ pairs: [...view.pairs, ...fresh], offline: false });
    } catch (error) {
      if (!shown || mine !== loads) return;
      if (!leaving(error)) {
        lastFailure = error instanceof Offline ? "offline" : "error";
        set({ offline: error instanceof Offline });
      }
      timer = setTimeout(() => void topUp(), DELAYS[Math.min(failures++, DELAYS.length - 1)]);
    } finally {
      if (mine === loads) fetching = false;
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
      // Films may have changed on another tab: keep the pair on screen and ask again for the rest.
      loads++;
      fetching = false;
      stopTimer();
      lastFailure = null;
      set({ pairs: view.pairs.slice(0, 1) });
      // A film just taken out or sorted in My films may still be saving: ask once those saves are done, so the pairs
      // are right. Held pairs show meanwhile, and answering and the later requests are not held up.
      if (queue.pending() === 0) void topUp();
      else {
        const mine = loads;
        void queue.idle().then(() => {
          if (shown && mine === loads) void topUp();
        });
      }
    },
    hide() {
      shown = false;
      loads++;
      fetching = false;
      stopTimer();
    },
    retry() {
      lastFailure = null;
      set({});
      failures = 0;
      fetching = false;
      void topUp();
    },
    choose(winner: Winner) {
      const [a, b] = view.pairs[0] ?? [];
      if (!a || !b || Date.now() < quietUntil) return;
      const id = crypto.randomUUID();
      quietUntil = Date.now() + QUIET_MS;
      history.push({ id, pair: view.pairs[0] });
      set({ pairs: view.pairs.slice(1) });
      getOutbox().add({ type: "answer", id, a: a.id, b: b.id, winner });
      void topUp();
    },
    undo() {
      const last = history.at(-1);
      if (!last || Date.now() < quietUntil) return;
      history.pop();
      quietUntil = Date.now() + QUIET_MS;
      set({ pairs: [last.pair, ...view.pairs] });
      getOutbox().add({ type: "undo", id: last.id });
    },
    /** A film left the ranking in My films: pairs with it go, also the one on screen, and answers with it can't be undone. */
    forget(id: number) {
      const has = (pair: Pair) => pair.some((f) => f.id === id);
      const before = history.length;
      for (let at = history.length - 1; at >= 0; at--) if (has(history[at].pair)) history.splice(at, 1);
      if (history.length === before && !view.pairs.some(has)) return;
      set({ pairs: view.pairs.filter((pair) => !has(pair)) });
      // Not on screen now: the next time the tab shows it asks again.
      void topUp();
    },
    /** Sends what waits, when the Duel tab shows (also when it shows the quick sort). */
    flush: () => getOutbox().flush(),
  };
}

/** One store for the whole page load, so the Undo history and unsent answers survive leaving the tab. Making it loads nothing. */
export const duelStore = createDuelStore();
