"use client";

import { useEffect, useRef } from "react";
import type { Choice, Sort } from "@/client/sort-state";
import { Poster, posterUrl } from "./Poster";
import { useKeys } from "./use-keys";

/** The buttons ignore taps this long after a new film appears, so a double tap can't sort the next film by accident. */
const QUIET_MS = 250;
/** How many posters after the one on screen are loaded ahead. */
const AHEAD = 4;

type Props = {
  sort: Sort;
  notSaved: boolean;
  starting: boolean;
  onChoose(choice: Choice): void;
  onUndo(): void;
  onStartDueling(): void;
};

export function QuickSort({ sort, notSaved, starting, onChoose, onUndo, onStartDueling }: Props) {
  const film = sort.queue[0];
  const quietUntil = useRef(0);
  const lastId = useRef<number | null>(null);
  const loading = useRef<HTMLImageElement[]>([]);

  const id = film?.id ?? 0;
  useEffect(() => {
    // Only a film that replaces another one is a reaction to a tap. The first one, and the same one shown again, can be answered at once.
    if (lastId.current !== null && lastId.current !== id) quietUntil.current = performance.now() + QUIET_MS;
    lastId.current = id;
  }, [id]);

  const ahead = sort.queue.slice(1, 1 + AHEAD).map((f) => f.posterPath).filter((p) => p !== null).join(",");
  useEffect(() => {
    // Kept in a ref so the browser doesn't drop the downloads.
    loading.current = ahead.split(",").filter(Boolean).map((path) => Object.assign(new Image(), { src: posterUrl(path) }));
  }, [ahead]);

  const tap = (action: () => void) => () => {
    if (performance.now() >= quietUntil.current) action();
  };
  const answer = (choice: Choice) => tap(() => film && onChoose(choice));
  useKeys({ "1": answer("meh"), "2": answer("liked"), "3": answer("loved"), s: answer("skip"), z: tap(() => sort.history.length > 0 && onUndo()) });
  const answerButton = (choice: Choice, name: string, className: string) => (
    <button className={className} disabled={!film} onClick={answer(choice)}>
      {name}
    </button>
  );

  return (
    <div className="sort">
      {film?.posterPath && (
        // The same address as the poster, so the glow costs no download. It is drawn small and scaled up, which is cheap to blur.
        // eslint-disable-next-line @next/next/no-img-element
        <img key={film.id} className="glow" src={posterUrl(film.posterPath)} alt="" aria-hidden="true" />
      )}
      <div className="stage">
        {notSaved && <p className="toast" role="alert">Not saved. Try again</p>}
        {film ? (
          <Poster key={film.id} film={film} />
        ) : (
          <p className="empty">No films left to sort. Dueling starts at 10 sorted films.</p>
        )}
      </div>
      <div className="caption">
        {film && (
          <>
            <h1>{film.title}</h1>
            {film.year && <p>{film.year}</p>}
          </>
        )}
      </div>
      <div className="answers">
        {answerButton("meh", "Meh", "answer meh")}
        {answerButton("liked", "Liked", "answer liked")}
        {answerButton("loved", "Loved", "answer loved")}
      </div>
      <div className="more">
        <button className="quiet" disabled={sort.history.length === 0} onClick={tap(onUndo)}>
          Undo
        </button>
        <button className="quiet" disabled={!film} onClick={answer("skip")}>
          Skip
        </button>
        {sort.sorted >= 10 && (
          <button className="quiet start" disabled={starting} onClick={onStartDueling}>
            Start dueling
          </button>
        )}
      </div>
      <p className="keys" aria-hidden="true">
        <kbd>1</kbd>meh<kbd>2</kbd>liked<kbd>3</kbd>loved<kbd>S</kbd>skip<kbd>Z</kbd>undo
      </p>
    </div>
  );
}
