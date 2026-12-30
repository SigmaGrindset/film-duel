import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { WatchlistCard } from "@/server/watchlist";
import { createAddStore } from "./add-store";
import { stubFetch, type Request } from "./fake-fetch";
import { createForYouStore } from "./for-you-store";
import { createSaveQueue } from "./save-queue";
import { createWatchlistStore } from "./watchlist-store";

const card = (id: number, extra: Partial<WatchlistCard> = {}): WatchlistCard => ({
  id, title: `Film ${id}`, year: 2000, posterPath: null, runtime: 100, genres: ["Drama"], imdbId: null, imdbRating: 7.5, premise: "A story.", matches: [],
  addedAt: new Date(Date.UTC(2026, 0, 30 - id)).toISOString(), score: 0, ...extra,
});

/** What the pretend server holds, and what it was asked. */
let server: { cards: WatchlistCard[] };
let requests: Request[];
let gets: number;
let getFails: "offline" | "error" | null;
/** The next list read waits for the test to answer it. */
let hold: boolean;

beforeEach(() => {
  server = { cards: [card(1), card(2), card(3)] };
  gets = 0;
  getFails = null;
  hold = false;
  requests = stubFetch(({ method, path }) => {
    if (method !== "GET") return undefined;
    if (path === "/api/suggestions") return Response.json({ cards: [card(1)], loved: 8, complete: true });
    gets++;
    if (hold) return undefined;
    if (getFails === "offline") throw new TypeError("offline");
    if (getFails === "error") return new Response(null, { status: 500 });
    return Response.json(structuredClone(server));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
type Store = ReturnType<typeof createWatchlistStore>;
const puts = () => requests.filter((r) => r.method === "PUT");
async function opened(queue = createSaveQueue(() => {}), adds = createAddStore()) {
  const store = createWatchlistStore(queue, adds);
  store.show();
  await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
  return { store, queue, adds };
}
const ids = (store: Store) => store.getView().items.map((i) => i.card.id);
const item = (store: Store, id: number) => store.getView().items.find((i) => i.card.id === id)!;

const watchlist = { state: "watchlist", tap: null, skipped: false };
const none = { state: "none", tap: null, skipped: false };
const loved = { state: "sorted", tap: "loved", skipped: false };

describe("opening", () => {
  test("it shows loading until the list is there, then the list as the server gave it", async () => {
    const store = createWatchlistStore(createSaveQueue(() => {}), createAddStore());
    expect(store.getView()).toMatchObject({ loading: true, loaded: false });
    store.show();
    await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
    expect(store.getView()).toMatchObject({ loading: false, loadFailed: null, offline: false });
    expect(ids(store)).toEqual([1, 2, 3]);
  });

  test("opening again is loading at once, never the old list first", async () => {
    const { store } = await opened();
    store.hide();
    expect(store.getView().loading).toBe(true);
    server.cards = [card(7), card(8)];
    store.show();
    expect(store.getView().loading).toBe(true);
    await vi.waitFor(() => expect(store.getView().loading).toBe(false));
    expect(ids(store)).toEqual([7, 8]);
  });

  test("a failed load with no list says so, and retry loads it", async () => {
    getFails = "offline";
    const store = createWatchlistStore(createSaveQueue(() => {}), createAddStore());
    store.show();
    await vi.waitFor(() => expect(store.getView().loadFailed).toBe("offline"));
    expect(store.getView()).toMatchObject({ loaded: false, loading: false });
    getFails = "error";
    store.retry();
    await vi.waitFor(() => expect(store.getView().loadFailed).toBe("error"));
    getFails = null;
    store.retry();
    await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
    expect(store.getView().loadFailed).toBeNull();
  });

  test("a failed load with an older list shows the older list as Offline", async () => {
    const { store } = await opened();
    store.hide();
    getFails = "error";
    store.show();
    await vi.waitFor(() => expect(store.getView().offline).toBe(true));
    expect(store.getView()).toMatchObject({ loading: false, loadFailed: null });
    expect(ids(store)).toEqual([1, 2, 3]);
    getFails = null;
    store.hide();
    store.show();
    await vi.waitFor(() => expect(store.getView().offline).toBe(false));
  });

  test("the list is not read while a save is running, also one made in For you through the same queue", async () => {
    const queue = createSaveQueue(() => {});
    const forYou = createForYouStore(queue);
    forYou.show();
    await vi.waitFor(() => expect(forYou.getView().loaded).toBe(true));
    forYou.watchlist(1);
    const store = createWatchlistStore(queue, createAddStore());
    store.show();
    await flush();
    await flush();
    expect(gets).toBe(0);
    // The server has the film when the save is done.
    puts()[0].ok();
    server.cards = [card(1), ...server.cards];
    await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
    expect(ids(store)).toEqual([1, 1, 2, 3]);
    expect(gets).toBe(1);
  });

  test("stores made by themselves do not share a queue", async () => {
    const forYou = createForYouStore();
    forYou.show();
    await vi.waitFor(() => expect(forYou.getView().loaded).toBe(true));
    forYou.watchlist(1);
    const { store } = await opened();
    expect(store.getView().loaded).toBe(true);
    expect(puts()[0].done).toBe(false);
  });
});

describe("the order", () => {
  const scored = () => {
    server.cards = [card(1, { score: 0.2 }), card(2, { score: 0.9 }), card(3, { score: 0.2 }), card(4, { score: 0 })];
  };

  test("the switch is for 2 or more films with a score above 0", async () => {
    server.cards = [card(1)];
    expect((await opened()).store.getView().canSort).toBe(false);
    server.cards = [card(1), card(2)];
    expect((await opened()).store.getView().canSort).toBe(false);
    server.cards = [card(1, { score: 0.4 })];
    expect((await opened()).store.getView().canSort).toBe(false);
    server.cards = [card(1), card(2, { score: 0.4 })];
    expect((await opened()).store.getView().canSort).toBe(true);
  });

  test("best match is score from high to low, equal scores newest first, and newest goes back", async () => {
    scored();
    const { store } = await opened();
    expect(store.getView().order).toBe("newest");
    expect(ids(store)).toEqual([1, 2, 3, 4]);
    store.setOrder("best");
    expect(store.getView().order).toBe("best");
    expect(ids(store)).toEqual([2, 1, 3, 4]);
    store.setOrder("newest");
    expect(ids(store)).toEqual([1, 2, 3, 4]);
  });

  test("the choice stays when the tab is left and opened again, and the new list comes in that order", async () => {
    scored();
    const { store } = await opened();
    store.setOrder("best");
    store.hide();
    store.show();
    await vi.waitFor(() => expect(store.getView().loading).toBe(false));
    expect(store.getView().order).toBe("best");
    expect(ids(store)).toEqual([2, 1, 3, 4]);
  });
});

describe("answers", () => {
  test("Watched makes a slim row at once, saves the answer, and the row says what it was", async () => {
    const { store } = await opened();
    store.seen(2, loved as never);
    expect(item(store, 2).gone).toBe("You loved Film 2");
    expect(ids(store)).toEqual([1, 2, 3]);
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ path: "/api/library/2", body: loved });
  });

  test("a skip says it can be sorted later", async () => {
    const { store } = await opened();
    store.seen(1, { state: "unsorted", tap: null, skipped: true });
    expect(item(store, 1).gone).toBe("You've seen Film 1. Sort it later in My films");
  });

  test("Remove saves 'none' and the row says the film is off the watchlist", async () => {
    const { store } = await opened();
    store.remove(3);
    expect(item(store, 3).gone).toBe("Film 3 is off your watchlist");
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ path: "/api/library/3", body: none });
  });

  test("Undo brings the card back in its place, saved with undo: true", async () => {
    const { store } = await opened();
    store.remove(2);
    store.undo(2);
    expect(item(store, 2).gone).toBeNull();
    expect(ids(store)).toEqual([1, 2, 3]);
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    puts()[0].ok();
    await vi.waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]).toMatchObject({ path: "/api/library/2", body: { ...watchlist, undo: true } });
  });

  test("the slim rows are gone at the next load", async () => {
    const { store } = await opened();
    store.remove(2);
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    puts()[0].ok();
    server.cards = [card(1), card(3)];
    store.hide();
    store.show();
    await vi.waitFor(() => expect(store.getView().loading).toBe(false));
    expect(ids(store)).toEqual([1, 3]);
  });

  test("a failed save puts the card back with 'not saved'", async () => {
    const { store } = await opened();
    store.remove(2);
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    puts()[0].fail();
    await vi.waitFor(() => expect(item(store, 2)).toMatchObject({ gone: null, notSaved: true }));
    expect(item(store, 1)).toMatchObject({ gone: null, notSaved: false });
  });

  test("hiding a description shows 'hidden' at once and saves it, and showing it again is saved too", async () => {
    const { store } = await opened();
    store.hidePremise(1);
    expect(item(store, 1).premiseHidden).toBe(true);
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ path: "/api/premises/1" });
    puts()[0].ok();
    store.showPremise(1);
    expect(item(store, 1).premiseHidden).toBe(false);
    await vi.waitFor(() => expect(requests.filter((r) => r.method === "DELETE")).toHaveLength(1));
    expect(requests.find((r) => r.method === "DELETE")!.path).toBe("/api/premises/1");
  });

  test("saves go one at a time, in order", async () => {
    const { store } = await opened();
    store.seen(1, loved as never);
    store.remove(2);
    await flush();
    expect(puts()).toHaveLength(1);
    puts()[0].ok();
    await vi.waitFor(() => expect(puts()).toHaveLength(2));
  });
});

describe("films added from the search", () => {
  test("the list loads at once, without waiting for an add that is running", async () => {
    const adds = createAddStore();
    void adds.add({ id: 9, title: "Film 9" }, watchlist as never);
    const { store } = await opened(createSaveQueue(() => {}), adds);
    expect(ids(store)).toEqual([1, 2, 3]);
    expect(adds.getView().rows[0]).toMatchObject({ id: 9, status: "adding" });
  });

  test("a finished add puts the film's card on top, and nothing else on screen changes", async () => {
    const adds = createAddStore();
    const { store } = await opened(createSaveQueue(() => {}), adds);
    store.remove(2);
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    puts()[0].ok();
    const before = [item(store, 1), item(store, 2), item(store, 3)];
    const done = adds.add({ id: 9, title: "Film 9" }, watchlist as never);
    await flush();
    server.cards = [card(9, { addedAt: new Date(Date.UTC(2026, 5, 1)).toISOString() }), card(1), card(3)];
    const post = requests.find((r) => r.method === "POST")!;
    post.ok({ result: "added" });
    await done;
    await vi.waitFor(() => expect(ids(store)).toEqual([9, 1, 2, 3]));
    expect([item(store, 1), item(store, 2), item(store, 3)]).toEqual(before);
    expect(item(store, 2).gone).toBe("Film 2 is off your watchlist");
  });

  test("a film added while the list is loading is put on top after the list, even if that list lacks it", async () => {
    const adds = createAddStore();
    const store = createWatchlistStore(createSaveQueue(() => {}), adds);
    hold = true;
    const done = adds.add({ id: 9, title: "Film 9" }, watchlist as never);
    store.show();
    await flush();
    requests.find((r) => r.method === "POST")!.ok({ result: "added" });
    await done;
    // The list was read before the add was done, so it lacks the film.
    hold = false;
    server.cards = [card(9), card(1)];
    requests.find((r) => r.method === "GET")!.ok({ cards: [card(1)] });
    await vi.waitFor(() => expect(ids(store)).toEqual([9, 1]));
  });

  test("an add that finishes while the tab is not shown changes nothing, the next load has it", async () => {
    const adds = createAddStore();
    const { store } = await opened(createSaveQueue(() => {}), adds);
    store.hide();
    const done = adds.add({ id: 9, title: "Film 9" }, watchlist as never);
    await flush();
    const before = gets;
    requests.find((r) => r.method === "POST")!.ok({ result: "added" });
    await done;
    await flush();
    expect(gets).toBe(before);
  });
});

describe("a film added as seen that is on the watchlist screen", () => {
  const film = { id: 1, title: "Film 1" };
  const post = (at = 0) => requests.filter((r) => r.method === "POST")[at];

  test("its card becomes the same slim row as after Watched, in place, and Undo works", async () => {
    const adds = createAddStore();
    const { store } = await opened(createSaveQueue(() => {}), adds);
    const done = adds.add(film, loved as never);
    await flush();
    post().ok({ result: "added" });
    await done;
    expect(item(store, 1)).toMatchObject({ gone: "You loved Film 1", notSaved: false });
    expect(ids(store)).toEqual([1, 2, 3]);
    store.undo(1);
    expect(item(store, 1).gone).toBeNull();
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ path: "/api/library/1", body: { ...watchlist, undo: true } });
  });

  test("a skip says so, like Watched with Skip", async () => {
    const adds = createAddStore();
    const { store } = await opened(createSaveQueue(() => {}), adds);
    const done = adds.add(film, { state: "unsorted", tap: null, skipped: true } as never);
    await flush();
    post().ok({ result: "added" });
    await done;
    expect(item(store, 1).gone).toBe("You've seen Film 1. Sort it later in My films");
  });

  test("a save for the film that is waiting in the queue wins: the film is left alone", async () => {
    const adds = createAddStore();
    const { store } = await opened(createSaveQueue(() => {}), adds);
    store.remove(1);
    const done = adds.add(film, loved as never);
    await flush();
    post().ok({ result: "added" });
    await done;
    expect(item(store, 1).gone).toBe("Film 1 is off your watchlist");
  });

  test("two adds: the end of the first changes nothing, the end of the last decides", async () => {
    const adds = createAddStore();
    const { store } = await opened(createSaveQueue(() => {}), adds);
    const one = adds.add(film, watchlist as never);
    const two = adds.add(film, loved as never);
    await flush();
    const before = gets;
    post().ok({ result: "added" });
    await one;
    await flush();
    expect(item(store, 1).gone).toBeNull();
    expect(gets).toBe(before);
    await flush();
    post(1).ok({ result: "added" });
    await two;
    expect(item(store, 1).gone).toBe("You loved Film 1");
  });

  test("a list read before the second add was done does not leave a Watched card for a seen film", async () => {
    const adds = createAddStore();
    const store = createWatchlistStore(createSaveQueue(() => {}), adds);
    hold = true;
    store.show();
    await flush();
    const done = adds.add(film, loved as never);
    await flush();
    post().ok({ result: "added" });
    await done;
    // The list was read earlier, and still holds the film as it was on the watchlist.
    requests.find((r) => r.method === "GET")!.ok(server);
    await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
    expect(item(store, 1).gone).toBe("You loved Film 1");
  });

  /** The film is added as seen while the tab is not shown (the owner is on the search page). */
  async function addedWhileAway(place = loved) {
    const adds = createAddStore();
    const { store } = await opened(createSaveQueue(() => {}), adds);
    store.hide();
    const done = adds.add(film, place as never);
    await flush();
    post().ok({ result: "added" });
    await done;
    return { store, adds };
  }

  test("an add that finished while the list was loading and then failed shows the older list with the slim row", async () => {
    const adds = createAddStore();
    const { store } = await opened(createSaveQueue(() => {}), adds);
    store.hide();
    hold = true;
    store.show();
    await flush();
    const done = adds.add(film, loved as never);
    await flush();
    post().ok({ result: "added" });
    await done;
    requests.filter((r) => r.method === "GET").at(-1)!.fail();
    await vi.waitFor(() => expect(store.getView().offline).toBe(true));
    expect(item(store, 1).gone).toBe("You loved Film 1");
    expect(ids(store)).toEqual([1, 2, 3]);
  });

  test("an add that finished while the tab was not shown, then a failed load: the older list has the slim row, and Undo works", async () => {
    const { store } = await addedWhileAway();
    getFails = "offline";
    store.show();
    await vi.waitFor(() => expect(store.getView().offline).toBe(true));
    expect(item(store, 1)).toMatchObject({ gone: "You loved Film 1", notSaved: false });
    store.undo(1);
    expect(item(store, 1).gone).toBeNull();
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ path: "/api/library/1", body: { ...watchlist, undo: true } });
  });

  test("a note is used once: after Undo is saved, a second failed load keeps the card", async () => {
    const { store } = await addedWhileAway();
    getFails = "offline";
    store.show();
    await vi.waitFor(() => expect(store.getView().offline).toBe(true));
    expect(item(store, 1).gone).toBe("You loved Film 1");
    store.undo(1);
    await vi.waitFor(() => expect(puts()).toHaveLength(1));
    puts()[0].ok({});
    await flush();
    store.hide();
    store.show();
    await vi.waitFor(() => expect(store.getView()).toMatchObject({ loading: false, offline: true }));
    expect(item(store, 1).gone).toBeNull();
  });

  test("a note is used once: without Undo the slim row is still there after a second failed load", async () => {
    const { store } = await addedWhileAway();
    getFails = "offline";
    store.show();
    await vi.waitFor(() => expect(store.getView().offline).toBe(true));
    store.hide();
    store.show();
    await vi.waitFor(() => expect(store.getView()).toMatchObject({ loading: false, offline: true }));
    expect(item(store, 1).gone).toBe("You loved Film 1");
  });

  test("a load that works follows the list: an add done before it was asked for does not turn its card into a slim row", async () => {
    const { store } = await addedWhileAway();
    // Put back on the watchlist in another way, so the list holds the card.
    store.show();
    await vi.waitFor(() => expect(store.getView().loading).toBe(false));
    expect(item(store, 1).gone).toBeNull();
    // And the note is gone: a later failed load does not bring it back.
    store.hide();
    getFails = "offline";
    store.show();
    await vi.waitFor(() => expect(store.getView().offline).toBe(true));
    expect(item(store, 1).gone).toBeNull();
  });

  test("a film added to the watchlist after it was added as seen is not seen any more", async () => {
    const { store, adds } = await addedWhileAway();
    const done = adds.add(film, watchlist as never);
    await flush();
    post(1).ok({ result: "added" });
    await done;
    getFails = "offline";
    store.show();
    await vi.waitFor(() => expect(store.getView().offline).toBe(true));
    expect(item(store, 1).gone).toBeNull();
  });

  test("when the last add failed but an earlier one put the film on the watchlist, its card is there", async () => {
    const adds = createAddStore();
    const { store } = await opened(createSaveQueue(() => {}), adds);
    const nine = { id: 9, title: "Film 9" };
    const one = adds.add(nine, watchlist as never);
    const two = adds.add(nine, loved as never);
    await flush();
    server.cards = [card(9), ...server.cards];
    post().ok({ result: "added" });
    await one;
    await flush();
    expect(ids(store)).toEqual([1, 2, 3]);
    post(1).fail();
    await two;
    await vi.waitFor(() => expect(ids(store)).toEqual([9, 1, 2, 3]));
  });
});
