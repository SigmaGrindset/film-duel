export type Tap = "meh" | "liked" | "loved";
export type Sorted = { id: number; tap: Tap }; // id is always the TMDB id
export type Duel = { a: number; b: number; winner: "a" | "b" | "draw" };
export type Ranked = Sorted & { score: number; duels: number; favourite: boolean };

/** What the quick sort needs to show a film. No overview and no IMDb rating, so nothing gives the story away. */
export type FilmTile = { id: number; title: string; year: number | null; posterPath: string | null };
/** `queue` is every unsorted, unskipped film, best known first. `total` is `sorted` plus every unsorted film. */
export type SortState = { queue: FilmTile[]; sorted: number; loved: number; total: number; dueling: boolean };

/** A suggestion. `premise` is TMDB's description without any hint, or null. `matches` are the titles of the favourites it follows, best-ranked first. `imdbId` is for the link to the film's IMDb page. */
export type Card = FilmTile & { runtime: number | null; genres: string[]; imdbId: string | null; imdbRating: number | null; premise: string | null; matches: string[] };
