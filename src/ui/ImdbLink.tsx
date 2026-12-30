/** The film's IMDb rating, and a tap on it opens the film's page on IMDb. A film IMDb doesn't know shows only the words. */
export function ImdbLink({ film }: { film: { title: string; imdbId: string | null; imdbRating?: number | null } }) {
  const { title, imdbId, imdbRating } = film;
  // Left out (not null): this screen doesn't show the rating.
  const words = imdbRating === undefined ? "IMDb" : imdbRating === null ? "No IMDb rating yet" : `${imdbRating.toFixed(1)} IMDb`;
  const inside = imdbRating ? (
    <>
      <span className="score">{imdbRating.toFixed(1)}</span> <span className="imdb-word">IMDb</span>
    </>
  ) : (
    words
  );
  if (!imdbId) return <span className="imdb">{inside}</span>;
  return (
    <a className="imdb" href={`https://www.imdb.com/title/${imdbId}/`} target="_blank" rel="noreferrer" aria-label={`${words}, ${title}`}>
      {inside}
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 5h11v11M19 5 6 18" />
      </svg>
    </a>
  );
}
