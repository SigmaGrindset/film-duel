"use client";

import { useEffect, useState } from "react";
import { useForYou } from "@/client/use-for-you";
import { FilmCard } from "./FilmCard";
import { Frame } from "./Frame";
import { SlimRow } from "./SlimRow";
import { TapPicker } from "./TapPicker";
import { usePull } from "./use-pull";

/** The For you tab: films to watch next, built from all the favourites. */
export function ForYou() {
  const view = useForYou();
  const { more } = view;
  const { items, visible, loaded, loading, loved, finding, findFailed } = view;
  const [list, setList] = useState<HTMLElement | null>(null);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  /** The film whose "Seen it" is open. */
  const [picking, setPicking] = useState<number | null>(null);
  const ready = usePull(list, view.reload);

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
        <ul className="films">
          {items.slice(0, visible).map(({ card, gone, premiseHidden, notSaved }) =>
            gone ? (
              <SlimRow key={card.id} text={gone} title={card.title} notSaved={notSaved} onUndo={() => view.undo(card.id)} />
            ) : (
              <FilmCard
                key={card.id}
                card={card}
                premiseHidden={premiseHidden}
                notSaved={notSaved}
                onHidePremise={() => view.hidePremise(card.id)}
                onShowPremise={() => view.showPremise(card.id)}
              >
                <div className="film-buttons">
                  <button className="primary watch" aria-label={`+ Watchlist, ${card.title}`} onClick={() => {
                      setPicking(null);
                      view.watchlist(card.id);
                    }}>
                    + Watchlist
                  </button>
                  <button
                    className="quiet"
                    aria-expanded={picking === card.id}
                    aria-label={`Seen it, ${card.title}`}
                    onClick={() => setPicking(picking === card.id ? null : card.id)}
                  >
                    Seen it
                  </button>
                  <button className="quiet" aria-label={`Not interested, ${card.title}`} onClick={() => {
                      setPicking(null);
                      view.notInterested(card.id);
                    }}>
                    Not interested
                  </button>
                </div>
                {picking === card.id && (
                  <TapPicker
                    label={`How was ${card.title}?`}
                    onPick={(place) => {
                      setPicking(null);
                      view.seen(card.id, place);
                    }}
                  />
                )}
              </FilmCard>
            ),
          )}
        </ul>
        <div ref={setEnd} className="end">
          {visible >= items.length && "That's all for now"}
        </div>
      </>
    );
  }

  return (
    <Frame current="for-you" left={top}>
      {loading ? page : <div ref={setList} className="feed">{page}</div>}
    </Frame>
  );
}
