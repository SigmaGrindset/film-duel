"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useSettings, logOutAndLeave } from "@/client/use-settings";
import type { List } from "@/client/settings-store";
import { MIN_RATING_CHOICES } from "@/taste/suggest";
import { Frame } from "./Frame";
import { bringBack } from "./in-place";
import { NoteBar, useNotes } from "./NoteBar";
import { createQuiet } from "./quiet";
import { RestoreRow } from "./RestoreRow";
import { ThemeChoice } from "./Theme";
import { useLeaving } from "./use-leaving";

const choiceName = (rating: number | null) => (rating === null ? "Off" : rating.toFixed(1));

/** The settings, in one scrolling page. Logging out and the credits are there whatever state the settings are in. */
export function Settings() {
  const view = useSettings();
  const { start: logOut, busy: loggingOut, failed: logOutFailed } = useLeaving(logOutAndLeave);
  const [page, setPage] = useState<HTMLElement | null>(null);
  const { loading, loaded, minRating } = view;
  const hidden = view.hidden.filter((i) => !i.gone);
  const unranked = view.unranked.filter((i) => !i.gone);
  const watch = (list: List) =>
    view[list].map((i) => ({ key: `${list} ${i.card.id}`, title: i.card.title, gone: i.gone, notSaved: i.notSaved, canUndo: true }));
  const note = useNotes([...watch("hidden"), ...watch("unranked")], view.generation);
  const [quiet] = useState(createQuiet);
  /** The next film's Restore is then under the finger. */
  const restore = (act: (id: number) => void, id: number) => {
    quiet.start();
    act(id);
  };
  const undo = (key: string) => {
    const [from, id] = key.split(" ");
    bringBack(page, Number(id), () => (from === "hidden" ? view.undoHidden : view.undoUnranked)(Number(id)));
  };

  // A new read starts at the top.
  useEffect(() => {
    page?.scrollTo(0, 0);
  }, [page, view.generation]);

  const part = (list: List, name: string, empty: string, rows: ReactNode[]) =>
    rows.length === 0 ? (
      <p className="fold-empty">{empty}</p>
    ) : (
      <>
        <button className="fold" aria-expanded={view.open[list]} onClick={() => view.toggle(list)}>
          <span>{name}</span>
          <span className="fold-count">{rows.length}</span>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        {view.open[list] && <ul className="films">{rows}</ul>}
      </>
    );

  let top;
  if (loading) {
    top = <p className="notice" role="status">Loading your settings</p>;
  } else if (!loaded) {
    top = (
      <div className="notice">
        <p role="alert">Couldn&apos;t load your settings. {view.loadFailed === "offline" ? "Check your connection." : "Something went wrong on our side."}</p>
        <button className="primary" onClick={view.retry}>
          Try again
        </button>
      </div>
    );
  } else {
    top = (
      <>
        <section className="part">
          <h2 className="small-head">Minimum IMDb rating</h2>
          <div className="switch choices" role="group" aria-label="Minimum IMDb rating">
            {MIN_RATING_CHOICES.map((choice) => (
              <button key={choice ?? "off"} aria-pressed={minRating === choice} onClick={() => view.choose(choice)}>
                {choiceName(choice)}
              </button>
            ))}
          </div>
          <p className="hint">
            {minRating === null
              ? "For you shows films with any rating."
              : `For you only shows films rated ${minRating.toFixed(1)} or higher. Films without a rating are hidden too.`}
          </p>
          {view.ratingNotSaved && <p className="unsaved" role="alert">Not saved. Try again</p>}
        </section>
        <section className="part">
          <h2 className="small-head">Films you took out</h2>
          {part(
            "hidden",
            "Hidden films",
            "No hidden films",
            hidden.map((i) => (
              <RestoreRow key={i.card.id} card={i.card} notSaved={i.notSaved} onRestore={() => restore(view.restoreHidden, i.card.id)} />
            )),
          )}
          {part(
            "unranked",
            "Films you don't rank",
            "You rank every film you've sorted",
            unranked.map((i) => (
              <RestoreRow key={i.card.id} card={i.card} notSaved={i.notSaved} onRestore={() => restore(view.restoreUnranked, i.card.id)} />
            )),
          )}
        </section>
      </>
    );
  }

  return (
    <Frame settings left={<h1>Settings</h1>} note={<NoteBar note={loading ? null : note} onUndo={undo} />} right={view.offline ? <span className="offline" role="status">Offline</span> : undefined}>
      <div ref={setPage} className="feed settings" onClickCapture={quiet.stop}>
        <ThemeChoice />
        {top}
        <section className="part">
          <button className="quiet wide" disabled={loggingOut} onClick={logOut}>
            {loggingOut ? "Logging out" : "Log out"}
          </button>
          {logOutFailed && <p className="unsaved" role="alert">Couldn&apos;t log out. Try again</p>}
        </section>
        <section className="part credits">
          <h2 className="small-head">Credits</h2>
          {/* A plain img: TMDB's own file, shown in its own colours and proportions. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/tmdb.svg" alt="TMDB" width={120} height={15.6} />
          <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
          <p>
            Information courtesy of IMDb (
            <a href="https://www.imdb.com" target="_blank" rel="noreferrer">
              https://www.imdb.com
            </a>
            ). Used with permission.
          </p>
        </section>
      </div>
    </Frame>
  );
}
