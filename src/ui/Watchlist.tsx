"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useWatchlist } from "@/client/use-watchlist";
import type { Order } from "@/client/watchlist-store";
import { AddingRow } from "./AddingRow";
import { FilmCard } from "./FilmCard";
import { Frame } from "./Frame";
import { SlimRow } from "./SlimRow";
import { TapPicker } from "./TapPicker";

const orders: { order: Order; name: string }[] = [
  { order: "newest", name: "Newest" },
  { order: "best", name: "Best match" },
];

/** The Watchlist tab: films to watch, newest first or best match first. */
export function Watchlist() {
  const view = useWatchlist();
  const { items, rows, loading, loaded } = view;
  const [list, setList] = useState<HTMLElement | null>(null);
  /** The film whose "Watched" is open. */
  const [picking, setPicking] = useState<number | null>(null);

  // A new list starts at the top.
  useEffect(() => {
    list?.scrollTo(0, 0);
  }, [list, view.generation]);

  const top = (
    <>
      <h1>Watchlist</h1>
      {view.offline && <span className="offline" role="status">Offline</span>}
    </>
  );
  const say = (text: string, role?: "status" | "alert") => <p className="notice" role={role}>{text}</p>;
  const adding = rows.map((row) => <AddingRow key={row.id} row={row} onRetry={() => view.retryAdd(row.id)} />);

  let page;
  if (loading) page = say("Loading your watchlist", "status");
  else if (!loaded) {
    page = (
      <div className="notice">
        <p role="alert">Couldn&apos;t load your watchlist. {view.loadFailed === "offline" ? "Check your connection." : "Something went wrong on our side."}</p>
        <button className="primary" onClick={view.retry}>
          Try again
        </button>
      </div>
    );
  } else if (items.length === 0 && rows.length === 0) {
    page = (
      <div className="notice">
        <p className="lead">Your watchlist is empty</p>
        <p>Add films from For you, or search for a film with Add a film.</p>
      </div>
    );
  } else {
    page = (
      <ul className="films">
        {adding}
        {items.map(({ card, gone, premiseHidden, notSaved }) =>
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
              <div className="film-buttons pair-buttons">
                <button
                  className="primary"
                  aria-expanded={picking === card.id}
                  aria-label={`Watched, ${card.title}`}
                  onClick={() => setPicking(picking === card.id ? null : card.id)}
                >
                  Watched
                </button>
                <button className="quiet" aria-label={`Remove, ${card.title}`} onClick={() => {
                    setPicking(null);
                    view.remove(card.id);
                  }}>
                  Remove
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
    );
  }

  return (
    <Frame current="watchlist" left={top}>
      <div className="bar">
        {view.canSort && !loading && (
          <div className="switch" role="group" aria-label="Order">
            {orders.map(({ order, name }) => (
              <button key={order} aria-pressed={view.order === order} onClick={() => view.setOrder(order)}>
                {name}
              </button>
            ))}
          </div>
        )}
        <Link className="quiet add-link" href="/watchlist/add">
          Add a film
        </Link>
      </div>
      {loading ? page : <div ref={setList} className="feed">{page}</div>}
    </Frame>
  );
}
