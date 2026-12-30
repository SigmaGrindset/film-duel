import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { memoryStorage } from "./duel-outbox";
import { createDuelStore } from "./duel-store";
import { createSaveQueue } from "./save-queue";

const film = (id: number) => ({ id, title: `Film ${id}`, year: 2000, posterPath: null });
const pair = (n: number) => [film(2 * n + 1), film(2 * n + 2)];
let next: number;
let gets: string[];
let posts: number;

beforeEach(() => {
  vi.useFakeTimers();
  next = 0;
  gets = [];
  posts = 0;
  vi.stubGlobal("fetch", async (path: string, init?: { method?: string }) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      if (method === "POST") posts++;
      return new Response(null, { status: 204 });
    }
    gets.push(path);
    return Response.json({ pairs: Array.from({ length: 10 }, () => pair(next++)) });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = () => vi.advanceTimersByTimeAsync(0);
const pause = () => vi.advanceTimersByTimeAsync(300);

/** A save in the queue that runs until the test lets it finish. */
function running(queue: ReturnType<typeof createSaveQueue>) {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => (finish = resolve));
  queue.add(() => gate, () => {});
  return finish;
}
const make = (queue: ReturnType<typeof createSaveQueue>) => createDuelStore({ storage: memoryStorage, listen: () => {}, queue });

describe("the first request after the tab shows", () => {
  test("waits for the saves that are running, then goes out", async () => {
    const queue = createSaveQueue(() => {});
    const finish = running(queue);
    const store = make(queue);
    store.show();
    await settle();
    expect(gets).toEqual([]);
    expect(store.getView().status).toBe("loading");
    finish();
    await settle();
    expect(gets.length).toBe(1);
    expect(store.getView().status).toBe("ready");
  });

  test("goes out at once when no save is running", async () => {
    const store = make(createSaveQueue(() => {}));
    store.show();
    await settle();
    expect(gets.length).toBe(1);
  });

  test("leaves the pairs it holds on screen while it waits, and answering is not held up", async () => {
    const queue = createSaveQueue(() => {});
    const store = make(queue);
    store.show();
    await settle();
    await pause();
    store.hide();
    const finish = running(queue);
    store.show();
    await settle();
    expect(store.getView().pairs.length).toBe(1);
    expect(store.getView().status).toBe("ready");
    store.choose("a");
    await settle();
    expect(posts).toBe(1);
    finish();
    await settle();
  });

  test("the requests for more pairs after an answer are not held back", async () => {
    const queue = createSaveQueue(() => {});
    const store = make(queue);
    store.show();
    await settle();
    await pause();
    store.hide();
    const finish = running(queue);
    store.show();
    await settle();
    const before = gets.length;
    store.choose("a");
    await settle();
    expect(gets.length).toBe(before + 1);
    finish();
    await settle();
  });

  test("when the tab is left while it waits, no request goes out", async () => {
    const queue = createSaveQueue(() => {});
    const finish = running(queue);
    const store = make(queue);
    store.show();
    await settle();
    store.hide();
    finish();
    await settle();
    expect(gets).toEqual([]);
  });

  test("a tab shown again while it waits asks once", async () => {
    const queue = createSaveQueue(() => {});
    const finish = running(queue);
    const store = make(queue);
    store.show();
    store.hide();
    store.show();
    await settle();
    finish();
    await settle();
    expect(gets.length).toBe(1);
  });
});
