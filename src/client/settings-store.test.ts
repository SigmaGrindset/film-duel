import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Place } from "@/server/library";
import type { Settings } from "@/server/settings";
import type { FilmTile, Tap } from "@/taste/types";
import { stubFetch, type Request } from "./fake-fetch";
import { createSaveQueue } from "./save-queue";
import { createSettingsStore, type Others } from "./settings-store";

const tile = (id: number): FilmTile => ({ id, title: `Film ${id}`, year: 2000, posterPath: null });

/** What the pretend server holds. */
let minRating: number | null;
let hidden: FilmTile[];
let unranked: (FilmTile & { tap: Tap })[];
let requests: Request[];
/** Saves of the rating and of films: answer at once, wait for the test, or fail. A function decides per save. */
let saves: "auto" | "hold" | "fail" | ((request: { path: string; body: unknown }) => "ok" | "fail");
let readFails: "offline" | "error" | null;
let hold: boolean;
let calls: string[];
let others: Others;

beforeEach(() => {
  minRating = 7;
  hidden = [tile(1), tile(2)];
  unranked = [{ ...tile(3), tap: "loved" }, { ...tile(4), tap: "meh" }];
  saves = "auto";
  readFails = null;
  hold = false;
  calls = [];
  others = {
    forgetInSort: (id) => void calls.push(`sort ${id}`),
    forgetInDuels: (id) => void calls.push(`duels ${id}`),
  };
  requests = stubFetch(({ method, path, body }) => {
    if (method === "GET") {
      if (hold) return undefined;
      if (readFails === "offline") throw new TypeError("offline");
      if (readFails === "error") return new Response(null, { status: 500 });
      return Response.json({ minRating, hidden: structuredClone(hidden), unranked: structuredClone(unranked) } satisfies Settings);
    }
    if (saves === "hold") return undefined;
    const outcome = typeof saves === "function" ? saves({ path, body }) : saves === "fail" ? "fail" : "ok";
    if (outcome === "fail") return new Response(null, { status: 500 });
    if (path === "/api/settings") {
      minRating = (body as { minRating: number | null }).minRating;
      return new Response(null, { status: 204 });
    }
    const id = Number(path.split("/").at(-1));
    const place = body as Place;
    const known = hidden.find((f) => f.id === id) ?? unranked.find((f) => f.id === id) ?? tile(id);
    hidden = hidden.filter((f) => f.id !== id);
    unranked = unranked.filter((f) => f.id !== id);
    if (place.state === "hidden") hidden.push({ id, title: known.title, year: known.year, posterPath: null });
    if (place.state === "unranked") unranked.push({ ...tile(id), tap: place.tap! });
    return new Response(null, { status: 204 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
type Store = ReturnType<typeof createSettingsStore>;
const puts = () => requests.filter((r) => r.method === "PUT");
const gets = () => requests.filter((r) => r.method === "GET").length;
async function opened(queue = createSaveQueue(() => {})) {
  const store = createSettingsStore(queue, others);
  store.show();
  await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
  return { store, queue };
}
const hiddenIds = (store: Store) => store.getView().hidden.map((i) => i.card.id);
const hiddenItem = (store: Store, id: number) => store.getView().hidden.find((i) => i.card.id === id)!;
const unrankedItem = (store: Store, id: number) => store.getView().unranked.find((i) => i.card.id === id)!;
const hiddenCount = (store: Store) => store.getView().hidden.filter((i) => !i.gone).length;
const unrankedCount = (store: Store) => store.getView().unranked.filter((i) => !i.gone).length;
const settled = async (queue: { pending(): number }) => {
  await vi.waitFor(() => expect(queue.pending()).toBe(0));
  await flush();
};
const none: Place = { state: "none", tap: null, skipped: false };

describe("opening", () => {
  test("loading until the settings are there, then as the server gave them, both lists closed", async () => {
    const store = createSettingsStore(createSaveQueue(() => {}), others);
    expect(store.getView()).toMatchObject({ loading: true, loaded: false });
    store.show();
    await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
    expect(store.getView()).toMatchObject({ loading: false, loadFailed: null, offline: false, minRating: 7, ratingNotSaved: false });
    expect(store.getView().open).toEqual({ hidden: false, unranked: false });
    expect(hiddenIds(store)).toEqual([1, 2]);
    expect(store.getView().unranked.map((i) => [i.card.id, i.card.tap])).toEqual([[3, "loved"], [4, "meh"]]);
  });

  test("a minimum rating that is off stays off", async () => {
    minRating = null;
    const { store } = await opened();
    expect(store.getView().minRating).toBeNull();
  });

  test("a first read that fails says how, and Try again reads", async () => {
    readFails = "offline";
    const store = createSettingsStore(createSaveQueue(() => {}), others);
    store.show();
    await vi.waitFor(() => expect(store.getView().loadFailed).toBe("offline"));
    expect(store.getView().loading).toBe(false);
    readFails = null;
    store.retry();
    expect(store.getView().loading).toBe(true);
    await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
    expect(store.getView().loadFailed).toBeNull();
  });

  test("a server error is not called offline", async () => {
    readFails = "error";
    const store = createSettingsStore(createSaveQueue(() => {}), others);
    store.show();
    await vi.waitFor(() => expect(store.getView().loadFailed).toBe("error"));
  });

  test("shown again: loading at once, the lists closed, read again; a failed read keeps the older data and says offline", async () => {
    const { store } = await opened();
    store.toggle("hidden");
    store.hide();
    expect(store.getView().loading).toBe(true);
    hidden = [tile(2)];
    store.show();
    expect(store.getView().loading).toBe(true);
    await vi.waitFor(() => expect(store.getView().loading).toBe(false));
    expect(hiddenIds(store)).toEqual([2]);
    expect(store.getView().open).toEqual({ hidden: false, unranked: false });
    store.hide();
    readFails = "offline";
    store.show();
    await vi.waitFor(() => expect(store.getView().offline).toBe(true));
    expect(store.getView()).toMatchObject({ loading: false, loadFailed: null, loaded: true });
    expect(hiddenIds(store)).toEqual([2]);
  });

  test("each full read counts, so the screen can go back to the top", async () => {
    const { store } = await opened();
    const before = store.getView().generation;
    store.hide();
    store.show();
    await vi.waitFor(() => expect(store.getView().generation).toBe(before + 1));
  });

  test("leaving while loading: the answer is not used, and the next opening reads again", async () => {
    hold = true;
    const store = createSettingsStore(createSaveQueue(() => {}), others);
    store.show();
    await vi.waitFor(() => expect(gets()).toBe(1));
    store.hide();
    requests[0].ok({ minRating: 5, hidden: [], unranked: [] });
    await flush();
    expect(store.getView()).toMatchObject({ loaded: false, loading: true });
    hold = false;
    store.show();
    await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
    expect(store.getView().minRating).toBe(7);
  });

  test("it reads after running saves are done", async () => {
    const queue = createSaveQueue(() => {});
    const store = createSettingsStore(queue, others);
    saves = "hold";
    queue.add(() => fetch("/api/other", { method: "PUT" }), () => {});
    store.show();
    await flush();
    expect(gets()).toBe(0);
    requests[0].ok();
    await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
    expect(gets()).toBe(1);
  });

  test("the lists open and close one by one", async () => {
    const { store } = await opened();
    store.toggle("unranked");
    expect(store.getView().open).toEqual({ hidden: false, unranked: true });
    store.toggle("hidden");
    store.toggle("unranked");
    expect(store.getView().open).toEqual({ hidden: true, unranked: false });
  });
});

describe("the minimum rating", () => {
  test("a choice shows at once and is saved with exactly that rating; null for off", async () => {
    const { store, queue } = await opened();
    saves = "hold";
    store.choose(6.5);
    expect(store.getView().minRating).toBe(6.5);
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ path: "/api/settings", body: { minRating: 6.5 } });
    puts()[0].ok();
    await settled(queue);
    saves = "auto";
    store.choose(null);
    await settled(queue);
    expect(puts()[1].body).toEqual({ minRating: null });
    expect(store.getView()).toMatchObject({ minRating: null, ratingNotSaved: false });
  });

  test("the current choice saves nothing", async () => {
    const { store, queue } = await opened();
    store.choose(7);
    await settled(queue);
    expect(puts()).toHaveLength(0);
  });

  test("a failed save puts the screen back to what the server last accepted and says so, until the next tap", async () => {
    const { store, queue } = await opened();
    saves = "fail";
    store.choose(8);
    expect(store.getView().minRating).toBe(8);
    await settled(queue);
    expect(store.getView()).toMatchObject({ minRating: 7, ratingNotSaved: true });
    saves = "auto";
    store.choose(6);
    expect(store.getView().ratingNotSaved).toBe(false);
    await settled(queue);
    expect(store.getView()).toMatchObject({ minRating: 6, ratingNotSaved: false });
  });

  test("quick taps end on the last one when an earlier one fails", async () => {
    const { store, queue } = await opened();
    saves = ({ body }) => ((body as { minRating: number | null }).minRating === 8 ? "fail" : "ok");
    store.choose(8);
    store.choose(6);
    await settled(queue);
    expect(store.getView()).toMatchObject({ minRating: 6, ratingNotSaved: false });
    expect(minRating).toBe(6);
  });

  test("quick taps: when the last one fails the screen is back at the one before that worked", async () => {
    const { store, queue } = await opened();
    saves = ({ body }) => ((body as { minRating: number | null }).minRating === 6 ? "fail" : "ok");
    store.choose(8);
    store.choose(6);
    await settled(queue);
    expect(store.getView()).toMatchObject({ minRating: 8, ratingNotSaved: true });
    expect(minRating).toBe(8);
  });

  test("quick taps that all fail go back to the start", async () => {
    const { store, queue } = await opened();
    saves = "fail";
    store.choose(8);
    store.choose(6);
    await settled(queue);
    expect(store.getView()).toMatchObject({ minRating: 7, ratingNotSaved: true });
  });

  test("a tap while the first read is on its way is kept: the old answer does not overwrite it, and it is read again", async () => {
    hold = true;
    const store = createSettingsStore(createSaveQueue(() => {}), others);
    store.show();
    await vi.waitFor(() => expect(gets()).toBe(1));
    // The page is not showing the rating yet; a later read is where the tap shows.
    store.choose(8);
    requests[0].ok({ minRating: 7, hidden: [], unranked: [] });
    hold = false;
    await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
    expect(minRating).toBe(8);
    expect(store.getView().minRating).toBe(8);
    expect(gets()).toBe(2);
  });
});

describe("restoring films", () => {
  test("a restored film is gone at once and saved with place none; Undo hides it again", async () => {
    const { store, queue } = await opened();
    saves = "hold";
    store.restoreHidden(1);
    expect(hiddenItem(store, 1).gone).toBe("Film 1 may be suggested again");
    expect(hiddenCount(store)).toBe(1);
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ path: "/api/library/1", body: none });
    puts()[0].ok();
    await settled(queue);
    saves = "auto";
    store.undoHidden(1);
    expect(hiddenItem(store, 1).gone).toBeNull();
    expect(hiddenCount(store)).toBe(2);
    await settled(queue);
    expect(puts()[1]).toMatchObject({ path: "/api/library/1", body: { state: "hidden", tap: null, skipped: false } });
    expect(hiddenIds(store)).toEqual([1, 2]);
  });

  test("a film that is not ranked is sorted again with the tap it had; Undo makes it unranked with that tap", async () => {
    const { store, queue } = await opened();
    store.restoreUnranked(3);
    expect(unrankedItem(store, 3).gone).toBe("Film 3 is in your ranking again");
    expect(unrankedCount(store)).toBe(1);
    await settled(queue);
    expect(puts()[0]).toMatchObject({ path: "/api/library/3", body: { state: "sorted", tap: "loved", skipped: false } });
    store.undoUnranked(3);
    expect(unrankedCount(store)).toBe(2);
    await settled(queue);
    expect(puts()[1]).toMatchObject({ path: "/api/library/3", body: { state: "unranked", tap: "loved", skipped: false } });
    expect(unranked.find((f) => f.id === 3)!.tap).toBe("loved");
  });

  test("films that are gone stay in the items when the saves are done, in their place", async () => {
    const { store, queue } = await opened();
    store.restoreHidden(1);
    await settled(queue);
    expect(hiddenIds(store)).toEqual([1, 2]);
    expect(hiddenItem(store, 1).gone).not.toBeNull();
    expect(gets()).toBe(1);
  });

  test("a failed Restore puts the film back with 'Not saved'; the number goes back up", async () => {
    const { store, queue } = await opened();
    saves = "fail";
    store.restoreUnranked(4);
    expect(unrankedCount(store)).toBe(1);
    await settled(queue);
    expect(unrankedItem(store, 4)).toMatchObject({ gone: null, notSaved: true });
    expect(unrankedCount(store)).toBe(2);
    store.restoreHidden(2);
    await settled(queue);
    expect(hiddenItem(store, 2)).toMatchObject({ gone: null, notSaved: true });
  });

  test("a failed Undo makes the film gone again", async () => {
    const { store, queue } = await opened();
    store.restoreHidden(1);
    await settled(queue);
    saves = "fail";
    store.undoHidden(1);
    await settled(queue);
    expect(hiddenItem(store, 1)).toMatchObject({ gone: "Film 1 may be suggested again", notSaved: true });
  });

  test("Restore then Undo quickly are sent in that order", async () => {
    const { store, queue } = await opened();
    store.restoreUnranked(3);
    store.undoUnranked(3);
    await settled(queue);
    expect(puts().map((r) => (r.body as Place).state)).toEqual(["sorted", "unranked"]);
  });

  test("a film that is not on screen, or has no row to undo, does nothing", async () => {
    const { store, queue } = await opened();
    store.restoreHidden(99);
    store.undoHidden(1);
    store.undoUnranked(3);
    await settled(queue);
    expect(puts()).toHaveLength(0);
  });
});

describe("the other screens", () => {
  test("Restore tells the quick sort; Undo of a hidden film too, and of a film not ranked also the duels", async () => {
    const { store, queue } = await opened();
    store.restoreHidden(1);
    store.undoHidden(1);
    store.restoreUnranked(3);
    await settled(queue);
    expect(calls).toEqual(["sort 1", "sort 1", "sort 3"]);
    calls.length = 0;
    store.undoUnranked(3);
    await settled(queue);
    expect(calls).toEqual(["sort 3", "duels 3"]);
  });
});
