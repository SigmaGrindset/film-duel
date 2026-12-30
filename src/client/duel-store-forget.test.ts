import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { memoryStorage } from "./duel-outbox";
import { createDuelStore } from "./duel-store";

const film = (id: number) => ({ id, title: `Film ${id}`, year: 2000, posterPath: null });
const pair = (n: number) => [film(2 * n + 1), film(2 * n + 2)];
let next: number;
let size: number;
let gets: string[];
const posts: { id: string; a: number; b: number }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  next = 0;
  size = 10;
  gets = [];
  posts.length = 0;
  vi.stubGlobal("fetch", async (path: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    if (method === "POST") {
      posts.push(JSON.parse(init!.body!));
      return new Response(null, { status: 204 });
    }
    if (method === "DELETE") return new Response(null, { status: 204 });
    gets.push(path);
    return Response.json({ pairs: Array.from({ length: size }, () => pair(next++)) });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = () => vi.advanceTimersByTimeAsync(0);
const pause = () => vi.advanceTimersByTimeAsync(300);
const keys = (store: ReturnType<typeof createDuelStore>) => store.getView().pairs.map(([a, b]) => `${a.id}-${b.id}`);
async function opened() {
  const store = createDuelStore({ storage: memoryStorage, listen: () => {} });
  store.show();
  await settle();
  return store;
}

describe("forgetting a film that left the ranking", () => {
  test("pairs with it are dropped, the one on screen too, and the rest stay in order", async () => {
    const store = await opened();
    store.forget(1);
    store.forget(6);
    expect(keys(store)).not.toContain("1-2");
    expect(keys(store).slice(0, 3)).toEqual(["3-4", "7-8", "9-10"]);
    expect(store.getView().pairs.flat().some((f) => f.id === 1 || f.id === 6)).toBe(false);
  });

  test("duels with it leave the Undo history, so Undo takes back the answer before them", async () => {
    const store = await opened();
    store.choose("a");
    await pause();
    store.choose("b");
    await pause();
    store.forget(3);
    store.undo();
    expect(keys(store)[0]).toBe("1-2");
    await pause();
    store.undo();
    expect(keys(store)[0]).toBe("1-2");
  });

  test("a screen left without pairs asks for more at once when it shows", async () => {
    size = 1;
    const store = await opened();
    store.hide();
    store.forget(1);
    expect(store.getView().pairs).toEqual([]);
    const before = gets.length;
    store.show();
    await settle();
    expect(gets.length).toBe(before + 1);
    expect(store.getView().status).toBe("ready");
  });

  test("a film that is in no pair changes nothing", async () => {
    const store = await opened();
    const before = store.getView();
    store.forget(999);
    expect(store.getView()).toBe(before);
  });

  test("the pairs that are left are not asked for again as unmet", async () => {
    const store = await opened();
    store.forget(1);
    const held = keys(store);
    store.hide();
    store.show();
    await settle();
    expect(keys(store).slice(0, 1)).toEqual(held.slice(0, 1));
  });
});
