import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ApiError, Offline } from "./api";
import { createOutbox, memoryStorage, type Op } from "./duel-outbox";

const answer = (id: string): Op => ({ type: "answer", id, a: 1, b: 2, winner: "a" });
const undo = (id: string): Op => ({ type: "undo", id });
const ids = (ops: Op[]) => ops.map((op) => `${op.type}:${op.id}`);

/** A pretend server connection: every send waits until the test answers it. */
function connection() {
  const sent: Op[] = [];
  const pending: { resolve(): void; reject(error: unknown): void }[] = [];
  let active = 0;
  let mostAtOnce = 0;
  const send = (op: Op) => {
    sent.push(op);
    mostAtOnce = Math.max(mostAtOnce, ++active);
    return new Promise<void>((resolve, reject) => {
      pending.push({
        resolve: () => {
          active--;
          resolve();
        },
        reject: (error) => {
          active--;
          reject(error);
        },
      });
    });
  };
  return { send, sent, pending, mostAtOnce: () => mostAtOnce };
}
/** Sends that work at once. */
const working = () => {
  const sent: Op[] = [];
  return { sent, send: async (op: Op) => void sent.push(op) };
};
/** Sends that fail with the same error every time. */
const failing = (error: unknown) => async () => {
  throw error;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the outbox", () => {
  test("sends in order, one at a time", async () => {
    const link = connection();
    const outbox = createOutbox(memoryStorage(), link.send, () => {});
    outbox.add(answer("1"));
    outbox.add(answer("2"));
    outbox.add(answer("3"));
    for (const n of [1, 2, 3]) {
      await vi.waitFor(() => expect(link.sent.length).toBe(n));
      expect(link.sent.at(-1)!.id).toBe(String(n));
      link.pending[n - 1].resolve();
    }
    await vi.waitFor(() => expect(outbox.waiting()).toEqual([]));
    expect(link.mostAtOnce()).toBe(1);
  });

  test("keeps answers through a lost connection and a restart", async () => {
    const storage = memoryStorage();
    const first = createOutbox(storage, failing(new Offline()), () => {});
    first.add(answer("1"));
    await first.flush();
    expect(first.waiting()).toEqual([answer("1")]);

    const later = working();
    const second = createOutbox(storage, later.send, () => {});
    expect(second.waiting()).toEqual([answer("1")]);
    await second.flush();
    expect(later.sent).toEqual([answer("1")]);
    expect(second.waiting()).toEqual([]);
    expect(createOutbox(storage, later.send, () => {}).waiting()).toEqual([]);
  });

  test("undo of an unsent answer sends nothing", async () => {
    const link = working();
    const outbox = createOutbox(memoryStorage(), link.send, () => {});
    outbox.add(answer("1"));
    outbox.add(undo("1"));
    expect(outbox.waiting()).toEqual([]);
    await outbox.flush();
    expect(link.sent).toEqual([]);
  });

  test("undo of an answer that was never tried, waiting behind one that failed, removes it and sends nothing", async () => {
    const storage = memoryStorage();
    let works = false;
    const sent: string[] = [];
    const outbox = createOutbox(
      storage,
      async (op) => {
        sent.push(`${op.type}:${op.id}`);
        if (!works) throw new Offline();
      },
      () => {},
    );
    outbox.add(answer("1"));
    await vi.advanceTimersByTimeAsync(0);
    // Waiting for a retry, so this one is not tried.
    outbox.add(answer("2"));
    outbox.add(undo("2"));
    expect(outbox.waiting()).toEqual([answer("1")]);
    works = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual(["answer:1", "answer:1"]);
    expect(outbox.waiting()).toEqual([]);
  });

  test("undo of an answer that was tried keeps it and puts the undo behind it", async () => {
    const storage = memoryStorage();
    const outbox = createOutbox(storage, failing(new Offline()), () => {});
    outbox.add(answer("1"));
    await outbox.flush();
    outbox.add(undo("1"));
    expect(ids(outbox.waiting())).toEqual(["answer:1", "undo:1"]);

    const link = working();
    const later = createOutbox(storage, link.send, () => {});
    await later.flush();
    expect(ids(link.sent)).toEqual(["answer:1", "undo:1"]);
  });

  test("whether an answer was tried is remembered through a restart", async () => {
    const storage = memoryStorage();
    const first = createOutbox(storage, failing(new Offline()), () => {});
    first.add(answer("1"));
    await first.flush();

    const second = createOutbox(storage, failing(new Offline()), () => {});
    second.add(undo("1"));
    expect(ids(second.waiting())).toEqual(["answer:1", "undo:1"]);
  });

  test("it is remembered before the send, so a restart during a send knows too", async () => {
    const storage = memoryStorage();
    const link = connection();
    const first = createOutbox(storage, link.send, () => {});
    first.add(answer("1"));
    await vi.waitFor(() => expect(link.sent.length).toBe(1));
    // The page is closed here: the send never finished.
    const second = createOutbox(storage, failing(new Offline()), () => {});
    second.add(undo("1"));
    expect(ids(second.waiting())).toEqual(["answer:1", "undo:1"]);
  });

  test("undo while the answer is being sent keeps both, answer first", async () => {
    const link = connection();
    const outbox = createOutbox(memoryStorage(), link.send, () => {});
    outbox.add(answer("1"));
    await vi.waitFor(() => expect(link.sent.length).toBe(1));
    outbox.add(undo("1"));
    expect(link.sent.length).toBe(1);
    link.pending[0].resolve();
    await vi.waitFor(() => expect(link.sent.length).toBe(2));
    expect(ids(link.sent)).toEqual(["answer:1", "undo:1"]);
    link.pending[1].resolve();
    await vi.waitFor(() => expect(outbox.waiting()).toEqual([]));
  });

  test("undo of an answer the server already confirmed sends the undo", async () => {
    const link = working();
    const outbox = createOutbox(memoryStorage(), link.send, () => {});
    outbox.add(answer("1"));
    await outbox.flush();
    outbox.add(undo("1"));
    await outbox.flush();
    expect(link.sent).toEqual([answer("1"), undo("1")]);
    expect(outbox.waiting()).toEqual([]);
  });

  test("an answer the server refuses with 400 is dropped, and the next one still goes", async () => {
    const sent: string[] = [];
    const outbox = createOutbox(
      memoryStorage(),
      async (op) => {
        sent.push(op.id);
        if (op.id === "1") throw new ApiError(400);
      },
      () => {},
    );
    outbox.add(answer("1"));
    outbox.add(answer("2"));
    await outbox.flush();
    expect(sent).toEqual(["1", "2"]);
    expect(outbox.waiting()).toEqual([]);
  });

  test.each([401, 403, 408, 429, 500, 503])("a %i keeps the answer", async (status) => {
    const outbox = createOutbox(memoryStorage(), failing(new ApiError(status)), () => {});
    outbox.add(answer("1"));
    await outbox.flush();
    expect(outbox.waiting()).toEqual([answer("1")]);
  });

  test.each([404, 409, 422])("a %i drops the answer", async (status) => {
    const outbox = createOutbox(memoryStorage(), failing(new ApiError(status)), () => {});
    outbox.add(answer("1"));
    await outbox.flush();
    expect(outbox.waiting()).toEqual([]);
  });

  test("two flushes at the same time never send an operation twice", async () => {
    const link = connection();
    const outbox = createOutbox(memoryStorage(), link.send, () => {});
    outbox.add(answer("1"));
    const second = outbox.flush();
    const third = outbox.flush();
    await vi.waitFor(() => expect(link.sent.length).toBe(1));
    link.pending[0].resolve();
    await Promise.all([second, third]);
    expect(link.sent.length).toBe(1);
  });
});

describe("storage that does not work", () => {
  test("garbage in storage starts empty", () => {
    for (const text of ["not json", "{}", '[{"type":"nope"}]', '"x"', "null"]) {
      const storage = memoryStorage();
      storage.setItem("film-duel-outbox", text);
      expect(createOutbox(storage, working().send, () => {}).waiting()).toEqual([]);
    }
  });

  test("storage that throws when read starts empty and when written keeps working from memory", async () => {
    const broken = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("full");
      },
    } as unknown as Storage;
    const link = working();
    const outbox = createOutbox(broken, link.send, () => {});
    outbox.add(answer("1"));
    outbox.add(answer("2"));
    await outbox.flush();
    expect(link.sent.map((op) => op.id)).toEqual(["1", "2"]);

    const offline = createOutbox(broken, failing(new Offline()), () => {});
    offline.add(answer("3"));
    await offline.flush();
    expect(offline.waiting()).toEqual([answer("3")]);
  });
});

describe("retries", () => {
  test("after 2, 5 and 15 seconds, then every 15, and a success starts the delays over", async () => {
    let works = false;
    const attempts: number[] = [];
    const outbox = createOutbox(
      memoryStorage(),
      async () => {
        attempts.push(Date.now());
        if (!works) throw new Offline();
      },
      () => {},
    );
    const start = Date.now();
    outbox.add(answer("1"));
    await vi.advanceTimersByTimeAsync(0);
    for (const seconds of [2, 5, 15, 15, 15]) await vi.advanceTimersByTimeAsync(seconds * 1000);
    expect(attempts.map((at) => (at - start) / 1000)).toEqual([0, 2, 7, 22, 37, 52]);

    works = true;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(outbox.waiting()).toEqual([]);

    // Fails again: the delays begin at 2 seconds again.
    works = false;
    attempts.length = 0;
    const again = Date.now();
    outbox.add(answer("2"));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(attempts.map((at) => (at - again) / 1000)).toEqual([0, 2]);
  });

  test("no timer runs while nothing waits", async () => {
    const outbox = createOutbox(memoryStorage(), working().send, () => {});
    outbox.add(answer("1"));
    await outbox.flush();
    expect(vi.getTimerCount()).toBe(0);

    let works = false;
    const flaky = createOutbox(memoryStorage(), async () => void (works || (await Promise.reject(new Offline()))), () => {});
    flaky.add(answer("1"));
    await flaky.flush();
    expect(vi.getTimerCount()).toBe(1);
    works = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(flaky.waiting()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a new answer while waiting for a retry does not send at once", async () => {
    const link = connection();
    const outbox = createOutbox(memoryStorage(), link.send, () => {});
    outbox.add(answer("1"));
    await vi.waitFor(() => expect(link.sent.length).toBe(1));
    link.pending[0].reject(new Offline());
    await vi.advanceTimersByTimeAsync(0);
    outbox.add(answer("2"));
    await vi.advanceTimersByTimeAsync(0);
    expect(link.sent.length).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(link.sent.length).toBe(2);
  });

  test("the browser coming back online, or the screen showing again, sends at once", async () => {
    let signal = () => {};
    let works = false;
    const attempts: string[] = [];
    const outbox = createOutbox(
      memoryStorage(),
      async (op) => {
        attempts.push(op.id);
        if (!works) throw new Offline();
      },
      (onSignal) => void (signal = onSignal),
    );
    outbox.add(answer("1"));
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts.length).toBe(1);
    works = true;
    signal();
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts.length).toBe(2);
    expect(outbox.waiting()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
