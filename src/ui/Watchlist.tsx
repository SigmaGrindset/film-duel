"use client";

import { useEffect, useState } from "react";
import { useWatchlist } from "@/client/use-watchlist";
import type { Order } from "@/client/watchlist-store";
import { AddingRow } from "./AddingRow";
import { AddLink } from "./AddLink";
import { FilmCards } from "./FilmCards";
import { Frame } from "./Frame";
import { bringBack, toTop } from "./in-place";
import { NoteBar, useNotes } from "./NoteBar";

const orders: { order: Order; name: string }[] = [
  { order: "newest", name: "Newest" },
  { order: "best", name: "Best match" },
];

/** The Watchlist tab: films to watch, newest first or best match first. */
export function Watchlist() {
  const view = useWatchlist();
  const { items, rows, loading, loaded } = view;
  const [list, setList] = useState<HTMLElement | null>(null);
  const note = useNotes(
    items.map((i) => ({ key: String(i.card.id), title: i.card.title, gone: i.gone, notSaved: i.notSaved, canUndo: true })),
    view.generation,
  );

  // A new list starts at the top.
  useEffect(() => toTop(list), [list, view.generation]);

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
  } else if (items.every((i) => i.gone) && rows.length === 0) {
    page = (
      <div className="notice">
        <p className="lead">Your watchlist is empty</p>
        <p>Add films from For you, or search for a film with Add a film.</p>
      </div>
    );
  } else {
    page = (
      <FilmCards
        items={items}
        list={list}
        actions={[{ name: "Watched", primary: true }, { name: "Remove", act: view.remove }]}
        onSeen={view.seen}
        onHidePremise={view.hidePremise}
        onShowPremise={view.showPremise}
      >
        {adding}
      </FilmCards>
    );
  }

  const undo = (key: string) => bringBack(list, Number(key), () => view.undo(Number(key)));
  const canSort = view.canSort && !loading;
  const changeOrder = (order: Order) => {
    view.setOrder(order);
    toTop(list);
  };

  return (
    <Frame
      current="watchlist"
      left={<h1>Watchlist</h1>}
      note={<NoteBar note={loading ? null : note} onUndo={undo} />}
      right={<AddLink href="/watchlist/add" />}
    >
      {(canSort || view.offline) && (
        <div className="bar">
          {canSort && (
            <div className="switch" role="group" aria-label="Order">
              {orders.map(({ order, name }) => (
                <button key={order} aria-pressed={view.order === order} onClick={() => changeOrder(order)}>
                  {name}
                </button>
              ))}
            </div>
          )}
          {view.offline && <span className="offline" role="status">Offline</span>}
        </div>
      )}
      {loading ? page : <div ref={setList} className="feed">{page}</div>}
    </Frame>
  );
}
