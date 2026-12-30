"use client";

import { useState, type ReactNode } from "react";
import type { Card } from "@/taste/types";
import { Poster } from "./Poster";

/** 169 is "2 h 49 min", 120 is "2 h", 45 is "45 min". */
export function length(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours > 0 && `${hours} h`, (rest > 0 || hours === 0) && `${rest} min`].filter(Boolean).join(" ");
}

type Props = {
  card: Card;
  /** The premise is hidden, and "Description hidden" with Undo stands in its place. */
  premiseHidden: boolean;
  onHidePremise(): void;
  onShowPremise(): void;
  /** The last save for this film failed. */
  notSaved?: boolean;
  /** The buttons, which are different on each screen. */
  children?: ReactNode;
};

/**
 * One film with what the owner needs to choose it: poster, title, year and length, genres, IMDb rating, premise and the
 * favourites it matches (their names only after a tap, because a list of twist films is itself a hint). Whatever is
 * missing leaves no gap. The buttons come from the screen.
 */
export function FilmCard({ card, premiseHidden, onHidePremise, onShowPremise, notSaved, children }: Props) {
  const [namesShown, setNamesShown] = useState(false);
  const facts = [card.year, card.runtime ? length(card.runtime) : null].filter(Boolean).join(", ");
  const count = card.matches.length;
  const matchLine = `Matches ${count} ${count === 1 ? "favourite" : "favourites"}`;
  return (
    <li className="film">
      <article aria-labelledby={`film-${card.id}`}>
        <div className={card.posterPath ? "film-head" : "film-head bare"}>
          {card.posterPath && <Poster film={card} lazy />}
          <div className="film-info">
            <h2 id={`film-${card.id}`}>{card.title}</h2>
            {facts && <p className="facts">{facts}</p>}
            {card.genres.length > 0 && <p className="genres">{card.genres.join(", ")}</p>}
            {card.imdbRating === null ? (
              <p className="rating none">No IMDb rating yet</p>
            ) : (
              <p className="rating">
                <span className="score">{card.imdbRating.toFixed(1)}</span> <span className="source">IMDb</span>
              </p>
            )}
          </div>
        </div>
        {card.premise !== null &&
          (premiseHidden ? (
            <p className="premise-hidden">
              <span>Description hidden</span>
              <button className="text" aria-label={`Undo, ${card.title}`} onClick={onShowPremise}>
                Undo
              </button>
            </p>
          ) : (
            <p className="premise">{card.premise}</p>
          ))}
        {((card.premise !== null && !premiseHidden) || count > 0) && (
          <div className="film-links">
            {card.premise !== null && !premiseHidden && (
              <button className="text" aria-label={`Hide this description, ${card.title}`} onClick={onHidePremise}>
                Hide this description
              </button>
            )}
            {count > 0 && (
              <button className="text" aria-expanded={namesShown} aria-label={`${matchLine}, ${card.title}`} onClick={() => setNamesShown(!namesShown)}>
                {matchLine}
              </button>
            )}
          </div>
        )}
        {namesShown && count > 0 && (
          <ul className="matches">
            {card.matches.map((name, at) => (
              <li key={at}>{name}</li>
            ))}
          </ul>
        )}
        {notSaved && <p className="unsaved" role="alert">Not saved. Try again</p>}
        {children}
      </article>
    </li>
  );
}
