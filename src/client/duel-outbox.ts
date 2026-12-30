import { ApiError } from "./api";

export type Op =
  | { type: "answer"; id: string; a: number; b: number; winner: "a" | "b" | "draw" }
  | { type: "undo"; id: string };

/** An answer is `tried` once a send was started for it: from then on the server may hold it, whatever the phone heard back. */
type Entry = Op & { tried?: true };

const KEY = "film-duel-outbox";
/** Waits after a failure. The last one repeats while something still waits. */
const DELAYS = [2000, 5000, 15_000];
/** A 4xx means the request itself is wrong, so sending it again can't help. These are about the moment or the login, not the request. */
const KEEP = [401, 403, 408, 429];

/** For when there is no storage, or it can't be written: the same object, kept in memory. */
export function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
    key: (n) => [...items.keys()][n] ?? null,
    get length() {
      return items.size;
    },
  };
}

/** Calls `onSignal` when a retry is worth trying now: the browser is online again, or the screen is visible again. */
function listenToBrowser(onSignal: () => void) {
  if (typeof window === "undefined") return;
  window.addEventListener("online", onSignal);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") onSignal();
  });
}

function read(storage: Storage): Entry[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is Entry =>
        typeof e?.id === "string" &&
        (e.type === "undo" || (e.type === "answer" && Number.isInteger(e.a) && Number.isInteger(e.b) && ["a", "b", "draw"].includes(e.winner))),
    );
  } catch {
    return [];
  }
}

const plain = (e: Entry): Op =>
  e.type === "answer" ? { type: "answer", id: e.id, a: e.a, b: e.b, winner: e.winner } : { type: "undo", id: e.id };

/**
 * Answers and undos waiting to reach the server. They are kept in `storage` through a lost connection, a login and a restart,
 * and sent one at a time in the order they were made, so an undo never leaves before its answer is confirmed. A failed send
 * is tried again after 2, 5 and 15 seconds, then every 15, and at once when `listen` says so. No timer runs while nothing waits.
 */
export function createOutbox(storage: Storage, send: (op: Op) => Promise<void>, listen: (onSignal: () => void) => void = listenToBrowser) {
  let entries = read(storage);
  let running: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;

  function save() {
    // Without storage the outbox still works from memory, it just doesn't survive a restart.
    try {
      storage.setItem(KEY, JSON.stringify(entries));
    } catch {}
  }

  function stopTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function flush(): Promise<void> {
    stopTimer();
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  }

  async function run() {
    while (entries.length > 0) {
      const entry = entries[0];
      if (entry.type === "answer" && !entry.tried) {
        // Before the send: if the page closes now, the next start knows the server may hold this answer.
        entry.tried = true;
        save();
      }
      try {
        await send(plain(entry));
      } catch (error) {
        const refused = error instanceof ApiError && error.status >= 400 && error.status < 500 && !KEEP.includes(error.status);
        if (!refused) {
          timer = setTimeout(() => void flush(), DELAYS[Math.min(failures++, DELAYS.length - 1)]);
          return;
        }
      }
      failures = 0;
      entries = entries.filter((e) => e !== entry);
      save();
    }
  }

  listen(() => {
    if (entries.length > 0) void flush();
  });

  return {
    add(op: Op) {
      if (op.type === "undo") {
        const answer = entries.find((e) => e.type === "answer" && e.id === op.id);
        if (answer && !(answer as Entry).tried) {
          // Never sent, so there is nothing to take back.
          entries = entries.filter((e) => e !== answer);
          save();
          return;
        }
        if (entries.some((e) => e.type === "undo" && e.id === op.id)) return;
      }
      entries.push({ ...op });
      save();
      // Waiting for a retry: the delays decide, so a dead connection isn't hit by every tap.
      // A moment later, so an answer and its Undo made together never leave.
      queueMicrotask(() => {
        if (!timer) void flush();
      });
    },
    flush,
    waiting: (): Op[] => entries.map(plain),
  };
}
