import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Place } from "@/server/library";
import type { FilmTile, Tap } from "@/taste/types";
import { createAddStore } from "./add-store";
import { stubFetch, type Request } from "./fake-fetch";
import { createMyFilmsStore, type Others } from "./my-films-store";
import { createSaveQueue } from "./save-queue";

type Ranked = FilmTile & { tap: Tap; imdbRating: number | null };
type Unsorted = FilmTile & { skipped: boolean };
const tile = (id: number): FilmTile => ({ id, title: `Film ${id}`, year: 2000, posterPath: null });
const order: Tap[] = ["loved", "liked", "meh"];

/** What the pretend server holds. Ranking: best answer first, then by id. */
let ranking: Ranked[];
let unsorted: Unsorted[];
let requests: Request[];
let gets: () => number;
/** Saves answer at once, or wait for the test, or fail. */
let saves: "auto" | "hold" | "fail";
let readFails: "offline" | "error" | null;
let hold: boolean;
let calls: string[];
let others: Others;

const sortRanking = () => ranking.sort((a, b) => order.indexOf(a.tap) - order.indexOf(b.tap) || a.id - b.id);
const taste = () => [`${ranking.length} ranked, ${ranking.filter((f) => f.tap === "loved").length} loved`];

/** What a save does on the pretend server. */
function apply(id: number, place: Place) {
  const known = ranking.find((f) => f.id === id) ?? unsorted.find((f) => f.id === id);
  ranking = ranking.filter((f) => f.id !== id);
  unsorted = unsorted.filter((f) => f.id !== id);
  if (place.state === "sorted") ranking.push({ ...tile(id), tap: place.tap!, imdbRating: 7 });
  if (place.state === "unsorted" && known) unsorted.push({ ...tile(id), skipped: place.skipped });
  sortRanking();
}

beforeEach(() => {
  ranking = [
    { ...tile(1), tap: "loved", imdbRating: 8 },
    { ...tile(2), tap: "loved", imdbRating: 7.5 },
    { ...tile(3), tap: "liked", imdbRating: null },
    { ...tile(4), tap: "meh", imdbRating: 6 },
  ];
  unsorted = [{ ...tile(10), skipped: true }, { ...tile(11), skipped: false }];
  saves = "auto";
  readFails = null;
  hold = false;
  calls = [];
  others = {
    forgetInSort: (id) => void calls.push(`sort ${id}`),
    forgetInDuels: (id) => void calls.push(`duels ${id}`),
    stopDueling: async () => "saved",
  };
  requests = stubFetch(({ method, path, body }) => {
    if (method === "GET") {
      if (hold) return undefined;
      if (readFails === "offline") throw new TypeError("offline");
      if (readFails === "error") return new Response(null, { status: 500 });
      return Response.json({ ranking: structuredClone(ranking), unsorted: structuredClone(unsorted), taste: taste() });
    }
    if (saves === "hold") return undefined;
    if (saves === "fail") return new Response(null, { status: 500 });
    apply(Number(path.split("/").at(-1)), body as Place);
    return new Response(null, { status: 204 });
  });
  gets = () => requests.filter((r) => r.method === "GET").length;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
type Store = ReturnType<typeof createMyFilmsStore>;
const puts = () => requests.filter((r) => r.method === "PUT");
async function opened(queue = createSaveQueue(() => {}), adds = createAddStore()) {
  const store = createMyFilmsStore(queue, adds, others);
  store.show();
  await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
  return { store, queue, adds };
}
const rankIds = (store: Store) => store.getView().ranking.map((i) => i.card.id);
const unsortedIds = (store: Store) => store.getView().unsorted.map((i) => i.card.id);
const rank = (store: Store, id: number) => store.getView().ranking.find((i) => i.card.id === id)!;
const sorted = (tap: Tap): Place => ({ state: "sorted", tap, skipped: false });
/** Waits for the reads that follow saves to be done. */
const settled = async (queue: { pending(): number }) => {
  await vi.waitFor(() => expect(queue.pending()).toBe(0));
  await flush();
  await flush();
};

describe("opening", () => {
  test("loading until the lists are there, then as the server gave them, ranking part first", async () => {
    const store = createMyFilmsStore(createSaveQueue(() => {}), createAddStore(), others);
    expect(store.getView()).toMatchObject({ loading: true, loaded: false, part: "ranking" });
    store.show();
    await vi.waitFor(() => expect(store.getView().loaded).toBe(true));
    expect(store.getView()).toMatchObject({ loading: false, loadFailed: null, offline: false });
    expect(rankIds(store)).toEqual([1, 2, 3, 4]);
    expect(unsortedIds(store)).toEqual([10, 11]);
    expect(store.getView().taste).toEqual(["4 ranked, 2 loved"]);
    expect(rank(store, 3)).toMatchObject({ tap: "liked", gone: null, notSaved: false });
  });

  test("opening again is loading at once, never the old list first, and the part chosen stays", async () => {
    const { store } = await opened();
    store.setPart("unsorted");
    store.hide();
    expect(store.getView().loading).toBe(true);
    ranking = ranking.slice(1);
    store.show();
    expect(store.getView().loading).toBe(true);
    await vi.waitFor(() => expect(store.getView().loading).toBe(false));
    expect(rankIds(store)).toEqual([2, 3, 4]);
    expect(store.getView().part).toBe("unsorted");
  });

  test("a first read that fails says how, and Try again reads", async () => {
    readFails = "offline";
    const store = createMyFilmsStore(createSaveQueue(() => {}), createAddStore(), others);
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
    const store = createMyFilmsStore(createSaveQueue(() => {}), createAddStore(), others);
    store.show();
    await vi.waitFor(() => expect(store.getView().loadFailed).toBe("error"));
  });

  test("a read that fails after a list was shown keeps the older list and says Offline", async () => {
    const { store } = await opened();
    store.hide();
    readFails = "offline";
    store.show();
    await vi.waitFor(() => expect(store.getView().offline).toBe(true));
    expect(store.getView()).toMatchObject({ loading: false, loaded: true });
    expect(rankIds(store)).toEqual([1, 2, 3, 4]);
  });

  test("the read waits for saves, so a film just changed does not come back as it was", async () => {
    const queue = createSaveQueue(() => {});
    const { store } = await opened(queue);
    store.hide();
    let finish!: () => void;
    queue.add(() => new Promise<void>((resolve) => (finish = resolve)), () => {});
    const before = gets();
    store.show();
    await flush();
    expect(gets()).toBe(before);
    finish();
    await vi.waitFor(() => expect(gets()).toBe(before + 1));
  });
});

describe("changing an answer", () => {
  test("the mark changes at once, it is saved, and when saved the film moves to its place", async () => {
    saves = "hold";
    const { store, queue } = await opened();
    store.answer(1, "meh");
    expect(rank(store, 1).tap).toBe("meh");
    expect(rankIds(store)).toEqual([1, 2, 3, 4]);
    await flush();
    expect(puts()[0]).toMatchObject({ path: "/api/library/1", body: sorted("meh") });
    const before = gets();
    puts()[0].ok();
    apply(1, sorted("meh"));
    await settled(queue);
    expect(gets()).toBe(before + 1);
    expect(rankIds(store)).toEqual([2, 3, 1, 4]);
    expect(store.getView().taste).toEqual(["4 ranked, 1 loved"]);
  });

  test("the sort tells itself to forget the film, the duels do not: it is still ranked", async () => {
    const { store } = await opened();
    store.answer(1, "liked");
    expect(calls).toEqual(["sort 1"]);
  });

  test("the same answer again saves nothing", async () => {
    const { store } = await opened();
    store.answer(1, "loved");
    await flush();
    expect(puts()).toEqual([]);
    expect(calls).toEqual([]);
  });

  test("two changes in a row read once, after the last save", async () => {
    saves = "hold";
    const { store, queue } = await opened();
    const before = gets();
    store.answer(1, "meh");
    store.answer(2, "meh");
    await flush();
    puts()[0].ok();
    apply(1, sorted("meh"));
    await flush();
    await vi.waitFor(() => expect(puts().length).toBe(2));
    expect(gets()).toBe(before);
    puts()[1].ok();
    apply(2, sorted("meh"));
    await settled(queue);
    expect(gets()).toBe(before + 1);
    expect(rankIds(store)).toEqual([3, 1, 2, 4]);
  });

  test("a failed save puts the answer back as the server has it, with the message, and nothing is read", async () => {
    saves = "fail";
    const { store, queue } = await opened();
    const before = gets();
    store.answer(1, "meh");
    await settled(queue);
    expect(rank(store, 1)).toMatchObject({ tap: "loved", notSaved: true });
    expect(gets()).toBe(before);
  });

  test("a message stays through the read that another film's save causes", async () => {
    const { store, queue } = await opened();
    saves = "fail";
    store.answer(1, "meh");
    await settled(queue);
    saves = "auto";
    store.answer(4, "loved");
    await settled(queue);
    expect(rank(store, 1)).toMatchObject({ tap: "loved", notSaved: true });
    expect(rankIds(store)).toEqual([1, 2, 4, 3]);
  });

  test("the film stays where it is on screen until the read, and a failure of the read changes nothing", async () => {
    const { store, queue } = await opened();
    readFails = "offline";
    store.answer(1, "meh");
    await settled(queue);
    expect(rankIds(store)).toEqual([1, 2, 3, 4]);
    expect(rank(store, 1).tap).toBe("meh");
  });

  test("a read that fails with no answer says Offline, and the next read that works takes it away", async () => {
    const { store, queue } = await opened();
    readFails = "offline";
    store.answer(1, "meh");
    await settled(queue);
    expect(store.getView().offline).toBe(true);
    readFails = null;
    store.answer(2, "meh");
    await settled(queue);
    expect(store.getView().offline).toBe(false);
    expect(rankIds(store)).toEqual([3, 1, 2, 4]);
  });

  test("a read that fails with a server error says nothing", async () => {
    const { store, queue } = await opened();
    readFails = "error";
    store.answer(1, "meh");
    await settled(queue);
    expect(store.getView().offline).toBe(false);
  });

  test("a read does not start a new page of the list: nothing scrolls to the top", async () => {
    const { store, queue } = await opened();
    const generation = store.getView().generation;
    store.answer(1, "meh");
    await settled(queue);
    expect(store.getView().generation).toBe(generation);
  });
});

describe("an open row", () => {
  test("a read that lands while a row is open changes nothing in the list, and the film moves when the row closes", async () => {
    const { store, queue } = await opened();
    store.answer(1, "meh");
    store.holdRows(true);
    await settled(queue);
    expect(rankIds(store)).toEqual([1, 2, 3, 4]);
    store.holdRows(false);
    expect(rankIds(store)).toEqual([2, 3, 1, 4]);
  });

  test("the taste is updated at once, also while a row is open", async () => {
    const { store, queue } = await opened();
    store.holdRows(true);
    store.answer(1, "meh");
    await settled(queue);
    expect(store.getView().taste).toEqual(["4 ranked, 1 loved"]);
    expect(rankIds(store)).toEqual([1, 2, 3, 4]);
  });

  test("opening another row while one is open is still open, and a read that lands then waits too", async () => {
    saves = "hold";
    const { store, queue } = await opened();
    store.holdRows(true);
    store.answer(1, "meh");
    await flush();
    store.holdRows(true);
    puts()[0].ok();
    apply(1, sorted("meh"));
    await settled(queue);
    expect(rankIds(store)).toEqual([1, 2, 3, 4]);
    store.holdRows(false);
    expect(rankIds(store)).toEqual([2, 3, 1, 4]);
  });

  test("a result put aside is not used when a newer change was made since: it is read again", async () => {
    const { store, queue } = await opened();
    store.holdRows(true);
    store.answer(1, "meh");
    await settled(queue);
    saves = "hold";
    store.answer(4, "loved");
    await flush();
    const before = gets();
    store.holdRows(false);
    expect(rankIds(store)).toEqual([1, 2, 3, 4]);
    puts().at(-1)!.ok();
    apply(4, sorted("loved"));
    await settled(queue);
    expect(gets()).toBeGreaterThan(before);
    expect(rankIds(store)).toEqual([2, 4, 3, 1]);
  });

  test("a change made after the read was put aside makes the release read again, not apply the old list", async () => {
    const { store, queue } = await opened();
    store.holdRows(true);
    store.answer(1, "meh");
    await settled(queue);
    saves = "hold";
    store.answer(4, "loved");
    const before = gets();
    store.holdRows(false);
    await flush();
    // The old result was not applied: film 4 is not above film 3 on a list that does not know about it.
    expect(rankIds(store)).toEqual([1, 2, 3, 4]);
    expect(gets()).toBe(before);
  });

  test("leaving the screen lets go of the hold, and a result put aside is dropped: the next opening reads", async () => {
    const { store, queue } = await opened();
    store.holdRows(true);
    store.answer(1, "meh");
    await settled(queue);
    store.hide();
    store.show();
    await vi.waitFor(() => expect(store.getView().loading).toBe(false));
    expect(rankIds(store)).toEqual([2, 3, 1, 4]);
    store.answer(2, "meh");
    await settled(queue);
    expect(rankIds(store)).toEqual([3, 1, 2, 4]);
  });
});

describe("Don't rank it", () => {
  test("the film is gone with Undo, saved as unranked with the film's tap, the ranking is not read again", async () => {
    const { store, queue } = await opened();
    const before = gets();
    store.unrank(3);
    expect(rank(store, 3)).toMatchObject({ gone: "Film 3 isn't ranked any more. You can restore it in Settings", canUndo: true });
    await settled(queue);
    expect(puts()[0]).toMatchObject({ path: "/api/library/3", body: { state: "unranked", tap: "liked", skipped: false } });
    // Only the taste is read again: the film keeps its place and its Undo.
    expect(gets()).toBe(before + 1);
    expect(rankIds(store)).toEqual([1, 2, 3, 4]);
    expect(rank(store, 3).gone).not.toBeNull();
    expect(store.getView().taste).toEqual(["3 ranked, 2 loved"]);
  });

  test("the sort and the duels forget the film", async () => {
    const { store } = await opened();
    store.unrank(3);
    expect(calls).toEqual(["sort 3", "duels 3"]);
  });

  test("Undo saves the film as sorted again with its tap, and the row is a row again", async () => {
    const { store, queue } = await opened();
    store.unrank(3);
    await settled(queue);
    store.restore(3);
    expect(rank(store, 3).gone).toBeNull();
    await settled(queue);
    expect(puts()[1]).toMatchObject({ path: "/api/library/3", body: sorted("liked") });
    expect(store.getView().taste).toEqual(["4 ranked, 2 loved"]);
  });

  test("a failed save puts the row back with the message", async () => {
    saves = "fail";
    const { store, queue } = await opened();
    store.unrank(3);
    await settled(queue);
    expect(rank(store, 3)).toMatchObject({ gone: null, notSaved: true });
  });

  test("the next read of the ranking drops the film, as it is not ranked", async () => {
    const { store, queue } = await opened();
    store.unrank(3);
    await settled(queue);
    store.answer(4, "loved");
    await settled(queue);
    expect(rankIds(store)).toEqual([1, 2, 4]);
  });
});

describe("I haven't seen it", () => {
  test("the film is gone without Undo, saved as none, and the duels forget the film", async () => {
    const { store, queue } = await opened();
    store.remove(2);
    expect(rank(store, 2)).toMatchObject({ gone: "Film 2 is out of your films", canUndo: false });
    await settled(queue);
    expect(puts()[0]).toMatchObject({ path: "/api/library/2", body: { state: "none", tap: null, skipped: false } });
    expect(calls).toEqual(["sort 2", "duels 2"]);
  });

  test("a failed save puts the row back, with the message", async () => {
    saves = "fail";
    const { store, queue } = await opened();
    store.remove(2);
    await settled(queue);
    expect(rank(store, 2)).toMatchObject({ gone: null, notSaved: true });
  });
});

describe("Unsorted", () => {
  test("an answer makes the film gone with the texts used elsewhere, and the ranking has the film", async () => {
    const { store, queue } = await opened();
    store.sortUnsorted(11, "loved");
    expect(store.getView().unsorted.find((i) => i.card.id === 11)!.gone).toBe("You loved Film 11");
    await settled(queue);
    expect(puts()[0]).toMatchObject({ path: "/api/library/11", body: sorted("loved") });
    expect(rankIds(store)).toEqual([1, 2, 11, 3, 4]);
    expect(unsortedIds(store)).toEqual([10, 11]);
    expect(calls).toEqual(["sort 11"]);
  });

  test("meh and liked say it as the other screens do", async () => {
    const { store } = await opened();
    store.sortUnsorted(11, "meh");
    store.sortUnsorted(10, "liked");
    const text = (id: number) => store.getView().unsorted.find((i) => i.card.id === id)!.gone;
    expect(text(11)).toBe("Film 11 was meh");
    expect(text(10)).toBe("You liked Film 10");
  });

  test("Undo saves unsorted with skipped as it was, and the ranking is read again", async () => {
    const { store, queue } = await opened();
    store.sortUnsorted(10, "meh");
    await settled(queue);
    store.undoUnsorted(10);
    expect(store.getView().unsorted.find((i) => i.card.id === 10)!.gone).toBeNull();
    await settled(queue);
    expect(puts()[1]).toMatchObject({ path: "/api/library/10", body: { state: "unsorted", tap: null, skipped: true } });
    expect(rankIds(store)).toEqual([1, 2, 3, 4]);
    expect(calls).toEqual(["sort 10", "sort 10", "duels 10"]);
  });

  test("Undo of a film that was not skipped keeps it not skipped", async () => {
    const { store, queue } = await opened();
    store.sortUnsorted(11, "meh");
    await settled(queue);
    store.undoUnsorted(11);
    await settled(queue);
    expect(puts()[1].body).toEqual({ state: "unsorted", tap: null, skipped: false });
  });

  test("I haven't seen it needs no question: saved as none, with Undo", async () => {
    const { store, queue } = await opened();
    store.removeUnsorted(10);
    expect(store.getView().unsorted[0].gone).toBe("Film 10 is out of your films");
    await settled(queue);
    expect(puts()[0]).toMatchObject({ path: "/api/library/10", body: { state: "none", tap: null, skipped: false } });
    store.undoUnsorted(10);
    await settled(queue);
    expect(puts()[1].body).toEqual({ state: "unsorted", tap: null, skipped: true });
  });

  test("a failed save puts the row back, with the message", async () => {
    saves = "fail";
    const { store, queue } = await opened();
    store.sortUnsorted(11, "loved");
    await settled(queue);
    expect(store.getView().unsorted.find((i) => i.card.id === 11)).toMatchObject({ gone: null, notSaved: true });
  });

  test("films that are gone stay in the items when the lists are read again for another film", async () => {
    const { store, queue } = await opened();
    store.sortUnsorted(11, "loved");
    await settled(queue);
    store.answer(1, "meh");
    await settled(queue);
    expect(unsortedIds(store)).toEqual([10, 11]);
    expect(store.getView().unsorted.find((i) => i.card.id === 11)!.gone).not.toBeNull();
  });
});

describe("Continue sorting", () => {
  test("it asks the sort to stop dueling, says so meanwhile, and gives the result", async () => {
    let finish!: (left: "saved") => void;
    others.stopDueling = () => new Promise((resolve) => (finish = resolve));
    const { store } = await opened();
    const done = store.continueSorting();
    expect(store.getView().continuing).toBe(true);
    finish("saved");
    expect(await done).toBe("saved");
    expect(store.getView()).toMatchObject({ continuing: false, continueFailed: false });
  });

  test("a failed save is told, and cleared by the next try", async () => {
    others.stopDueling = async () => "failed";
    const { store } = await opened();
    expect(await store.continueSorting()).toBe("failed");
    expect(store.getView().continueFailed).toBe(true);
    others.stopDueling = async () => "saved";
    await store.continueSorting();
    expect(store.getView().continueFailed).toBe(false);
  });

  test("a browser on its way to the login says nothing", async () => {
    others.stopDueling = async () => "left";
    const { store } = await opened();
    expect(await store.continueSorting()).toBe("left");
    expect(store.getView().continueFailed).toBe(false);
  });
});

describe("films added from the search", () => {
  const add = (adds: ReturnType<typeof createAddStore>, id: number, place: Place) => adds.add({ id, title: `Film ${id}` }, place);
  const seen = (tap: Tap): Place => sorted(tap);
  const skip: Place = { state: "unsorted", tap: null, skipped: true };

  beforeEach(() => {
    // The pretend server's add route.
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (path: string, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST") {
        const place = JSON.parse(init.body!) as Place;
        const id = Number(path.split("/").at(-1));
        apply(id, place);
        if (place.state === "unsorted") unsorted = [{ ...tile(id), skipped: place.skipped }, ...unsorted.filter((f) => f.id !== id)];
        requests.push({ method: "POST", path, body: place } as Request);
        return Response.json({ result: "added" });
      }
      return real(path, init as RequestInit);
    });
  });

  test("a film added as seen shows in the ranking, and the taste is read again", async () => {
    const { store, adds, queue } = await opened();
    await add(adds, 20, seen("loved"));
    await settled(queue);
    await vi.waitFor(() => expect(rankIds(store)).toEqual([1, 2, 20, 3, 4]));
    expect(store.getView().taste).toEqual(["5 ranked, 3 loved"]);
  });

  test("a film added with Skip shows on top of Unsorted, and what was there stays", async () => {
    const { store, adds } = await opened();
    store.sortUnsorted(11, "loved");
    await flush();
    await add(adds, 21, skip);
    await vi.waitFor(() => expect(unsortedIds(store)).toEqual([21, 10, 11]));
    expect(store.getView().unsorted.find((i) => i.card.id === 11)!.gone).not.toBeNull();
  });

  test("a film added from the search stays out of the lists while a row is open, and comes in when it closes", async () => {
    const { store, adds } = await opened();
    store.holdRows(true);
    await add(adds, 21, skip);
    await flush();
    await flush();
    expect(unsortedIds(store)).toEqual([10, 11]);
    await add(adds, 20, seen("loved"));
    await flush();
    await flush();
    expect(rankIds(store)).toEqual([1, 2, 3, 4]);
    store.holdRows(false);
    expect(unsortedIds(store)).toEqual([21, 10, 11]);
    expect(rankIds(store)).toEqual([1, 2, 20, 3, 4]);
  });

  test("an add to the watchlist shows nothing here and reads nothing", async () => {
    const { store, adds } = await opened();
    const before = gets();
    await add(adds, 22, { state: "watchlist", tap: null, skipped: false });
    await flush();
    expect(gets()).toBe(before);
    expect(store.getView().ranking.length).toBe(4);
  });

  test("an add that ends while the screen is not shown reads nothing: the next opening reads", async () => {
    const { store, adds } = await opened();
    store.hide();
    const before = gets();
    await add(adds, 20, seen("loved"));
    await flush();
    expect(gets()).toBe(before);
  });

  test("an add that ends while the first read is loading is read again when that is done", async () => {
    const { store, adds } = await opened();
    store.hide();
    hold = true;
    store.show();
    await flush();
    await add(adds, 20, seen("loved"));
    hold = false;
    requests.filter((r) => r.method === "GET" && !r.done).forEach((r) => r.ok({ ranking: structuredClone(ranking.filter((f) => f.id !== 20)), unsorted, taste: ["old"] }));
    await vi.waitFor(() => expect(rankIds(store)).toContain(20));
  });

  test("a failed add changes nothing here: its row comes from the add store", async () => {
    const { store, adds } = await opened();
    vi.stubGlobal("fetch", async () => new Response(null, { status: 500 }));
    const before = rankIds(store);
    await adds.add({ id: 30, title: "Film 30" }, seen("loved"));
    expect(adds.getView().rows[0]).toMatchObject({ id: 30, status: "failed" });
    expect(rankIds(store)).toEqual(before);
  });
});
