"use client";

import { useState, type ReactNode } from "react";
import type { Card } from "@/taste/types";
import { ImdbLink } from "./ImdbLink";
import { Poster } from "./Poster";

/** 169 is "2 h 49 min", 120 is "2 h", 45 is "45 min". */
export function length(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours > 0 && `${hours} h`, (rest > 0 || hours === 0) && `${rest} min`].filter(Boolean).join(" ");
}

const chevron = (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 9l6 6 6-6" />
  </svg>
);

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
 * favourites it matches (their names only after a tap, because a list of twist films is itself a hint). Every closed card
 * is equally tall, also when something is missing, so the buttons are always in the same place. "More" opens the whole
 * premise and the way to hide it.
 */
export function FilmCard({ card, premiseHidden, onHidePremise, onShowPremise, notSaved, children }: Props) {
  const [namesShown, setNamesShown] = useState(false);
  const [more, setMore] = useState(false);
  const facts = [card.year, card.runtime ? length(card.runtime) : null].filter(Boolean).join(", ");
  const count = card.matches.length;
  const matchLine = `Matches ${count} ${count === 1 ? "favourite" : "favourites"}`;
  const premiseShown = card.premise !== null && !premiseHidden;
  return (
    <li className="film" data-film={card.id}>
      <article aria-labelledby={`film-${card.id}`}>
        <Poster film={card} lazy />
        <div className="film-info">
          <h2 id={`film-${card.id}`}>{card.title}</h2>
          <div className="film-facts">
            {facts && <p className="facts">{facts}</p>}
            {card.genres.length > 0 && <p className="genres">{card.genres.join(", ")}</p>}
          </div>
          <ImdbLink film={card} />
        </div>
        <div className="film-about">
          {premiseShown ? (
            <p className={more ? "premise whole" : "premise"}>{card.premise}</p>
          ) : (
            <div className="premise none">
              {card.premise === null ? (
                "No description"
              ) : (
                <>
                  Description hidden
                  <button className="text" aria-label={`Undo, ${card.title}`} onClick={onShowPremise}>
                    Undo
                  </button>
                </>
              )}
            </div>
          )}
          <div className="film-links">
            {count > 0 && (
              <button className="text" aria-expanded={namesShown} aria-label={`${matchLine}, ${card.title}`} onClick={() => setNamesShown(!namesShown)}>
                {matchLine}
                {chevron}
              </button>
            )}
            {premiseShown && (
              <button className="text more-link" aria-expanded={more} aria-label={`${more ? "Less" : "More"}, ${card.title}`} onClick={() => setMore(!more)}>
                {more ? "Less" : "More"}
                {chevron}
              </button>
            )}
          </div>
          {namesShown && count > 0 && (
            <ul className="matches">
              {card.matches.map((name, at) => (
                <li key={at}>{name}</li>
              ))}
            </ul>
          )}
          {more && premiseShown && (
            <button className="text" aria-label={`Hide this description, ${card.title}`} onClick={() => {
                setMore(false);
                onHidePremise();
              }}>
              Hide this description
            </button>
          )}
          {notSaved && <p className="unsaved" role="alert">Not saved. Try again</p>}
        </div>
        {children}
      </article>
    </li>
  );
}
