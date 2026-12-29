// Prints the top 50 suggestions for a few named favourites, to judge the scoring by eye.
// Run: npx tsx --env-file=.env.local scripts/check-suggestions.ts "Prisoners" "Se7en"
// With no titles, every film in the watched list rated 8.0 or higher on IMDb is used.
import { readFileSync } from "node:fs";
import { readRatings } from "../src/server/imdb";
import { directedBy, filmDetails, findByImdbId, inBatches, recommendations, TmdbDown, type FilmBrief } from "../src/server/tmdb";
import { rank } from "../src/taste/ranking";
import { DEFAULT_MIN_RATING, directorPointers, shortlist, suggest, type Candidate, type Pointer } from "../src/taste/suggest";

type Watched = { title: string; year: string; imdbId: string };

const SHORTLIST = 200;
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

  // The favourites' recommendations, and everything their directors made.
  const lists = await inBatches(loved, (f) => recommendations(f.id));
  const favouriteDetails = await inBatches(loved, (f) => filmDetails(f.id));
  const directorOf = new Map(favouriteDetails.flatMap((d) => d.directors.map((x) => [x.id, x.name] as const)));
  const directorFilms = await inBatches([...directorOf.keys()], (id) => directedBy(id));
  const filmsBy = new Map([...directorOf.keys()].map((id, i) => [id, directorFilms[i].map((film) => film.id)]));
  const directorsOf = new Map(favouriteDetails.map((d) => [d.id, d.directors.map((x) => x.id)]));

  const pointers: Pointer[] = [
    ...loved.flatMap((f, i) => lists[i].map((film) => ({ from: f.id, to: film.id, strength: 1 }))),
    ...directorPointers(directorsOf, filmsBy),
  ];
  const briefs = new Map<number, FilmBrief>();
  for (const film of [...lists.flat(), ...directorFilms.flat()]) briefs.set(film.id, film);
  const candidate = (b: FilmBrief): Candidate => ({
    id: b.id, originalLanguage: b.originalLanguage, releaseDate: b.releaseDate, adult: b.adult, runtime: null, directors: [],
    imdbRating: null, imdbVotes: null, tmdbRating: b.tmdbRating, tmdbVotes: b.tmdbVotes,
  });
  const today = new Date().toISOString().slice(0, 10);

  // Lists carry no length, director or IMDb ID, so look up only the best by TMDB's own numbers.
  const best = shortlist({ ranked, pointers, candidates: [...briefs.values()].map(candidate), exclude, today }, SHORTLIST);
  const details = await inBatches(best, (id) => filmDetails(id));
  const ratings = await readRatings(new Set(details.flatMap((d) => (d.imdbId ? [d.imdbId] : []))));
  const candidates = details.map((d): Candidate => {
    const imdb = d.imdbId ? ratings.get(d.imdbId) : undefined;
    return { ...candidate(briefs.get(d.id)!), runtime: d.runtime, directors: d.directors.map((x) => x.id), imdbRating: imdb?.rating ?? null, imdbVotes: imdb?.votes ?? null };
  });
  const byId = new Map(details.map((d) => [d.id, d]));
  const top = suggest({ ranked, pointers, candidates, exclude, minRating: DEFAULT_MIN_RATING, today }).slice(0, SHOWN);

  console.log(`\nTop ${top.length} suggestions:`);
  top.forEach((s, i) => {
    const d = byId.get(s.id)!;
    const c = candidates.find((x) => x.id === s.id)!;
    const by = d.directors.find((x) => directorOf.has(x.id));
    console.log(
      `${String(i + 1).padStart(2)}. ${d.title} (${dash(d.releaseDate?.slice(0, 4))}) IMDb ${dash(c.imdbRating?.toFixed(1))}, matches ${s.matches.length}${by ? `, by ${by.name}` : ""}`,
    );
  });
}

main().catch((error) => {
  console.error(error instanceof TmdbDown ? `TMDB is not available: ${error.message}` : error instanceof Error ? error.message : error);
  process.exit(1);
});
