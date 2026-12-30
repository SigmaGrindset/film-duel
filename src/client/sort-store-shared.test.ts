import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { stubFetch, type Request } from "./fake-fetch";
import { createSaveQueue } from "./save-queue";
import { createSortStore } from "./sort-store";

const films = [1, 2, 3, 4, 5].map((id) => ({ id, title: `Film ${id}`, year: 2000, posterPath: null }));
/** What the pretend server holds: the films not sorted. */
let queue: typeof films;
let dueling: boolean;
/** While set, reads are not answered until the test does. */
let holdReads: boolean;
let requests: Request[];

beforeEach(() => {
  queue = [...films];
  dueling = false;
  holdReads = false;
  requests = stubFetch(({ method, path }) => {
    if (method === "GET" && path === "/api/sort" && !holdReads) return Response.json({ queue: structuredClone(queue), sorted: 5 - queue.length, loved: 0, total: 5, dueling });
    return undefined;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const gets = () => requests.filter((r) => r.method === "GET");
const puts = () => requests.filter((r) => r.method === "PUT");
async function opened(shared = createSaveQueue(() => {})) {
  const store = createSortStore(shared);
  store.show();
  await vi.waitFor(() => expect(store.getView().sort).not.toBeNull());
  return store;
}
const queueIds = (store: ReturnType<typeof createSortStore>) => store.getView().sort!.queue.map((f) => f.id);

describe("sharing the page's save queue", () => {
  test("a read waits for a save of another screen, so the film saved there is never read back as it was", async () => {
    const shared = createSaveQueue(() => {});
    const store = await opened(shared);
    store.hide();
    let finish!: () => void;
    shared.add(() => new Promise<void>((resolve) => (finish = resolve)), () => {});
    const before = gets().length;
    store.show();
    await flush();
    expect(gets().length).toBe(before);
    finish();
    await vi.waitFor(() => expect(gets().length).toBe(before + 1));
  });

  test("a load that waited for saves reads again when an answer was made meanwhile, and keeps the answer", async () => {
    const store = await opened();
    store.hide();
    store.show();
    store.choose("loved");
    await flush();
    puts()[0].ok();
    queue = queue.slice(1);
    await vi.waitFor(() => expect(queueIds(store)).toEqual([2, 3, 4, 5]));
  });
});

describe("forgetting a film that another screen changed", () => {
  test("it leaves the Undo history, so Undo takes back the film before it", async () => {
    const store = await opened();
    store.choose("loved");
    store.choose("meh");
    store.forget(2);
    expect(store.getView().sort!.history.map((e) => e.film.id)).toEqual([1]);
    store.undo();
    expect(queueIds(store)).toEqual([1, 3, 4, 5]);
  });

  test("it leaves the queue it still holds, so Undo can never put it there twice", async () => {
    const store = await opened();
    store.forget(3);
    expect(queueIds(store)).toEqual([1, 2, 4, 5]);
  });

  test("a film that is not here changes nothing", async () => {
    const store = await opened();
    const before = store.getView();
    store.forget(99);
    expect(store.getView()).toBe(before);
  });

  test("a fresh load drops history entries whose film is in the fresh queue", async () => {
    const store = await opened();
    store.choose("loved");
    await flush();
    puts()[0].ok();
    await flush();
    // Another screen put film 1 back to unsorted.
    queue = [...films];
    store.hide();
    store.show();
    await vi.waitFor(() => expect(queueIds(store)).toEqual([1, 2, 3, 4, 5]));
    expect(store.getView().sort!.history).toEqual([]);
  });
});

describe("leaving dueling", () => {
  test("it saves dueling false, and the screen knows before the page changes", async () => {
    dueling = true;
    const store = await opened();
    expect(store.getView().sort!.dueling).toBe(true);
    const done = store.stopDueling();
    await flush();
    expect(puts()[0]).toMatchObject({ path: "/api/sort", body: { dueling: false } });
    expect(store.getView().sort!.dueling).toBe(true);
    puts()[0].ok();
    expect(await done).toBe("saved");
    expect(store.getView().sort!.dueling).toBe(false);
  });

  test("a read that was on its way when it was saved cannot bring dueling back", async () => {
    dueling = true;
    const store = await opened();
    store.hide();
    store.show();
    const done = store.stopDueling();
    await flush();
    puts()[0].ok();
    await done;
    dueling = false;
    await flush();
    expect(store.getView().sort!.dueling).toBe(false);
  });

  test("a failed save says so and leaves dueling on", async () => {
    dueling = true;
    const store = await opened();
    const done = store.stopDueling();
    await flush();
    puts()[0].status(500);
    expect(await done).toBe("failed");
    expect(store.getView().sort!.dueling).toBe(true);
  });

  test("no connection is a failed save too", async () => {
    dueling = true;
    const store = await opened();
    const done = store.stopDueling();
    await flush();
    puts()[0].fail();
    expect(await done).toBe("failed");
  });
});

describe("starting dueling", () => {
  test("a read that was on its way when it was saved cannot bring the quick sort back", async () => {
    const store = await opened();
    holdReads = true;
    store.hide();
    store.show();
    await vi.waitFor(() => expect(gets()).toHaveLength(2));
    const done = store.startDueling();
    await flush();
    puts()[0].ok();
    await done;
    expect(store.getView().sort!.dueling).toBe(true);
    gets()[1].ok({ queue: [], sorted: 5, loved: 0, total: 5, dueling: false });
    await flush();
    expect(store.getView().sort!.dueling).toBe(true);
  });
});
