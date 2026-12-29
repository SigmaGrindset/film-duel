// Prints the top 50 suggestions for a few named favourites, to judge the scoring by eye.
// Run: npx tsx --env-file=.env.local scripts/check-suggestions.ts "Prisoners" "Se7en"
// With no titles, every film in the watched list rated 8.0 or higher on IMDb is used.
import { readFileSync } from "node:fs";
import { readRatings } from "../src/server/imdb";
import { filmDetails, findByImdbId, inBatches, recommendations, TmdbDown } from "../src/server/tmdb";
import { rank } from "../src/taste/ranking";
import { suggest, type Candidate } from "../src/taste/suggest";

type Watched = { title: string; year: string; imdbId: string };

const SHORTLIST = 150;
const SHOWN = 50;
const dash = (value: unknown) => (value === null || value === undefined ? "-" : String(value));

function readWatched(): Watched[] {
  const lines = readFileSync(new URL("../data/watched-films.csv", import.meta.url), "utf8").split(/\r?\n/).filter(Boolean);
  return lines.slice(1).map((line) => {
    const [, quoted, plain, year, imdbId] = line.match(/^(?:"([^"]*)"|([^,]*)),([^,]*),([^,]*)$/)!;
    return { title: quoted ?? plain, year, imdbId };
  });
}

function pickFavourites(watched: Watched[], titles: string[]): Watched[] {
  return titles.map((title) => {
    const found = watched.filter((w) => w.title.toLowerCase() === title.toLowerCase());
    if (found.length === 0) throw new Error(`"${title}" is not in data/watched-films.csv`);
    if (found.length > 1) throw new Error(`"${title}" is in data/watched-films.csv ${found.length} times: ${found.map((f) => f.year).join(", ")}`);
    return found[0];
  });
}

async function main() {
  const watched = readWatched();
  const titles = process.argv.slice(2);
  let favourites: Watched[];
  if (titles.length > 0) {
    favourites = pickFavourites(watched, titles);
  } else {
    const ratings = await readRatings(new Set(watched.map((w) => w.imdbId)));
    favourites = watched.filter((w) => (ratings.get(w.imdbId)?.rating ?? 0) >= 8);
  }

  const tmdbIds = await inBatches(watched, (w) => findByImdbId(w.imdbId));
  const idOf = new Map(watched.map((w, i) => [w.imdbId, tmdbIds[i]]));
  const missing = watched.filter((w) => idOf.get(w.imdbId) === null);
  for (const w of missing) console.log(`TMDB cannot find: ${w.title} (${w.year}) ${w.imdbId}`);
  const used = favourites.filter((f) => idOf.get(f.imdbId) !== null);
  if (used.length === 0) throw new Error("None of the favourites could be found in TMDB");

  console.log(`Favourites used (${used.length}):`);
  for (const f of used) console.log(`  ${f.title} (${f.year})`);

  const loved = used.map((f) => ({ id: idOf.get(f.imdbId)!, tap: "loved" as const }));
  const ranked = rank(loved, []);
  const exclude = new Set(tmdbIds.filter((id): id is number => id !== null));

  const lists = await inBatches(loved, (f) => recommendations(f.id));
  const pointers = loved.flatMap((f, i) => lists[i].map((film) => ({ from: f.id, to: film.id })));
  const candidates = new Map<number, Candidate>();
  for (const film of lists.flat()) {
    candidates.set(film.id, {
      id: film.id,
      originalLanguage: film.originalLanguage,
      releaseDate: film.releaseDate,
      adult: film.adult,
      imdbRating: null,
      imdbVotes: null,
    });
  }
  const today = new Date().toISOString().slice(0, 10);
  const score = (all: Candidate[]) => suggest({ ranked, pointers, candidates: all, exclude, minRating: null, today });

  // Recommendation lists carry no IMDb ID, so score once without ratings and look up only the best 150.
  const shortlist = score([...candidates.values()]).slice(0, SHORTLIST);
  const details = await inBatches(shortlist, (s) => filmDetails(s.id));
  const ratings = await readRatings(new Set(details.flatMap((d) => (d.imdbId ? [d.imdbId] : []))));
  const rated = details.map((d): Candidate => {
    const imdb = d.imdbId ? ratings.get(d.imdbId) : undefined;
    return { ...candidates.get(d.id)!, imdbRating: imdb?.rating ?? null, imdbVotes: imdb?.votes ?? null };
  });
  const byId = new Map(details.map((d) => [d.id, d]));
  const top = score(rated).slice(0, SHOWN);

  console.log(`\nTop ${top.length} suggestions:`);
  top.forEach((s, i) => {
    const d = byId.get(s.id)!;
    const rating = rated.find((c) => c.id === s.id)!.imdbRating;
    console.log(`${String(i + 1).padStart(2)}. ${d.title} (${dash(d.releaseDate?.slice(0, 4))}) IMDb ${dash(rating?.toFixed(1))}, matches ${s.matches.length}`);
  });
}

main().catch((error) => {
  console.error(error instanceof TmdbDown ? `TMDB is not available: ${error.message}` : error instanceof Error ? error.message : error);
  process.exit(1);
});
