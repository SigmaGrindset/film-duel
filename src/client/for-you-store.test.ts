import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Card } from "@/taste/types";
import { createForYouStore } from "./for-you-store";

const card = (id: number, extra: Partial<Card> = {}): Card => ({
  id, title: `Film ${id}`, year: 2000, posterPath: null, runtime: 100, genres: ["Drama"], imdbId: null, imdbRating: 7.5, premise: "A story.", matches: ["Fav"], ...extra,
});
const cardsOf = (n: number) => Array.from({ length: n }, (_, i) => card(i + 1));

/** A request the store sent that waits for the test to answer it. */
type Request = { method: string; path: string; body: unknown; ok(): void; fail(): void; status(code: number): void; done: boolean };

/** What the pretend server holds, and what it was asked. */
let server: { cards: Card[]; loved: number; complete: boolean };
let requests: Request[];
let gets: number;
let getFails: "offline" | "error" | null;
let timeouts: number[];

beforeEach(() => {
  server = { cards: cardsOf(5), loved: 8, complete: true };
  requests = [];
  gets = 0;
  getFails = null;
  timeouts = [];
  const real = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => (timeouts.push(ms), real(ms)));
  vi.stubGlobal("fetch", (path: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    if (method === "GET") {
      gets++;
      if (getFails === "offline") return Promise.reject(new TypeError("offline"));
      if (getFails === "error") return Promise.resolve(new Response(null, { status: 500 }));
      return Promise.resolve(Response.json(structuredClone(server)));
    }
    return new Promise<Response>((resolve, reject) => {
      const request: Request = {
        method, path, body: init?.body ? JSON.parse(init.body) : undefined, done: false,
        ok() { request.done = true; resolve(new Response(null, { status: 204 })); },
        fail() { request.done = true; reject(new TypeError("offline")); },
        status(code) { request.done = true; resolve(new Response(null, { status: code })); },
      };
      requests.push(request);
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function sent(n: number) {
  await vi.waitFor(() => expect(requests[n]).toBeDefined());
  return requests[n];
}
async function answered(n: number, how: "ok" | "fail") {
  (await sent(n))[how]();
  await flush();
}
async function opened() {
  const store = createForYouStore();
  store.show();
  await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
  return store;
}
const ids = (store: ReturnType<typeof createForYouStore>) => store.getView().items.map((i) => i.card.id);
const gone = (store: ReturnType<typeof createForYouStore>, id: number) => store.getView().items.find((i) => i.card.id === id)!.gone;
const item = (store: ReturnType<typeof createForYouStore>, id: number) => store.getView().items.find((i) => i.card.id === id)!;

const watchlist = { state: "watchlist", tap: null, skipped: false };
const none = { state: "none", tap: null, skipped: false };

describe("opening", () => {
  test("it loads the list, 20 cards of 100 at first", async () => {
    server.cards = cardsOf(100);
    const store = await opened();
    expect(store.getView()).toMatchObject({ loading: false, loadFailed: null, offline: false, loved: 8, complete: true });
    expect(store.getView().items).toHaveLength(100);
    expect(store.getView().visible).toBe(20);
  });

  test("opening again shows loading until the fresh list is there, never the old list first", async () => {
    const store = await opened();
    store.hide();
    server.cards = [card(7), card(8)];
    store.show();
    expect(store.getView().loading).toBe(true);
    await vi.waitFor(() => expect(store.getView().loading).toBe(false));
    expect(ids(store)).toEqual([7, 8]);
  });

  test("leaving the tab makes the list loading at once, so it is never shown old or tapped when the tab comes back", async () => {
    const store = await opened();
    store.hide();
    expect(store.getView().loading).toBe(true);
    store.show();
    expect(store.getView().loading).toBe(true);
    await vi.waitFor(() => expect(store.getView().loading).toBe(false));
  });

  test("a failed load with no list says so, and retry loads it", async () => {
    getFails = "offline";
    const store = createForYouStore();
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

  test("a failed load with an older list shows the older list as Offline, and the next load clears it", async () => {
    const store = await opened();
    store.hide();
    getFails = "offline";
    store.show();
    await vi.waitFor(() => expect(store.getView().offline).toBe(true));
    expect(store.getView()).toMatchObject({ loading: false, loadFailed: null });
    expect(ids(store)).toEqual([1, 2, 3, 4, 5]);
    getFails = null;
    store.hide();
    store.show();
    await vi.waitFor(() => expect(store.getView().offline).toBe(false));
  });

  test("a load waits until saves that are still running are done, so a film just added does not come back", async () => {
    const store = await opened();
    store.watchlist(1);
    store.hide();
    store.show();
    await flush();
    await flush();
    expect(gets).toBe(1);
    // The server takes the film off the list when the save is done.
    (await sent(0)).ok();
    server.cards = server.cards.filter((c) => c.id !== 1);
    await vi.waitFor(() => expect(gets).toBe(2));
    await vi.waitFor(() => expect(store.getView().loading).toBe(false));
    expect(ids(store)).toEqual([2, 3, 4, 5]);
  });

  test("a save that fails while a load waits is put back, and the load then shows what the server has", async () => {
    const store = await opened();
    store.watchlist(1);
    store.hide();
    store.show();
    await answered(0, "fail");
    await vi.waitFor(() => expect(store.getView().loading).toBe(false));
    expect(ids(store)).toEqual([1, 2, 3, 4, 5]);
    expect(gone(store, 1)).toBeNull();
  });

  test("a new list starts with 20 cards again", async () => {
    server.cards = cardsOf(100);
    const store = await opened();
    store.more();
    store.more();
    expect(store.getView().visible).toBe(60);
    store.hide();
    store.show();
    await vi.waitFor(() => expect(store.getView().loading).toBe(false));
    expect(store.getView().visible).toBe(20);
  });

  test("more never shows more than there are", async () => {
    server.cards = cardsOf(30);
    const store = await opened();
    store.more();
    store.more();
    expect(store.getView().visible).toBe(30);
  });
});

describe("pulling down", () => {
  test("the list stays while it loads and then changes at once, as a new list", async () => {
    server.cards = cardsOf(30);
    const store = await opened();
    store.more();
    const before = store.getView().generation;
    server.cards = [card(50), card(51)];
    store.reload();
    expect(store.getView()).toMatchObject({ reloading: true, loading: false });
    expect(store.getView().items).toHaveLength(30);
    await vi.waitFor(() => expect(store.getView().reloading).toBe(false));
    expect(ids(store)).toEqual([50, 51]);
    expect(store.getView().visible).toBe(20);
    expect(store.getView().generation).toBe(before + 1);
  });

  test("a failed load keeps the list and says Offline", async () => {
    const store = await opened();
    getFails = "offline";
    store.reload();
    await vi.waitFor(() => expect(store.getView().offline).toBe(true));
    expect(store.getView().reloading).toBe(false);
    expect(ids(store)).toEqual([1, 2, 3, 4, 5]);
  });

  test("a pull down that fails on the screen with no list clears Updating, and the next pull works", async () => {
    getFails = "offline";
    const store = createForYouStore();
    store.show();
    await vi.waitFor(() => expect(store.getView().loadFailed).toBe("offline"));
    store.reload();
    expect(store.getView().reloading).toBe(true);
    await vi.waitFor(() => expect(gets).toBe(2));
    await vi.waitFor(() => expect(store.getView().reloading).toBe(false));
    getFails = null;
    store.reload();
    await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
    expect(store.getView()).toMatchObject({ reloading: false, loadFailed: null });
  });

  test("leaving the tab during a pull down clears Updating", async () => {
    const store = await opened();
    store.reload();
    expect(store.getView().reloading).toBe(true);
    store.hide();
    expect(store.getView().reloading).toBe(false);
  });
});

describe("filling in what is missing", () => {
  test("nothing on screen and incomplete: one refresh, Finding stays until it is done, then the list loads once", async () => {
    server = { cards: [], loved: 8, complete: false };
    const store = createForYouStore();
    store.show();
    await vi.waitFor(() => expect(store.getView().finding).toBe(true));
    expect(store.getView().items).toEqual([]);
    const refresh = await sent(0);
    expect(refresh).toMatchObject({ method: "POST", path: "/api/suggestions/refresh" });
    expect(gets).toBe(1);
    server = { cards: cardsOf(3), loved: 8, complete: true };
    refresh.ok();
    await vi.waitFor(() => expect(ids(store)).toEqual([1, 2, 3]));
    expect(gets).toBe(2);
    expect(store.getView().finding).toBe(false);
    expect(requests).toHaveLength(1);
  });

  test("the refresh gets 300 seconds, everything else 25", async () => {
    server = { cards: [], loved: 8, complete: false };
    const store = createForYouStore();
    store.show();
    await sent(0);
    expect(timeouts).toEqual([25_000, 300_000]);
  });

  test("cards on screen stay as they are when the refresh is done", async () => {
    server = { cards: cardsOf(5), loved: 8, complete: false };
    const store = await opened();
    (await sent(0)).ok();
    await flush();
    await flush();
    expect(gets).toBe(1);
    expect(ids(store)).toEqual([1, 2, 3, 4, 5]);
    expect(store.getView().finding).toBe(false);
  });

  test("a failed refresh says something only when there are no cards", async () => {
    server = { cards: [], loved: 8, complete: false };
    const empty = createForYouStore();
    empty.show();
    await answered(0, "fail");
    expect(empty.getView()).toMatchObject({ finding: false, findFailed: true });

    server = { cards: cardsOf(2), loved: 8, complete: false };
    const full = createForYouStore();
    full.show();
    await vi.waitFor(() => expect(full.getView().loaded).toBe(true));
    await answered(1, "fail");
    expect(full.getView()).toMatchObject({ finding: false, findFailed: false });
  });

  test("Try again after a failed refresh starts another one", async () => {
    server = { cards: [], loved: 8, complete: false };
    const store = createForYouStore();
    store.show();
    await answered(0, "fail");
    store.retry();
    expect(store.getView()).toMatchObject({ finding: true, findFailed: false });
    expect(await sent(1)).toMatchObject({ path: "/api/suggestions/refresh" });
  });

  test("a 503 fails the refresh too", async () => {
    server = { cards: [], loved: 8, complete: false };
    const store = createForYouStore();
    store.show();
    (await sent(0)).status(503);
    await vi.waitFor(() => expect(store.getView().findFailed).toBe(true));
  });

  test("leaving the tab and coming back while a refresh runs does not start a second one, and its end still loads the list", async () => {
    server = { cards: [], loved: 8, complete: false };
    const store = createForYouStore();
    store.show();
    const refresh = await sent(0);
    store.hide();
    store.show();
    await vi.waitFor(() => expect(gets).toBe(2));
    await flush();
    expect(requests).toHaveLength(1);
    expect(store.getView().finding).toBe(true);
    server = { cards: cardsOf(2), loved: 8, complete: true };
    refresh.ok();
    await vi.waitFor(() => expect(ids(store)).toEqual([1, 2]));
  });

  test("when the refresh ends while the tab is not shown, nothing loads, and the next open does", async () => {
    server = { cards: [], loved: 8, complete: false };
    const store = createForYouStore();
    store.show();
    const refresh = await sent(0);
    store.hide();
    server = { cards: cardsOf(2), loved: 8, complete: true };
    refresh.ok();
    await flush();
    await flush();
    expect(gets).toBe(1);
    store.show();
    await vi.waitFor(() => expect(ids(store)).toEqual([1, 2]));
    expect(requests).toHaveLength(1);
  });

  test("once per open: a list that is still incomplete after the refresh does not start another", async () => {
    server = { cards: [], loved: 8, complete: false };
    const store = createForYouStore();
    store.show();
    (await sent(0)).ok();
    await vi.waitFor(() => expect(gets).toBe(2));
    await vi.waitFor(() => expect(store.getView().findFailed).toBe(true));
    expect(requests).toHaveLength(1);
  });

  test("under 5 Loved there is no refresh and the count is known", async () => {
    server = { cards: [], loved: 3, complete: false };
    const store = await opened();
    await flush();
    expect(store.getView()).toMatchObject({ loved: 3, finding: false });
    expect(requests).toEqual([]);
  });
});

describe("answering a card", () => {
  test("+ Watchlist replaces the card at once, in its place, and saves the place", async () => {
    const store = await opened();
    store.watchlist(2);
    expect(ids(store)).toEqual([1, 2, 3, 4, 5]);
    expect(gone(store, 2)).toBe("Film 2 is on your watchlist");
    expect(await sent(0)).toMatchObject({ method: "PUT", path: "/api/library/2", body: watchlist });
  });

  test("Not interested hides the film", async () => {
    const store = await opened();
    store.notInterested(3);
    expect(gone(store, 3)).toBe("Film 3 won't be suggested again");
    expect(await sent(0)).toMatchObject({ path: "/api/library/3", body: { state: "hidden", tap: null, skipped: false } });
  });

  test.each([
    ["meh", "Film 1 was meh", { state: "sorted", tap: "meh", skipped: false }],
    ["liked", "You liked Film 1", { state: "sorted", tap: "liked", skipped: false }],
    ["loved", "You loved Film 1", { state: "sorted", tap: "loved", skipped: false }],
    ["skip", "You've seen Film 1. Sort it later in My films", { state: "unsorted", tap: null, skipped: true }],
  ] as const)("Seen it, %s", async (_choice, text, place) => {
    const store = await opened();
    store.seen(1, place);
    expect(gone(store, 1)).toBe(text);
    expect(await sent(0)).toMatchObject({ path: "/api/library/1", body: place });
  });

  test("Undo saves 'none' and brings the card back as it was; several can be undone, each on its own", async () => {
    const store = await opened();
    const before = item(store, 2).card;
    store.watchlist(2);
    store.notInterested(4);
    store.undo(2);
    expect(gone(store, 2)).toBeNull();
    expect(gone(store, 4)).not.toBeNull();
    expect(item(store, 2).card).toBe(before);
    await answered(0, "ok");
    await answered(1, "ok");
    expect(requests.map((r) => [r.path, r.body])).toEqual([
      ["/api/library/2", watchlist],
      ["/api/library/4", { state: "hidden", tap: null, skipped: false }],
      ["/api/library/2", none],
    ]);
  });

  test("saves go one at a time, in order", async () => {
    const store = await opened();
    store.watchlist(1);
    store.watchlist(2);
    store.undo(1);
    await flush();
    expect(requests).toHaveLength(1);
    await answered(0, "ok");
    expect(requests).toHaveLength(2);
    await answered(1, "ok");
    expect(requests.map((r) => [r.path, (r.body as { state: string }).state])).toEqual([
      ["/api/library/1", "watchlist"],
      ["/api/library/2", "watchlist"],
      ["/api/library/1", "none"],
    ]);
  });

  test("a failed save puts the card back, with Not saved on it, and not on the others", async () => {
    const store = await opened();
    store.watchlist(1);
    store.watchlist(2);
    await answered(0, "fail");
    expect(gone(store, 1)).toBeNull();
    expect(item(store, 1).notSaved).toBe(true);
    expect(gone(store, 2)).not.toBeNull();
    expect(item(store, 2).notSaved).toBe(false);
    await answered(1, "ok");
    expect(item(store, 2).notSaved).toBe(false);
  });

  test("a failed Undo takes the film off the list again, with Not saved", async () => {
    const store = await opened();
    store.watchlist(1);
    await answered(0, "ok");
    store.undo(1);
    expect(gone(store, 1)).toBeNull();
    await answered(1, "fail");
    expect(gone(store, 1)).toBe("Film 1 is on your watchlist");
    expect(item(store, 1).notSaved).toBe(true);
  });

  test("a tap and its Undo that both fail leave the card as it is, and say nothing, as the screen did not change", async () => {
    const store = await opened();
    store.watchlist(1);
    store.undo(1);
    await answered(0, "fail");
    expect(item(store, 1).notSaved).toBe(false);
    await answered(1, "fail");
    expect(gone(store, 1)).toBeNull();
    expect(item(store, 1).notSaved).toBe(false);
  });

  test("a tap that fails but whose Undo works says nothing: the card is right", async () => {
    const store = await opened();
    store.watchlist(1);
    store.undo(1);
    await answered(0, "fail");
    await answered(1, "ok");
    expect(gone(store, 1)).toBeNull();
    expect(item(store, 1).notSaved).toBe(false);
  });

  test("tapping again clears the message", async () => {
    const store = await opened();
    store.watchlist(1);
    await answered(0, "fail");
    store.watchlist(1);
    expect(item(store, 1).notSaved).toBe(false);
  });

  test("a failure while the browser is on its way to the login says nothing", async () => {
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("window", { location: { pathname: "/for-you", href: "http://localhost/for-you", assign: vi.fn(), reload: vi.fn() } });
    const store = await opened();
    store.watchlist(1);
    store.watchlist(2);
    (await sent(0)).status(401);
    await flush();
    expect(item(store, 1).notSaved).toBe(false);
    expect(await sent(1)).toBeDefined();
  });

  test("a film that is not on screen is ignored", async () => {
    const store = await opened();
    store.watchlist(99);
    store.undo(99);
    await flush();
    expect(requests).toEqual([]);
  });
});

describe("hiding a description", () => {
  test("it goes at once, is saved, and Undo shows it again", async () => {
    const store = await opened();
    store.hidePremise(1);
    expect(item(store, 1).premiseHidden).toBe(true);
    expect(await sent(0)).toMatchObject({ method: "PUT", path: "/api/premises/1" });
    await answered(0, "ok");
    store.showPremise(1);
    expect(item(store, 1).premiseHidden).toBe(false);
    expect(await sent(1)).toMatchObject({ method: "DELETE", path: "/api/premises/1" });
  });

  test("a failed save brings it back, with Not saved", async () => {
    const store = await opened();
    store.hidePremise(1);
    await answered(0, "fail");
    expect(item(store, 1).premiseHidden).toBe(false);
    expect(item(store, 1).notSaved).toBe(true);
  });

  test("a failed save of the film's place does not undo a description hidden meanwhile", async () => {
    const store = await opened();
    store.watchlist(1);
    store.hidePremise(1);
    await answered(0, "fail");
    await answered(1, "ok");
    expect(gone(store, 1)).toBeNull();
    expect(item(store, 1).premiseHidden).toBe(true);
  });
});
