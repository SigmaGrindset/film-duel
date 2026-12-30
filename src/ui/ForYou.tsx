"use client";

import { useEffect, useState } from "react";
import { useForYou } from "@/client/use-for-you";
import { FilmCards } from "./FilmCards";
import { Frame } from "./Frame";
import { bringBack } from "./in-place";
import { NoteBar, useNotes } from "./NoteBar";
import { usePull } from "./use-pull";

/** The For you tab: films to watch next, built from all the favourites. */
export function ForYou() {
  const view = useForYou();
  const { more } = view;
  const { items, visible, loaded, loading, loved, finding, findFailed } = view;
  const [list, setList] = useState<HTMLElement | null>(null);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const ready = usePull(list, view.reload);
  const note = useNotes(
    items.map((i) => ({ key: String(i.card.id), title: i.card.title, gone: i.gone, notSaved: i.notSaved, canUndo: true })),
    view.generation,
  );

  // A new list starts at the top.
  useEffect(() => {
    list?.scrollTo(0, 0);
  }, [list, view.generation]);

  // Shows 20 more when the end of the list comes near. Made again after each time, so it fires again when the end is still near.
  useEffect(() => {
    if (!list || !end || visible >= items.length) return;
    const watch = new IntersectionObserver((seen) => seen.some((s) => s.isIntersecting) && more(), { root: list, rootMargin: "0px 0px 800px 0px" });
    watch.observe(end);
    return () => watch.disconnect();
  }, [list, end, visible, items.length, more]);

  const top = (
    <>
      <h1>For you</h1>
      {view.offline && <span className="offline" role="status">Offline</span>}
      {!view.offline && (view.reloading || ready) && <span className="pill" role="status">{view.reloading ? "Updating" : "Release to update"}</span>}
    </>
  );
  const say = (text: string, role?: "status" | "alert") => <p className="notice" role={role}>{text}</p>;
  const tryAgain = (text: string) => (
    <div className="notice">
      <p role="alert">{text}</p>
      <button className="primary" onClick={view.retry}>
        Try again
      </button>
    </div>
  );

  let page;
  if (loading) page = say("Loading films for you", "status");
  else if (!loaded) page = tryAgain(`Couldn't load your films. ${view.loadFailed === "offline" ? "Check your connection." : "Something went wrong on our side."}`);
  else if (loved < 5) {
    page = (
      <div className="notice">
        <p className="lead">Love 5 films to get suggestions</p>
        <p>You have {loved}</p>
      </div>
    );
  } else if (items.length === 0 && finding) page = say("Finding films for you", "status");
  else if (items.length === 0 && findFailed) page = tryAgain("Couldn't find films right now");
  else if (items.length === 0) {
    page = (
      <div className="notice">
        <p className="lead">No films to suggest right now</p>
        <p>Loving more films, or a lower minimum rating in Settings, gives more to choose from.</p>
      </div>
    );
  } else {
    page = (
      <>
        <FilmCards
          items={items.slice(0, visible)}
          list={list}
          actions={[
            { name: "+ Watchlist", primary: true, act: view.watchlist },
            { name: "Seen it" },
            { name: "Not interested", act: view.notInterested },
          ]}
          onSeen={view.seen}
          onHidePremise={view.hidePremise}
          onShowPremise={view.showPremise}
        />
        <div ref={setEnd} className="end">
          {visible >= items.length && "That's all for now"}
        </div>
      </>
    );
  }

  // A phone pulls the list down instead.
  const refresh = (
    <button className="tool refresh" aria-label="Update the list" title="Update the list" disabled={loading || view.reloading} onClick={view.reload}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 12a8 8 0 1 1-2.5-5.8M20 3.5v4.7h-4.7" />
      </svg>
    </button>
  );
  const undo = (key: string) => bringBack(list, Number(key), () => view.undo(Number(key)));

  return (
    <Frame current="for-you" left={top} note={<NoteBar note={loading ? null : note} onUndo={undo} />} right={refresh}>
      {loading ? page : <div ref={setList} className="feed">{page}</div>}
    </Frame>
  );
}
