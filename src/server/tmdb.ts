export type FilmBrief = {
  id: number;
  title: string;
  releaseDate: string | null;
  originalLanguage: string;
  adult: boolean;
  overview: string;
  posterPath: string | null;
  tmdbRating: number | null; // TMDB's own average, null when nobody has voted
  tmdbVotes: number;
};
export type Director = { id: number; name: string };
export type FilmDetails = FilmBrief & { imdbId: string | null; runtime: number | null; genres: string[]; directors: Director[] };

/** TMDB could not be reached or kept failing. Callers show "try again later" and keep what they have. */
export class TmdbDown extends Error {}

/** TMDB does not know this film or person (404). Callers treat it as looked up, with nothing found. */
export class TmdbNotFound extends Error {}

type RawFilm = {
  id: number;
  title: string;
  release_date?: string | null;
  original_language?: string;
  adult?: boolean;
  overview?: string | null;
  poster_path?: string | null;
  vote_average?: number | null;
  vote_count?: number | null;
};

const TIMEOUT_MS = 10_000;
const RETRIES_ON_LIMIT = 3;

async function get(path: string, params: Record<string, string> = {}): Promise<Response> {
  const url = new URL((process.env.TMDB_URL || "https://api.themoviedb.org/3") + path);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { Authorization: `Bearer ${process.env.TMDB_TOKEN}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new TmdbDown("TMDB could not be reached", { cause: error });
    }
    if (res.status === 429 && attempt < RETRIES_ON_LIMIT) {
      const seconds = Number(res.headers.get("retry-after") ?? "x");
      await new Promise((r) => setTimeout(r, (Number.isFinite(seconds) && seconds >= 0 ? seconds : 1) * 1000));
      continue;
    }
    if (res.status === 429 || res.status >= 500) throw new TmdbDown(`TMDB answered ${res.status}`);
    return res;
  }
}

async function getJson<T>(path: string, params?: Record<string, string>): Promise<T> {
  const res = await get(path, params);
  if (res.status === 404) throw new TmdbNotFound(`TMDB does not know ${path}`);
  if (!res.ok) throw new Error(`TMDB answered ${res.status} for ${path}`);
  try {
    return (await res.json()) as T;
  } catch (error) {
    throw new TmdbDown("TMDB sent something unreadable", { cause: error });
  }
}

function toBrief(raw: RawFilm): FilmBrief {
  return {
    id: raw.id,
    title: raw.title,
    releaseDate: raw.release_date || null,
    originalLanguage: raw.original_language ?? "",
    adult: raw.adult ?? false,
    overview: raw.overview ?? "",
    posterPath: raw.poster_path || null,
    tmdbRating: raw.vote_count ? (raw.vote_average ?? null) : null,
    tmdbVotes: raw.vote_count ?? 0,
  };
}

export async function findByImdbId(imdbId: string): Promise<number | null> {
  const found = await getJson<{ movie_results: { id: number }[] }>(`/find/${imdbId}`, { external_source: "imdb_id" });
  return found.movie_results[0]?.id ?? null;
}

export async function filmDetails(id: number): Promise<FilmDetails> {
  const raw = await getJson<RawFilm & {
    imdb_id?: string | null;
    runtime?: number | null;
    genres?: { name: string }[];
    credits?: { crew?: { id: number; job: string; name: string }[] };
  }>(`/movie/${id}`, { append_to_response: "credits" });
  return {
    ...toBrief(raw),
    imdbId: raw.imdb_id || null,
    runtime: raw.runtime || null,
    genres: (raw.genres ?? []).map((g) => g.name),
    directors: (raw.credits?.crew ?? []).filter((c) => c.job === "Director").map((c) => ({ id: c.id, name: c.name })),
  };
}

/** Pages 1 and 2, in order. TMDB sometimes repeats a film across pages, so repeats are dropped. */
export async function recommendations(id: number): Promise<FilmBrief[]> {
  const seen = new Set<number>();
  const films: FilmBrief[] = [];
  for (const page of ["1", "2"]) {
    const { results } = await getJson<{ results: RawFilm[] }>(`/movie/${id}/recommendations`, { page });
    for (const raw of results) {
      if (seen.has(raw.id)) continue;
      seen.add(raw.id);
      films.push(toBrief(raw));
    }
  }
  return films;
}

/** Every film the person directed. TMDB lists a film once per credit, so repeats are dropped. */
export async function directedBy(directorId: number): Promise<FilmBrief[]> {
  const { crew } = await getJson<{ crew: (RawFilm & { job: string })[] }>(`/person/${directorId}/movie_credits`);
  const seen = new Set<number>();
  const films: FilmBrief[] = [];
  for (const raw of crew) {
    if (raw.job !== "Director" || seen.has(raw.id)) continue;
    seen.add(raw.id);
    films.push(toBrief(raw));
  }
  return films;
}

export async function searchFilms(title: string): Promise<FilmBrief[]> {
  const { results } = await getJson<{ results: RawFilm[] }>("/search/movie", { query: title, include_adult: "false", page: "1" });
  return results.map(toBrief);
}

/** Runs the work a few items at a time so TMDB is not hit with hundreds of requests at once. Results keep their order. */
export async function inBatches<T, R>(items: T[], work: (item: T) => Promise<R>, atOnce = 8): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += atOnce) {
    results.push(...(await Promise.all(items.slice(i, i + atOnce).map(work))));
  }
  return results;
}
