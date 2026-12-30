import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";

/** The ratings file could not be downloaded or read. Callers keep the old ratings and say IMDb is unavailable. */
export class ImdbDown extends Error {}

const HEADER = "tconst\taverageRating\tnumVotes";

/**
 * Reads IMDb's free ratings file as it arrives, keeping only the films asked for. The file is never held in memory whole.
 * Any failure (bad answer, dropped connection, cut-short or non-gzip file, no data for `idleMs`) rejects, so callers keep their old ratings.
 */
export async function readRatings(imdbIds: Set<string>, idleMs = 30_000): Promise<Map<string, { rating: number; votes: number }>> {
  const stop = new AbortController();
  let timer: NodeJS.Timeout;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stop.abort(new Error("The ratings download stalled")), idleMs);
  };
  alive();
  try {
    const res = await fetch(process.env.IMDB_RATINGS_URL || "https://datasets.imdbws.com/title.ratings.tsv.gz", { signal: stop.signal });
    if (!res.ok || !res.body) throw new Error(`IMDb ratings file answered ${res.status}`);
    const source = Readable.fromWeb(res.body as never);
    source.on("data", alive);
    const unzipped = createGunzip();
    // pipeline passes a source error on to the unzipper, which a plain pipe() does not.
    const done = pipeline(source, unzipped);
    const ratings = new Map<string, { rating: number; votes: number }>();
    const decoder = new TextDecoder();
    let rest = "";
    let first = true;
    const take = (line: string) => {
      if (first) {
        if (line !== HEADER) throw new Error("The ratings file does not look right: the first line is not the expected one");
        first = false;
        return;
      }
      const [id, rating, votes] = line.split("\t");
      if (imdbIds.has(id)) ratings.set(id, { rating: Number(rating), votes: Number(votes) });
    };
    try {
      for await (const chunk of unzipped) {
        const lines = (rest + decoder.decode(chunk, { stream: true })).split(/\r?\n/);
        rest = lines.pop()!;
        lines.forEach(take);
      }
      await done;
    } catch (error) {
      unzipped.destroy();
      await done.catch(() => {});
      throw error;
    }
    if (rest) take(rest + decoder.decode());
    if (first) throw new Error("The ratings file is empty");
    return ratings;
  } finally {
    clearTimeout(timer!);
  }
}
