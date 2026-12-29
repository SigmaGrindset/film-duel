import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fake } from "../../scripts/fake-services";
import { readRatings } from "./imdb";

beforeEach(() => fake({}));

test("ratings are read for the wanted films only", async () => {
  expect(await readRatings(new Set(["tt0000001", "tt9999999"]))).toEqual(new Map([["tt0000001", { rating: 7.1, votes: 10001 }]]));
});

test("a ratings file with the wrong first line is refused", async () => {
  await fake({ badRatings: true });
  await expect(readRatings(new Set(["tt0000001"]))).rejects.toThrow("ratings file");
});

// A throwaway server that answers the ratings request with whatever the test hands it.
async function withServer(handler: (res: ServerResponse) => void, run: () => Promise<void>) {
  const server = createServer((_req, res) => handler(res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const before = process.env.IMDB_RATINGS_URL;
  process.env.IMDB_RATINGS_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ratings.gz`;
  try {
    await run();
  } finally {
    process.env.IMDB_RATINGS_URL = before;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

const goodFile = gzipSync("tconst\taverageRating\tnumVotes\n" + Array.from({ length: 20000 }, (_, i) => `tt${String(i + 1).padStart(7, "0")}\t7.1\t100`).join("\n") + "\n");

test("a body that is not gzip is refused", async () => {
  await withServer((res) => res.writeHead(200).end("<html>Service unavailable</html>"), async () => {
    await expect(readRatings(new Set(["tt0000001"]))).rejects.toThrow();
  });
});

test("a gzip file cut short is refused", async () => {
  await withServer((res) => res.writeHead(200).end(goodFile.subarray(0, goodFile.length - 40)), async () => {
    await expect(readRatings(new Set(["tt0000001"]))).rejects.toThrow();
  });
});

test("a connection dropped halfway is refused", async () => {
  await withServer((res) => {
    res.writeHead(200, { "content-length": goodFile.length });
    res.write(goodFile.subarray(0, 100), () => setTimeout(() => res.socket?.destroy(), 20));
  }, async () => {
    await expect(readRatings(new Set(["tt0000001"]))).rejects.toThrow();
  });
});

test("a connection that stalls is given up on", async () => {
  await withServer((res) => {
    res.writeHead(200);
    res.write(goodFile.subarray(0, 100));
  }, async () => {
    await expect(readRatings(new Set(["tt0000001"]), 200)).rejects.toThrow();
  });
});

// These tests replace fetch, so they never reach the real service.
const savedUrl = process.env.IMDB_RATINGS_URL;
afterEach(() => {
  vi.restoreAllMocks();
  if (savedUrl === undefined) delete process.env.IMDB_RATINGS_URL;
  else process.env.IMDB_RATINGS_URL = savedUrl;
});

test.each([["unset", undefined], ["empty", ""]])("with the ratings address %s, the real IMDb address is used", async (_name, value) => {
  if (value === undefined) delete process.env.IMDB_RATINGS_URL;
  else process.env.IMDB_RATINGS_URL = value;
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("nope", { status: 500 }));
  await expect(readRatings(new Set(["tt0000001"]))).rejects.toThrow();
  expect(String(spy.mock.calls[0][0])).toBe("https://datasets.imdbws.com/title.ratings.tsv.gz");
});
