"use client";

import { useEffect, useRef } from "react";
import { useDuel } from "@/client/use-duel";
import type { Pair } from "@/client/duel-store";
import type { FilmTile } from "@/taste/types";
import { Frame } from "./Frame";
import { Poster, posterUrl } from "./Poster";
import { useKeys } from "./use-keys";

/** How many pairs behind the one on screen have their posters loaded already. */
const PRELOAD = 5;

/** One film: the whole half is a button, named by title and year. */
function Half({ film, side, onChoose }: { film: FilmTile; side: "left" | "right"; onChoose(): void }) {
  return (
    <button className={`half ${side}`} aria-label={film.year ? `${film.title}, ${film.year}` : film.title} onClick={onChoose}>
      <Poster film={film} />
      <span className="label">
        <span className="name">{film.title}</span>
        <span className="year">{film.year}</span>
      </span>
    </button>
  );
}

/** The Duel tab once dueling has started: two posters, tap the better one. */
export function Duel() {
  const { pairs, status, failure, offline, canUndo, retry, choose, undo } = useDuel();
  const [left, right] = pairs[0] ?? [];
  const loading = useRef<HTMLImageElement[]>([]);

  const ahead = pairs
    .slice(1, 1 + PRELOAD)
    .flatMap((pair: Pair) => pair.map((f) => f.posterPath))
    .filter(Boolean)
    .join(",");
  useEffect(() => {
    // Kept in a ref so the browser doesn't drop the downloads.
    loading.current = ahead.split(",").filter(Boolean).map((path) => Object.assign(new Image(), { src: posterUrl(path) }));
  }, [ahead]);
  useKeys({ arrowleft: () => choose("a"), arrowright: () => choose("b"), arrowdown: () => choose("draw"), z: undo });

  const top = (
    <>
      <h1>Duel</h1>
      {offline && <span className="offline" role="status">Offline</span>}
    </>
  );
  const say = (text: string, role?: "status" | "alert") => <p className="notice" role={role}>{text}</p>;

  if (!left || !right) {
    return (
      <Frame current="duel" left={top}>
        {status === "failed" ? (
          <div className="notice">
            <p role="alert">Couldn&apos;t find films to duel. {failure === "offline" ? "Check your connection." : "Something went wrong on our side."}</p>
            <button className="primary" onClick={retry}>
              Try again
            </button>
          </div>
        ) : status === "stalled" ? (
          say(failure === "offline" ? "No more films to duel until you are back online." : "Couldn't find more films. Trying again.")
        ) : status === "few" ? (
          say("Sort at least 2 films to start dueling.")
        ) : (
          say("Finding films to duel", "status")
        )}
      </Frame>
    );
  }

  return (
    <Frame current="duel" left={top}>
      <div className="duel">
        <div className="arena">
          {/* Each half is lit by its own poster, the same address as the poster, so the glow costs no download. */}
          {left.posterPath && (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={`l${left.id}`} className="glow glow-left" src={posterUrl(left.posterPath)} alt="" aria-hidden="true" />
          )}
          {right.posterPath && (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={`r${right.id}`} className="glow glow-right" src={posterUrl(right.posterPath)} alt="" aria-hidden="true" />
          )}
          <div className="pair" key={`${left.id}-${right.id}`}>
            <Half film={left} side="left" onChoose={() => choose("a")} />
            <Half film={right} side="right" onChoose={() => choose("b")} />
          </div>
        </div>
        <div className="more duel-more">
          <button className="quiet decide" onClick={() => choose("draw")}>
            Can&apos;t decide
          </button>
          <button className="quiet" disabled={!canUndo} onClick={undo}>
            Undo
          </button>
        </div>
        <p className="keys" aria-hidden="true">
          <kbd>←</kbd>left film<kbd>→</kbd>right film<kbd>↓</kbd>can&apos;t decide<kbd>Z</kbd>undo
        </p>
      </div>
    </Frame>
  );
}
