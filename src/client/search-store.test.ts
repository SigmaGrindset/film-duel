import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createAddStore } from "./add-store";
import { stubFetch, type Request } from "./fake-fetch";
import { createSearchStore } from "./search-store";

const found = (id: number, place = "none", extra: object = {}) => ({ id, title: `Film ${id}`, year: 2000 + id, posterPath: null, place, ...extra });
const loved = { state: "sorted", tap: "loved", skipped: false } as const;
const watchlist = { state: "watchlist", tap: null, skipped: false } as const;

let requests: Request[];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  requests = stubFetch();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const settle = () => vi.advanceTimersByTimeAsync(0);
const searches = () => requests.filter((r) => r.method === "GET");
const titles = () => searches().map((r) => decodeURIComponent(r.path.split("title=")[1]));
function opened() {
  const adds = createAddStore();
  const store = createSearchStore(adds);
  store.show();
  return { store, adds };
}
const places = (store: ReturnType<typeof createSearchStore>) => store.getView().results?.map((r) => r.place);

describe("when it searches", () => {
  test("opening starts empty", () => {
    const { store } = opened();
    expect(store.getView()).toMatchObject({ query: "", status: "idle", results: null });
  });

  test("300 ms after typing stops, not before, and typing again waits again", async () => {
    const { store } = opened();
    store.type("Fil");
    await vi.advanceTimersByTimeAsync(299);
    expect(searches()).toHaveLength(0);
    store.type("Film");
    await vi.advanceTimersByTimeAsync(299);
    expect(searches()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(titles()).toEqual(["Film"]);
  });

  test("Enter searches at once, and the waiting is over", async () => {
    const { store } = opened();
    store.type("Film");
    store.submit();
    await settle();
    expect(titles()).toEqual(["Film"]);
    await vi.advanceTimersByTimeAsync(500);
    expect(searches()).toHaveLength(1);
  });

  test("spaces around the title are ignored, and the same title is not searched twice in a row", async () => {
    const { store } = opened();
    store.type("  Film 1 ");
    await vi.advanceTimersByTimeAsync(300);
    expect(titles()).toEqual(["Film 1"]);
    requests[0].ok({ films: [found(1)] });
    await settle();
    store.type("Film 1");
    await vi.advanceTimersByTimeAsync(300);
    store.type("Film 1   ");
    store.submit();
    await settle();
    expect(searches()).toHaveLength(1);
    store.type("Film 2");
    await vi.advanceTimersByTimeAsync(300);
    expect(titles()).toEqual(["Film 1", "Film 2"]);
  });

  test("a title made of spaces is not searched", async () => {
    const { store } = opened();
    store.type("    ");
    store.submit();
    await vi.advanceTimersByTimeAsync(500);
    expect(searches()).toHaveLength(0);
    expect(store.getView().status).toBe("idle");
  });

  test("an empty field clears the results and stops a search that is waiting", async () => {
    const { store } = opened();
    store.type("Film 1");
    await vi.advanceTimersByTimeAsync(300);
    requests[0].ok({ films: [found(1)] });
    await settle();
    expect(store.getView().results).toHaveLength(1);
    store.type("");
    expect(store.getView()).toMatchObject({ status: "idle", results: null });
    store.type("Film 2");
    store.type("");
    await vi.advanceTimersByTimeAsync(500);
    expect(searches()).toHaveLength(1);
    // Searching the same title as before the clearing works again.
    store.type("Film 1");
    await vi.advanceTimersByTimeAsync(300);
    expect(searches()).toHaveLength(2);
  });

  test("an answer that comes after a newer search was started is thrown away", async () => {
    const { store } = opened();
    store.type("Film 1");
    store.submit();
    store.type("Film 2");
    store.submit();
    await settle();
    requests[1].ok({ films: [found(2)] });
    await settle();
    requests[0].ok({ films: [found(1)] });
    await settle();
    expect(store.getView().results?.map((r) => r.film.id)).toEqual([2]);
    expect(store.getView().status).toBe("ready");
  });

  test("an answer that comes after the field was emptied is thrown away", async () => {
    const { store } = opened();
    store.type("Film 1");
    store.submit();
    await settle();
    store.type("");
    requests[0].ok({ films: [found(1)] });
    await settle();
    expect(store.getView()).toMatchObject({ status: "idle", results: null });
  });

  test("the field takes at most 200 characters", () => {
    const { store } = opened();
    store.type("a".repeat(250));
    expect(store.getView().query).toHaveLength(200);
  });

  test("opening the page again starts empty", async () => {
    const { store } = opened();
    store.type("Film 1");
    store.submit();
    await settle();
    requests[0].ok({ films: [found(1)] });
    await settle();
    store.hide();
    store.show();
    expect(store.getView()).toMatchObject({ query: "", status: "idle", results: null });
    // The same title works again.
    store.type("Film 1");
    store.submit();
    await settle();
    expect(searches()).toHaveLength(2);
  });
});

describe("what it shows", () => {
  test("the first search is 'searching', and a later one keeps the old results", async () => {
    const { store } = opened();
    store.type("Film 1");
    store.submit();
    await settle();
    expect(store.getView()).toMatchObject({ status: "searching", results: null });
    requests[0].ok({ films: [found(1), found(2, "sorted")] });
    await settle();
    expect(store.getView().status).toBe("ready");
    store.type("Film 3");
    store.submit();
    await settle();
    expect(store.getView().results).toHaveLength(2);
    requests[1].ok({ films: [found(3)] });
    await settle();
    expect(store.getView().results?.map((r) => r.film.id)).toEqual([3]);
  });

  test("a result has the title, year and place as the server gave them", async () => {
    const { store } = opened();
    store.type("Film");
    store.submit();
    await settle();
    requests[0].ok({ films: [found(1, "watchlist", { year: null })] });
    await settle();
    expect(store.getView().results?.[0]).toMatchObject({ film: { id: 1, title: "Film 1", year: null }, place: "watchlist", notSaved: false });
  });

  test("nothing found is ready with no results", async () => {
    const { store } = opened();
    store.type("Nothing");
    store.submit();
    await settle();
    requests[0].ok({ films: [] });
    await settle();
    expect(store.getView()).toMatchObject({ status: "ready", results: [] });
  });

  test("every failure from the server says the search is unavailable, no connection says that", async () => {
    const { store } = opened();
    for (const code of [503, 500, 400]) {
      store.type(`Film ${code}`);
      store.submit();
      await settle();
      requests.at(-1)!.status(code);
      await settle();
      expect(store.getView()).toMatchObject({ status: "unavailable", results: null });
    }
    store.type("Film off");
    store.submit();
    await settle();
    requests.at(-1)!.fail();
    await settle();
    expect(store.getView().status).toBe("offline");
  });

  test("Try again searches the same title again", async () => {
    const { store } = opened();
    store.type("Film 1");
    store.submit();
    await settle();
    requests[0].status(503);
    await settle();
    store.retry();
    await settle();
    expect(titles()).toEqual(["Film 1", "Film 1"]);
    requests[1].ok({ films: [found(1)] });
    await settle();
    expect(store.getView().status).toBe("ready");
  });
});

describe("Seen it and Watchlist on a result", () => {
  async function withResults(...films: object[]) {
    const { store, adds } = opened();
    store.type("Film");
    store.submit();
    await settle();
    requests[0].ok({ films });
    await settle();
    return { store, adds };
  }
  const posts = () => requests.filter((r) => r.method === "POST");

  test("the result changes at once, and the add is sent", async () => {
    const { store } = await withResults(found(1), found(2, "watchlist"));
    store.add(1, watchlist);
    store.add(2, loved);
    expect(places(store)).toEqual(["watchlist", "sorted"]);
    await settle();
    expect(posts().map((r) => [r.path, r.body])).toEqual([["/api/library/1", watchlist], ["/api/library/2", loved]]);
  });

  test("a skip is shown as seen", async () => {
    const { store } = await withResults(found(1));
    store.add(1, { state: "unsorted", tap: null, skipped: true });
    expect(places(store)).toEqual(["unsorted"]);
  });

  test("a failed add puts the result back with 'not saved', a new try clears that", async () => {
    const { store } = await withResults(found(1, "hidden"));
    store.add(1, loved);
    await settle();
    posts()[0].fail();
    await settle();
    expect(store.getView().results?.[0]).toMatchObject({ place: "hidden", notSaved: true });
    store.add(1, loved);
    expect(store.getView().results?.[0]).toMatchObject({ place: "sorted", notSaved: false });
  });

  test("a failed add that comes after a new search does not touch the new results", async () => {
    const { store } = await withResults(found(1));
    store.add(1, loved);
    await settle();
    store.type("Other");
    store.submit();
    await settle();
    requests[1].ok({ films: [found(1, "sorted")] });
    await settle();
    posts()[0].fail();
    await settle();
    expect(store.getView().results?.[0]).toMatchObject({ place: "sorted", notSaved: false });
  });

  test("when the answer is 'already', the same search runs again to get the right places", async () => {
    const { store } = await withResults(found(1, "none"));
    store.add(1, watchlist);
    await settle();
    posts()[0].ok({ result: "already" });
    await settle();
    expect(titles()).toEqual(["Film", "Film"]);
    requests.at(-1)!.ok({ films: [found(1, "sorted")] });
    await settle();
    expect(places(store)).toEqual(["sorted"]);
  });

  test("a slow add does not block searching", async () => {
    const { store } = await withResults(found(1));
    store.add(1, loved);
    store.type("Film 2");
    store.submit();
    await settle();
    expect(titles()).toEqual(["Film", "Film 2"]);
  });
});
