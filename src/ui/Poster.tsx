import type { FilmTile } from "@/taste/types";

export const posterUrl = (posterPath: string) => `https://image.tmdb.org/t/p/w342${posterPath}`;

/** The film's poster, or its title on a plain background when it has none. `lazy`: loaded only when it comes near the screen, for long lists. */
export function Poster({ film, lazy = false }: { film: FilmTile; lazy?: boolean }) {
  if (!film.posterPath) {
    return (
      <div className="poster blank" role="img" aria-label={film.title}>
        <span>{film.title}</span>
      </div>
    );
  }
  // A plain img: the posters come straight from TMDB's image server and need no processing.
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="poster" src={posterUrl(film.posterPath)} alt="" decoding="async" loading={lazy ? "lazy" : undefined} />;
}
