import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Place } from "@/server/library";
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

describe("telling the screens", () => {
  test("each film is announced once its adds are done, with the last result and where the server then holds it", async () => {
    const adds = createAddStore();
    const told: [number, string, string | undefined][] = [];
    adds.onSettled(({ id, result, held }) => told.push([id, result, held?.state]));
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
    expect(told.sort((a, b) => a[0] - b[0])).toEqual([[1, "added", "watchlist"], [2, "added", "sorted"], [3, "failed", undefined], [4, "already", undefined]]);
  });
});

describe("two adds for one film", () => {
  async function both(first: Place = watchlist, second: Place = loved) {
    const adds = createAddStore();
    const told: { id: number; result: string; held: Place | null }[] = [];
    adds.onSettled((s) => told.push(s));
    const one = adds.add(film(1), first);
    const two = adds.add(film(1), second);
    await flush();
    return { adds, told, one, two };
  }
  const adding = { id: 1, title: "Film 1", place: loved, status: "adding" };

  test("while the second waits, the end of the first changes nothing: the row stays, nothing is announced", async () => {
    const { adds, told, one, two } = await both();
    requests[0].ok({ result: "added" });
    await one;
    await flush();
    expect(adds.getView().rows).toEqual([adding]);
    expect(told).toEqual([]);
    requests[1].ok({ result: "added" });
    await two;
    expect(adds.getView().rows).toEqual([]);
    expect(told).toEqual([{ id: 1, result: "added", held: loved }]);
  });

  test("a first add that fails while the second waits does not turn the row into 'Couldn't add'", async () => {
    const { adds, told, one, two } = await both();
    requests[0].fail();
    await one;
    await flush();
    expect(adds.getView().rows).toEqual([adding]);
    expect(told).toEqual([]);
    requests[1].ok({ result: "added" });
    await two;
    expect(adds.getView().rows).toEqual([]);
    expect(told).toEqual([{ id: 1, result: "added", held: loved }]);
  });

  test("when the last one failed but an earlier one was added, the row fails and the film is where the earlier one put it", async () => {
    const { adds, told, one, two } = await both();
    requests[0].ok({ result: "added" });
    await one;
    await flush();
    requests[1].fail();
    await two;
    expect(adds.getView().rows).toEqual([{ ...adding, status: "failed" }]);
    expect(told).toEqual([{ id: 1, result: "failed", held: watchlist }]);
  });

  test("when every add failed, nothing is held", async () => {
    const { told, one, two } = await both();
    requests[0].fail();
    await one;
    await flush();
    requests[1].fail();
    await two;
    expect(told).toEqual([{ id: 1, result: "failed", held: null }]);
  });

  test("a new stretch of adds does not remember the last one", async () => {
    const adds = createAddStore();
    const told: { held: Place | null }[] = [];
    adds.onSettled((s) => told.push(s));
    const one = adds.add(film(1), watchlist);
    await flush();
    requests[0].ok({ result: "added" });
    await one;
    const two = adds.add(film(1), loved);
    await flush();
    requests[1].fail();
    await two;
    expect(told.map((t) => t.held)).toEqual([watchlist, null]);
  });
});
