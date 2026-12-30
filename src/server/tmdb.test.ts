import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fake } from "../../scripts/fake-services";
import { directedBy, filmDetails, findByImdbId, inBatches, recommendations, searchFilms, TmdbDown, TmdbNotFound } from "./tmdb";

beforeEach(() => fake({}));

test("details include the IMDb ID, length and directors only", async () => {
  const film = await filmDetails(1);
  expect(film).toMatchObject({ id: 1, title: "Film 1", imdbId: "tt0000001", runtime: 101, directors: [{ id: 501, name: "Director 1" }] });
});

test("TMDB's own rating and votes come with every film", async () => {
  expect(await filmDetails(1)).toMatchObject({ tmdbRating: 7.1, tmdbVotes: 1001 });
  expect((await recommendations(1))[0]).toMatchObject({ tmdbRating: expect.any(Number), tmdbVotes: expect.any(Number) });
  expect(await filmDetails(9001)).toMatchObject({ tmdbRating: null, tmdbVotes: 0 });
});

test("a director's films are the Director credits only, without repeats", async () => {
  const ids = (await directedBy(501)).map((f) => f.id);
  const expected = Array.from({ length: 200 }, (_, i) => i + 1).filter((n) => n % 9 === 1);
  expect(ids).toEqual(expected);
  expect(ids).not.toContain(8888);
  expect((await directedBy(501))[0]).toMatchObject({ id: 1, title: "Film 1", tmdbVotes: 1001 });
});

test("a film with almost no data still loads", async () => {
  expect(await filmDetails(9001)).toMatchObject({ posterPath: null, runtime: null, overview: "", imdbId: null });
  expect(await recommendations(9001)).toEqual([]);
});

test("recommendations join two pages without repeats", async () => {
  const ids = (await recommendations(1)).map((f) => f.id);
  expect(ids.length).toBeGreaterThan(20);
  expect(new Set(ids).size).toBe(ids.length);
});

test("an unknown IMDb ID gives null", async () => expect(await findByImdbId("tt9999999")).toBeNull());

test("a known IMDb ID gives the TMDB ID", async () => expect(await findByImdbId("tt0000007")).toBe(7));

test("search sends the first page of results", async () => {
  expect((await searchFilms("Film 3")).map((f) => f.id)).toEqual([3]);
});

test("TMDB being down gives TmdbDown", async () => {
  await fake({ down: true });
  await expect(searchFilms("x")).rejects.toThrow(TmdbDown);
});

test("a film or person TMDB does not know gives TmdbNotFound, any other refusal a plain error", async () => {
  await fake({ missing: ["5"] });
  await expect(filmDetails(5)).rejects.toThrow(TmdbNotFound);
  await expect(recommendations(5)).rejects.toThrow(TmdbNotFound);
  await withTmdb((_req, res) => res.writeHead(401, { "content-type": "application/json" }).end("{}"), async () => {
    const error = await filmDetails(5).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(TmdbNotFound);
    expect(error).not.toBeInstanceOf(TmdbDown);
  });
});

test("work in batches keeps the order and the limit", async () => {
  let running = 0;
  let most = 0;
  const out = await inBatches([1, 2, 3, 4, 5], async (n) => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 5));
    running--;
    return n * 2;
  }, 2);
  expect(out).toEqual([2, 4, 6, 8, 10]);
  expect(most).toBe(2);
});

// A throwaway server standing in for TMDB, so the test decides how it answers. Returns how many requests it saw.
async function withTmdb(handler: (req: IncomingMessage, res: ServerResponse, count: number) => void, run: () => Promise<void>) {
  let count = 0;
  const server = createServer((req, res) => handler(req, res, ++count));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const before = process.env.TMDB_URL;
  process.env.TMDB_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/3`;
  try {
    await run();
  } finally {
    process.env.TMDB_URL = before;
    await new Promise((resolve) => server.close(resolve));
  }
  return count;
}

const limited = (res: ServerResponse) => res.writeHead(429, { "retry-after": "0" }).end("{}");

test("a rate limit is waited out and the request retried", async () => {
  const count = await withTmdb((_req, res, n) => {
    if (n < 3) return limited(res);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ results: [] }));
  }, async () => {
    expect(await searchFilms("x")).toEqual([]);
  });
  expect(count).toBe(3);
});

test("a rate limit that never lifts gives TmdbDown after 4 requests", async () => {
  const count = await withTmdb((_req, res) => limited(res), async () => {
    await expect(searchFilms("x")).rejects.toThrow(TmdbDown);
  });
  expect(count).toBe(4);
});

test("a refused connection gives TmdbDown", async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  await new Promise((resolve) => server.close(resolve));
  const before = process.env.TMDB_URL;
  process.env.TMDB_URL = `http://127.0.0.1:${port}/3`;
  try {
    await expect(searchFilms("x")).rejects.toThrow(TmdbDown);
  } finally {
    process.env.TMDB_URL = before;
  }
});

// These tests replace fetch, so they never reach the real service.
const savedUrl = process.env.TMDB_URL;
afterEach(() => {
  vi.restoreAllMocks();
  if (savedUrl === undefined) delete process.env.TMDB_URL;
  else process.env.TMDB_URL = savedUrl;
});

test.each([["unset", undefined], ["empty", ""]])("with the TMDB address %s, the real TMDB address is used", async (_name, value) => {
  if (value === undefined) delete process.env.TMDB_URL;
  else process.env.TMDB_URL = value;
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ movie_results: [] })));
  await findByImdbId("tt0000001");
  const asked = new URL(String(spy.mock.calls[0][0]));
  expect(asked.origin + asked.pathname).toBe("https://api.themoviedb.org/3/find/tt0000001");
});
