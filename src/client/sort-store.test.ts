import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createSortStore } from "./sort-store";

type Put = { id: number; body: { state: string; tap: string | null }; ok(): void; fail(): void; status(code: number): void; done: boolean };

const films = [1, 2, 3, 4, 5].map((id) => ({ id, title: `Film ${id}`, year: 2000, posterPath: null }));
/** What the pretend server holds: the tap of each sorted film. */
let server: Map<number, string>;
let puts: Put[];

beforeEach(() => {
  server = new Map();
  puts = [];
  vi.stubGlobal("fetch", (path: string, init?: { method?: string; body?: string }) => {
    if (!init?.method || init.method === "GET") {
      const sorted = [...server.values()];
      return Promise.resolve(
        Response.json({
          queue: films.filter((f) => !server.has(f.id)),
          sorted: sorted.length,
          loved: sorted.filter((t) => t === "loved").length,
          total: films.length,
          dueling: false,
        }),
      );
    }
    const id = Number(path.split("/").at(-1));
    const body = JSON.parse(init.body!);
    return new Promise<Response>((resolve, reject) => {
      const put: Put = {
        id,
        body,
        done: false,
        ok() {
          put.done = true;
          if (body.state === "sorted") server.set(id, body.tap);
          else server.delete(id);
          resolve(new Response(null, { status: 204 }));
        },
        fail() {
          put.done = true;
          reject(new TypeError("offline"));
        },
        status(code) {
          put.done = true;
          resolve(new Response(null, { status: code }));
        },
      };
      puts.push(put);
    });
  });
});
afterEach(() => vi.unstubAllGlobals());

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
/** The nth save the store sent (saves go one at a time, so it appears when the one before is answered). */
async function save(n: number) {
  await vi.waitFor(() => expect(puts[n]).toBeDefined());
  return puts[n];
}
async function answered(n: number, how: "ok" | "fail") {
  (await save(n))[how]();
  await flush();
}

async function opened() {
  const store = createSortStore();
  store.show();
  await vi.waitFor(() => expect(store.getView().sort).not.toBeNull());
  return store;
}
const queueIds = (store: Awaited<ReturnType<typeof opened>>) => store.getView().sort!.queue.map((f) => f.id);
const counts = (store: Awaited<ReturnType<typeof opened>>) => {
  const { sorted, loved } = store.getView().sort!;
  return { sorted, loved };
};
/** A film must never be in the queue twice, or both in it and answered. */
function expectConsistent(store: Awaited<ReturnType<typeof opened>>) {
  const { queue, history } = store.getView().sort!;
  const ids = queue.map((f) => f.id);
  expect(new Set(ids).size).toBe(ids.length);
  const answeredIds = history.map((e) => e.film.id);
  expect(new Set(answeredIds).size).toBe(answeredIds.length);
  expect(answeredIds.filter((id) => ids.includes(id))).toEqual([]);
}

describe("a save that fails is rolled back to what the server last accepted", () => {
  test("tap, Undo, both fail: the film is on top, counts as before, no message", async () => {
    const store = await opened();
    store.choose("loved");
    store.undo();
    await answered(0, "fail");
    await answered(1, "fail");
    expect(queueIds(store)).toEqual([1, 2, 3, 4, 5]);
    expect(counts(store)).toEqual({ sorted: 0, loved: 0 });
    expect(store.getView().notSaved).toBe(false);
    expectConsistent(store);
  });

  test("tap fails, its Undo succeeds: the same", async () => {
    const store = await opened();
    store.choose("loved");
    store.undo();
    await answered(0, "fail");
    await answered(1, "ok");
    expect(queueIds(store)).toEqual([1, 2, 3, 4, 5]);
    expect(counts(store)).toEqual({ sorted: 0, loved: 0 });
    expect(store.getView().notSaved).toBe(false);
    expectConsistent(store);
  });

  test("tap succeeds, Undo fails: the film is sorted again, with its message, and Undo keeps the order", async () => {
    const store = await opened();
    store.choose("loved");
    await answered(0, "ok");
    store.choose("meh");
    await answered(1, "ok");
    store.undo();
    store.undo();
    await answered(2, "ok");
    await answered(3, "fail");
    // Film 1 is sorted again with its tap, film 2 is undone.
    expect(queueIds(store)).toEqual([2, 3, 4, 5]);
    expect(counts(store)).toEqual({ sorted: 1, loved: 1 });
    expect(store.getView().notSaved).toBe(true);
    expectConsistent(store);
  });

  test("two failed Undos put both films back in the order they were first sorted", async () => {
    const store = await opened();
    store.choose("loved");
    store.choose("meh");
    await answered(0, "ok");
    await answered(1, "ok");
    store.undo();
    store.undo();
    await answered(2, "fail");
    await answered(3, "fail");
    expect(queueIds(store)).toEqual([3, 4, 5]);
    expect(counts(store)).toEqual({ sorted: 2, loved: 1 });
    expect(store.getView().notSaved).toBe(true);
    // Film 2 was sorted last, so Undo takes it first.
    store.undo();
    expect(queueIds(store)[0]).toBe(2);
    store.undo();
    expect(queueIds(store).slice(0, 2)).toEqual([1, 2]);
    expectConsistent(store);
  });

  test("tap Loved, Undo, tap Meh, only the last fails: the film is back on top, unsorted, with the message", async () => {
    const store = await opened();
    store.choose("loved");
    store.undo();
    store.choose("meh");
    await answered(0, "ok");
    await answered(1, "ok");
    await answered(2, "fail");
    expect(queueIds(store)).toEqual([1, 2, 3, 4, 5]);
    expect(counts(store)).toEqual({ sorted: 0, loved: 0 });
    expect(store.getView().notSaved).toBe(true);
    expectConsistent(store);
  });

  test("film A fails, film B succeeds: A is back on top and B stays sorted", async () => {
    const store = await opened();
    store.choose("loved");
    store.choose("liked");
    await answered(0, "fail");
    await answered(1, "ok");
    expect(queueIds(store)).toEqual([1, 3, 4, 5]);
    expect(counts(store)).toEqual({ sorted: 1, loved: 0 });
    expect(store.getView().notSaved).toBe(true);
    expectConsistent(store);
  });

  test("a failed skip brings the film back", async () => {
    const store = await opened();
    store.choose("skip");
    await answered(0, "fail");
    expect(queueIds(store)).toEqual([1, 2, 3, 4, 5]);
    expect(store.getView().notSaved).toBe(true);
    expectConsistent(store);
  });
});

describe("leaving the tab while saves run", () => {
  test("the film does not reappear, and a save that fails afterwards brings it back with the message", async () => {
    const store = await opened();
    store.choose("loved");
    store.hide();
    store.show();
    await flush();
    await flush();
    expect(queueIds(store)).toEqual([2, 3, 4, 5]);
    await answered(0, "fail");
    expect(queueIds(store)).toEqual([1, 2, 3, 4, 5]);
    expect(store.getView().notSaved).toBe(true);
  });

  test("a save that works is not undone by the load that follows it", async () => {
    const store = await opened();
    store.choose("loved");
    store.hide();
    store.show();
    await answered(0, "ok");
    await flush();
    expect(queueIds(store)).toEqual([2, 3, 4, 5]);
    expect(counts(store)).toEqual({ sorted: 1, loved: 1 });
  });
});

describe("when the login has ended", () => {
  beforeEach(() => {
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("window", { location: { pathname: "/duel", href: "http://localhost/duel", assign: vi.fn(), reload: vi.fn() } });
  });

  test("the save queue goes on, and no message shows while the browser is leaving", async () => {
    const store = await opened();
    store.choose("loved");
    store.choose("liked");
    (await save(0)).status(401);
    await flush();
    expect(store.getView().notSaved).toBe(false);
    // The next save is not stuck behind the first.
    expect(await save(1)).toBeDefined();
  });
});
