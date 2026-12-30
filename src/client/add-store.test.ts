import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createAddStore } from "./add-store";
import { stubFetch, type Request } from "./fake-fetch";

const watchlist = { state: "watchlist", tap: null, skipped: false } as const;
const loved = { state: "sorted", tap: "loved", skipped: false } as const;
const film = (id: number) => ({ id, title: `Film ${id}` });

let requests: Request[];
beforeEach(() => {
  requests = stubFetch();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("adding", () => {
  test("it posts the place, and gives up after 65 seconds", async () => {
    const adds = createAddStore();
    const result = adds.add(film(7), loved);
    await flush();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: "POST", path: "/api/library/7", body: loved, timeout: 65_000 });
    requests[0].ok({ result: "added" });
    await expect(result).resolves.toBe("added");
  });

  test("the answer 'already' is passed on, with no row left", async () => {
    const adds = createAddStore();
    const result = adds.add(film(7), watchlist);
    await flush();
    requests[0].ok({ result: "already" });
    await expect(result).resolves.toBe("already");
    expect(adds.getView().rows).toEqual([]);
  });

  test("adds of different films run at the same time", async () => {
    const adds = createAddStore();
    void adds.add(film(1), watchlist);
    void adds.add(film(2), loved);
    await flush();
    expect(requests.map((r) => r.path)).toEqual(["/api/library/1", "/api/library/2"]);
  });

  test("two adds for the same film run one after the other", async () => {
    const adds = createAddStore();
    const first = adds.add(film(1), watchlist);
    const second = adds.add(film(1), loved);
    await flush();
    expect(requests).toHaveLength(1);
    requests[0].ok({ result: "added" });
    await first;
    await flush();
    expect(requests).toHaveLength(2);
    expect(requests[1].body).toEqual(loved);
    requests[1].ok({ result: "added" });
    await expect(second).resolves.toBe("added");
  });

  test("a slow add does not hold up the next film", async () => {
    const adds = createAddStore();
    void adds.add(film(1), watchlist);
    const second = adds.add(film(2), watchlist);
    await flush();
    requests[1].ok({ result: "added" });
    await expect(second).resolves.toBe("added");
    expect(requests[0].done).toBe(false);
  });
});

describe("the rows on the watchlist", () => {
  test("an add to the watchlist has an 'adding' row until it is done", async () => {
    const adds = createAddStore();
    const result = adds.add(film(1), watchlist);
    expect(adds.getView().rows).toEqual([{ id: 1, title: "Film 1", place: watchlist, status: "adding" }]);
    await flush();
    requests[0].ok({ result: "added" });
    await result;
    expect(adds.getView().rows).toEqual([]);
  });

  test("an add as seen has no row while it runs", async () => {
    const adds = createAddStore();
    const result = adds.add(film(1), loved);
    expect(adds.getView().rows).toEqual([]);
    await flush();
    requests[0].ok({ result: "added" });
    await result;
  });

  test("a failed add leaves a failed row, for a watchlist add and for an add as seen", async () => {
    const adds = createAddStore();
    const one = adds.add(film(1), watchlist);
    const two = adds.add(film(2), loved);
    await flush();
    requests[0].fail();
    requests[1].status(500);
    await expect(one).resolves.toBe("failed");
    await expect(two).resolves.toBe("failed");
    expect(adds.getView().rows).toEqual([
      { id: 1, title: "Film 1", place: watchlist, status: "failed" },
      { id: 2, title: "Film 2", place: loved, status: "failed" },
    ]);
  });

  test("Try again on a failed row adds again, and a success removes the row", async () => {
    const adds = createAddStore();
    const first = adds.add(film(2), loved);
    await flush();
    requests[0].fail();
    await first;
    adds.retry(2);
    expect(adds.getView().rows[0].status).toBe("adding");
    await flush();
    expect(requests[1]).toMatchObject({ method: "POST", path: "/api/library/2", body: loved });
    requests[1].ok({ result: "added" });
    await vi.waitFor(() => expect(adds.getView().rows).toEqual([]));
  });

  test("a new try from the search that succeeds removes the failed row too", async () => {
    const adds = createAddStore();
    const first = adds.add(film(2), watchlist);
    await flush();
    requests[0].status(503);
    await first;
    const again = adds.add(film(2), loved);
    await flush();
    // The row follows the new try until it is done.
    expect(adds.getView().rows[0].status).toBe("adding");
    requests[1].ok({ result: "added" });
    await again;
    expect(adds.getView().rows).toEqual([]);
  });
});

describe("telling the watchlist", () => {
  test("every film that was added is announced with its place, 'already' and a failure are not", async () => {
    const adds = createAddStore();
    const told: [number, string][] = [];
    adds.onAdded((id, place) => told.push([id, place.state]));
    const a = adds.add(film(1), watchlist);
    const b = adds.add(film(2), loved);
    const c = adds.add(film(3), watchlist);
    const d = adds.add(film(4), watchlist);
    await flush();
    requests[0].ok({ result: "added" });
    requests[1].ok({ result: "added" });
    requests[2].fail();
    requests[3].ok({ result: "already" });
    await Promise.all([a, b, c, d]);
    expect(told).toEqual([[1, "watchlist"], [2, "sorted"]]);
  });
});
