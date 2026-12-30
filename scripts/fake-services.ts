import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { readWatched } from "./watched-films";

type Control = { down?: boolean; downAfter?: number; missing?: string[]; badRatings?: boolean }; // downAfter: TMDB fails after that many requests

/** The one title the fake search finds nothing for. */
export const NOTHING = "Zzyzx Nothing";

let control: Control = {};
let tmdbRequests = 0;

/** Tests in other processes change what the fake does, and `fake({})` puts it back. */
export async function fake(next: Control): Promise<void> {
  const origin = new URL(process.env.TMDB_URL!).origin;
  const res = await fetch(`${origin}/control`, { method: "PUT", body: JSON.stringify(next) });
  if (!res.ok) throw new Error(`The fake services refused the control change: ${res.status}`);
}

/** Stands in for TMDB and for IMDb's ratings file, so tests never reach the real ones. */
export async function startFakeServices(port: number): Promise<{ stop(): Promise<void> }> {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://fake");
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    if (url.pathname === "/control" && req.method === "PUT") {
      let text = "";
      for await (const chunk of req) text += chunk;
      control = JSON.parse(text || "{}");
      tmdbRequests = 0;
      return send(200, {});
    }
    if (url.pathname === "/count") return send(200, { count: tmdbRequests });
    if (url.pathname === "/ratings.gz") {
      res.writeHead(200).end(gzipSync(ratingsFile(control.badRatings)));
      return;
    }
    if (url.pathname.startsWith("/3/")) {
      tmdbRequests++;
      if (control.down || (control.downAfter !== undefined && tmdbRequests > control.downAfter)) return send(500, { status_message: "down" });
      return tmdb(url, send);
    }
    send(404, {});
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return { stop: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const imdbId = (n: number) => `tt${String(n).padStart(7, "0")}`;
const filmNumber = (id: string) => Number(id.slice(2));
const isMissing = (n: number) => imdbId(n) === "tt9999999" || !!control.missing?.some((m) => m === imdbId(n) || m === String(n));

function brief(n: number) {
  const special = { 9001: { poster_path: null, overview: "" }, 9002: { original_language: "hr" },
    9003: { release_date: "2099-01-01" }, 9004: { overview: "A quiet town hides a shocking twist. A man arrives." } }[n];
  return { id: n, title: `Film ${n}`, release_date: "2000-01-01", original_language: "en", adult: false,
    overview: `The story of film ${n}.`, poster_path: `/poster${n}.jpg`, ...tmdbVotes(n), ...special };
}

/** TMDB's own numbers: the same rating as IMDb's, 1000 + n votes. Film 9001 has no votes. */
const tmdbVotes = (n: number) => (n === 9001 ? { vote_average: 0, vote_count: 0 } : { vote_average: rating(n), vote_count: 1000 + n });
const rating = (n: number) => 5 + ((n * 21) % 50) / 10;

function recommended(n: number): number[] {
  if (n === 9001) return [];
  const ids: number[] = [];
  for (let i = (n % 50) + 1; i <= (n % 50) + 40; i++) if (i !== n) ids.push(i);
  return n === 2 ? [...ids, 9001, 9002, 9003, 9004] : ids;
}

function tmdb(url: URL, send: (status: number, body: unknown) => void) {
  const path = url.pathname.slice(2);
  const find = path.match(/^\/find\/(tt\d+)$/);
  if (find) {
    const n = filmNumber(find[1]);
    return send(200, { movie_results: isMissing(n) ? [] : [{ id: n }] });
  }
  if (path === "/search/movie") {
    const query = url.searchParams.get("query");
    const wanted = query?.match(/^Film (\d+)$/);
    // One title finds nothing, for the "No films found" screen.
    const ids = query === NOTHING ? [] : wanted ? [Number(wanted[1])] : [1, 2, 3, 4, 5];
    return send(200, { page: 1, results: ids.map(brief), total_pages: 1 });
  }
  const recs = path.match(/^\/movie\/(\d+)\/recommendations$/);
  if (recs) {
    const n = Number(recs[1]);
    if (isMissing(n)) return send(404, {});
    const ids = recommended(n);
    // The last film of page 1 shows up again at the start of page 2, as TMDB sometimes does.
    const page = Number(url.searchParams.get("page") ?? 1);
    const results = page === 1 ? ids.slice(0, 20) : page === 2 ? ids.slice(19) : [];
    return send(200, { page, results: results.map(brief), total_pages: ids.length ? 2 : 0 });
  }
  const details = path.match(/^\/movie\/(\d+)$/);
  if (details) {
    const n = Number(details[1]);
    if (isMissing(n)) return send(404, {});
    const bare = n === 9001;
    return send(200, { ...brief(n), imdb_id: bare ? null : imdbId(n), runtime: bare ? 0 : 100 + (n % 60),
      genres: [{ id: 18, name: "Drama" }],
      credits: { crew: [{ id: 1, job: "Writer", name: "Writer" }, { id: 500 + (n % 9), job: "Director", name: `Director ${n % 9}` }] } });
  }
  const credits = path.match(/^\/person\/(\d+)\/movie_credits$/);
  if (credits) {
    const p = Number(credits[1]);
    const films = Array.from({ length: 200 }, (_, i) => i + 1).filter((n) => 500 + (n % 9) === p);
    // A crew entry with another job and a repeated Director entry, so the filtering is really tested.
    const crew = [...films.map((n) => ({ ...brief(n), job: "Director" })), { ...brief(8888), job: "Producer" }];
    return send(200, { id: p, crew: films.length ? [...crew, { ...brief(films[0]), job: "Director" }] : [] });
  }
  send(404, {});
}

/** Films 1 to 200 and every film in the watched list. */
function ratingsFile(bad?: boolean): string {
  const numbers = new Set<number>(Array.from({ length: 200 }, (_, i) => i + 1));
  for (const w of readWatched()) numbers.add(filmNumber(w.imdbId));
  const lines = [bad ? "id\trating" : "tconst\taverageRating\tnumVotes"];
  for (const n of numbers) lines.push(`${imdbId(n)}\t${rating(n)}\t${10000 + n}`);
  return lines.join("\n") + "\n";
}
