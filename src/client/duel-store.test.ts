import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createDuelStore } from "./duel-store";
import { memoryStorage } from "./duel-outbox";

const film = (id: number) => ({ id, title: `Film ${id}`, year: 2000, posterPath: null });
/** Pair n is films 2n+1 and 2n+2, so every pair is new. */
const pair = (n: number) => [film(2 * n + 1), film(2 * n + 2)];

type Server = {
  /** How the pretend server answers: working, no connection, or a 500. */
  mode: "ok" | "offline" | "error";
  /** The `waiting` of each request for pairs. */
  gets: string[];
  posts: { id: string; a: number; b: number; winner: string }[];
  deletes: string[];
  /** The pairs the next request returns. */
  next: number;
  /** How many pairs each request returns (0 for "fewer than 2 sorted films"). */
  size: number;
};
let server: Server;

beforeEach(() => {
  vi.useFakeTimers();
  server = { mode: "ok", gets: [], posts: [], deletes: [], next: 0, size: 10 };
  vi.stubGlobal("fetch", async (path: string, init?: { method?: string; body?: string }) => {
    if (server.mode === "offline") throw new TypeError("offline");
    if (server.mode === "error") return new Response(null, { status: 500 });
    const method = init?.method ?? "GET";
    if (method === "POST") {
      server.posts.push(JSON.parse(init!.body!));
      return new Response(null, { status: 204 });
    }
    if (method === "DELETE") {
      server.deletes.push(path.split("/").at(-1)!);
      return new Response(null, { status: 204 });
    }
    server.gets.push(new URL(path, "http://x").searchParams.get("waiting") ?? "");
    const pairs = Array.from({ length: server.size }, () => pair(server.next++));
    return Response.json({ pairs });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = () => vi.advanceTimersByTimeAsync(0);
/** Longer than the time taps are ignored after a new pair. */
const pause = () => vi.advanceTimersByTimeAsync(300);

async function opened() {
  const store = createDuelStore({ storage: memoryStorage, listen: () => {} });
  store.show();
  await settle();
  return store;
}
const ids = (store: ReturnType<typeof createDuelStore>) => store.getView().pairs.map(([a, b]) => `${a.id}-${b.id}`);

describe("loading", () => {
  test("shows a loading state, then the pairs with the first one on screen", async () => {
    const store = createDuelStore({ storage: memoryStorage, listen: () => {} });
    expect(store.getView().status).toBe("loading");
    store.show();
    await settle();
    expect(store.getView().status).toBe("ready");
    expect(store.getView().pairs.length).toBe(10);
    expect(ids(store)[0]).toBe("1-2");
    expect(server.gets).toEqual([""]);
  });

  test("fewer than 2 sorted films: the server has no pairs", async () => {
    server.size = 0;
    const store = await opened();
    expect(store.getView().status).toBe("few");
  });

  test("a first load that fails says so, and Try again loads", async () => {
    server.mode = "offline";
    const store = await opened();
    expect(store.getView()).toMatchObject({ status: "failed", failure: "offline", offline: true });
    server.mode = "ok";
    store.retry();
    await settle();
    expect(store.getView()).toMatchObject({ status: "ready", offline: false });
  });

  test("a first load that fails with a server error is not called offline", async () => {
    server.mode = "error";
    const store = await opened();
    expect(store.getView()).toMatchObject({ status: "failed", failure: "error", offline: false });
  });

  test("a first load that failed is tried again by itself after 2 seconds", async () => {
    server.mode = "offline";
    const store = await opened();
    server.mode = "ok";
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.getView().status).toBe("ready");
  });
});

describe("pairs held", () => {
  test("a request goes out once fewer than 5 pairs are behind the one on screen, and says what is held and unsent", async () => {
    const store = await opened();
    for (let n = 0; n < 4; n++) {
      store.choose("a");
      await pause();
    }
    // 6 held: the one on screen and 5 behind it. Enough.
    expect(server.gets.length).toBe(1);
    expect(store.getView().pairs.length).toBe(6);
    server.mode = "offline";
    store.choose("a");
    await settle();
    expect(server.gets.length).toBe(1);
    // The answers could not be sent, so they stay in the outbox and count as met, with the 5 pairs still held.
    server.mode = "ok";
    await vi.advanceTimersByTimeAsync(2000);
    expect(server.gets.length).toBe(2);
    const waiting = server.gets[1].split(",");
    expect(waiting).toEqual(expect.arrayContaining(["11-12", "13-14", "15-16", "17-18", "19-20"]));
  });

  test("the request counts the pairs of answers still waiting to be sent", async () => {
    const store = await opened();
    server.mode = "offline";
    for (let n = 0; n < 5; n++) {
      store.choose("a");
      await pause();
    }
    server.mode = "ok";
    store.retry();
    await settle();
    const last = server.gets.at(-1)!.split(",");
    // 5 pairs held (11-12 ... 19-20) and 5 answered pairs in the outbox (1-2 ... 9-10).
    expect(last.length).toBeGreaterThanOrEqual(5);
    expect(last).toEqual(expect.arrayContaining(["11-12", "13-14", "15-16", "17-18", "19-20"]));
  });

  test("a failed request for more pairs shows nothing while pairs are left, and is retried after 2, then 5 seconds", async () => {
    const store = await opened();
    for (let n = 0; n < 5; n++) {
      store.choose("a");
      await pause();
      if (n === 3) server.mode = "error";
    }
    const asked = server.gets.length;
    expect(store.getView()).toMatchObject({ status: "ready", failure: null });
    await vi.advanceTimersByTimeAsync(2000);
    expect(server.gets.length).toBe(asked);
    server.mode = "ok";
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.getView().pairs.length).toBeGreaterThan(6);
    expect(store.getView().status).toBe("ready");
  });

  test("running out of pairs while offline shows it, and the next ones appear when the connection is back", async () => {
    server.size = 2;
    const store = await opened();
    server.mode = "offline";
    store.choose("a");
    await pause();
    store.choose("a");
    await pause();
    expect(store.getView()).toMatchObject({ status: "stalled", offline: true });
    server.mode = "ok";
    await vi.advanceTimersByTimeAsync(15_000);
    expect(store.getView()).toMatchObject({ status: "ready", offline: false });
  });

  test("no timer runs after leaving the screen when nothing waits", async () => {
    server.mode = "offline";
    const store = await opened();
    store.hide();
    expect(vi.getTimerCount()).toBe(0);
  });

  test("shown again: the pair on screen stays and the ones behind it are fetched again", async () => {
    const store = await opened();
    store.choose("a");
    await pause();
    const onScreen = ids(store)[0];
    store.hide();
    server.next = 100;
    store.show();
    await settle();
    expect(ids(store)[0]).toBe(onScreen);
    expect(ids(store).slice(1)).toEqual(Array.from({ length: 10 }, (_, n) => `${2 * (100 + n) + 1}-${2 * (100 + n) + 2}`));
    // What it asked for: the pair on screen, and the answered pair still in the outbox, if it hadn't gone yet.
    expect(server.gets.at(-1)!.split(",")).toContain(onScreen);
  });
});

describe("answers", () => {
  test("the left poster is a, the right one b, and Can't decide a draw; each saved with its own id", async () => {
    const store = await opened();
    store.choose("a");
    await pause();
    store.choose("b");
    await pause();
    store.choose("draw");
    await settle();
    expect(server.posts.map(({ a, b, winner }) => [a, b, winner])).toEqual([
      [1, 2, "a"],
      [3, 4, "b"],
      [5, 6, "draw"],
    ]);
    expect(new Set(server.posts.map((p) => p.id)).size).toBe(3);
  });

  test("the next pair is on screen at once, before anything is saved", async () => {
    const store = await opened();
    server.mode = "offline";
    store.choose("a");
    expect(ids(store)[0]).toBe("3-4");
  });

  test("taps are ignored for 250 ms after a new pair appears", async () => {
    const store = await opened();
    store.choose("a");
    store.choose("a");
    await vi.advanceTimersByTimeAsync(249);
    store.choose("a");
    await settle();
    expect(server.posts.length).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    store.choose("a");
    await settle();
    expect(server.posts.length).toBe(2);
    expect(ids(store)[0]).toBe("5-6");
  });

  test("answers are kept while offline and sent after the connection returns", async () => {
    const store = await opened();
    server.mode = "offline";
    store.choose("a");
    await pause();
    store.choose("b");
    await settle();
    expect(store.getView().offline).toBe(true);
    expect(server.posts).toEqual([]);
    server.mode = "ok";
    await vi.advanceTimersByTimeAsync(5000);
    expect(server.posts.map((p) => p.winner)).toEqual(["a", "b"]);
    expect(store.getView().offline).toBe(false);
  });

  test("storage that cannot be reached does not stop the duels", async () => {
    const store = createDuelStore({
      storage: () => {
        throw new Error("blocked");
      },
      listen: () => {},
    });
    store.show();
    await settle();
    store.choose("a");
    await settle();
    expect(server.posts.length).toBe(1);
  });
});

describe("Undo", () => {
  test("is disabled when there is nothing to undo", async () => {
    const store = await opened();
    expect(store.getView().canUndo).toBe(false);
    store.undo();
    expect(ids(store)[0]).toBe("1-2");
    store.choose("a");
    expect(store.getView().canUndo).toBe(true);
  });

  test("brings the pair back with the current pair right behind it, repeatedly, back to the first answer", async () => {
    const store = await opened();
    for (const side of ["a", "b", "draw"] as const) {
      store.choose(side);
      await pause();
    }
    expect(ids(store).slice(0, 2)).toEqual(["7-8", "9-10"]);
    store.undo();
    expect(ids(store).slice(0, 2)).toEqual(["5-6", "7-8"]);
    await pause();
    store.undo();
    expect(ids(store).slice(0, 2)).toEqual(["3-4", "5-6"]);
    await pause();
    store.undo();
    expect(ids(store).slice(0, 2)).toEqual(["1-2", "3-4"]);
    expect(store.getView().canUndo).toBe(false);
    await pause();
    store.undo();
    expect(ids(store).slice(0, 2)).toEqual(["1-2", "3-4"]);
  });

  test("an answer after an undo has a new id, and the undone answer is taken back on the server", async () => {
    const store = await opened();
    store.choose("a");
    await settle();
    await pause();
    store.undo();
    await pause();
    store.choose("b");
    await settle();
    expect(server.posts.map((p) => p.winner)).toEqual(["a", "b"]);
    expect(server.posts[0].id).not.toBe(server.posts[1].id);
    expect(server.posts[1]).toMatchObject({ a: 1, b: 2 });
    expect(server.deletes).toEqual([server.posts[0].id]);
  });

  test("undoing an answer that was never sent sends nothing", async () => {
    const store = await opened();
    server.mode = "offline";
    store.choose("a");
    await pause();
    store.choose("a");
    await settle();
    await pause();
    // The second answer has not been tried (the first is waiting for its retry), so it just goes.
    store.undo();
    server.mode = "ok";
    await vi.advanceTimersByTimeAsync(2000);
    expect(server.posts.length).toBe(1);
    expect(server.deletes).toEqual([]);
  });

  test("an undo is ignored during the quiet time, but several in a row at a normal pace work", async () => {
    const store = await opened();
    for (let n = 0; n < 3; n++) {
      store.choose("a");
      await pause();
    }
    store.undo();
    store.undo();
    expect(ids(store)[0]).toBe("5-6");
    await vi.advanceTimersByTimeAsync(260);
    store.undo();
    await vi.advanceTimersByTimeAsync(260);
    store.undo();
    expect(ids(store)[0]).toBe("1-2");
  });
});
