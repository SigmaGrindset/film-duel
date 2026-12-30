"use client";

import { useState } from "react";
import { watchlistPlace } from "@/client/film-changes";
import type { Result } from "@/client/search-store";
import type { Place } from "@/server/library";
import { Poster } from "./Poster";
import { TapPicker } from "./TapPicker";

/** One film found: what it is, and by where it is for the owner, "Seen", "On your watchlist", or the buttons to add it. */
export function SearchResult({ result, onAdd }: { result: Result; onAdd(place: Place): void }) {
  const { film, place, notSaved } = result;
  const [picking, setPicking] = useState(false);
  const seen = place === "sorted" || place === "unranked" || place === "unsorted";
  return (
    <li className="result">
      <article aria-labelledby={`found-${film.id}`}>
        <div className="result-head">
          <Poster film={film} lazy />
          <div className="result-info">
            <h2 id={`found-${film.id}`}>{film.title}</h2>
            {film.year !== null && <p className="facts">{film.year}</p>}
            {seen && <p className="state">Seen</p>}
            {!seen && (
              // What it is and the buttons share a line, and wrap only when there is no room.
              <div className="result-line">
                {place === "watchlist" && <p className="state">On your watchlist</p>}
                <div className="result-buttons">
                  {place !== "watchlist" && (
                    <button className="primary" aria-label={`Watchlist, ${film.title}`} onClick={() => {
                        setPicking(false);
                        onAdd(watchlistPlace);
                      }}>
                      Watchlist
                    </button>
                  )}
                  <button className="quiet" aria-expanded={picking} aria-label={`Seen it, ${film.title}`} onClick={() => setPicking(!picking)}>
                    Seen it
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
        {picking && !seen && (
          <TapPicker
            label={`How was ${film.title}?`}
            onPick={(place) => {
              setPicking(false);
              onAdd(place);
            }}
          />
        )}
        {notSaved && <p className="unsaved" role="alert">Not saved. Try again</p>}
      </article>
    </li>
  );
}
