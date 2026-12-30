"use client";

import { useEffect } from "react";
import { duelStore } from "@/client/duel-store";
import { useSort } from "@/client/use-sort";
import { Duel } from "./Duel";
import { Frame } from "./Frame";
import { QuickSort } from "./QuickSort";

/** The Duel tab: the quick sort until the owner starts dueling or every film is sorted. */
export function DuelTab() {
  const { sort, loadFailed, retry, notSaved, choose, undo, startDueling, starting } = useSort();
  // Answers kept through a login or a restart are sent as soon as the tab shows, whichever screen it shows.
  useEffect(() => void duelStore.flush(), []);

  if (!sort) {
    return (
      <Frame current="duel">
        {loadFailed ? (
          <div className="notice">
            <p role="alert">
              Couldn&apos;t load your films. {loadFailed === "offline" ? "Check your connection." : "Something went wrong on our side."}
            </p>
            <button className="primary" onClick={retry}>
              Try again
            </button>
          </div>
        ) : (
          <p className="notice" role="status">Opening your films</p>
        )}
      </Frame>
    );
  }

  if (sort.dueling || (sort.queue.length === 0 && sort.sorted >= 10)) {
    return <Duel />;
  }

  const progress = (
    <p className="progress">
      <span>{sort.sorted}/{sort.total}</span>
      <span>Loved: {sort.loved}</span>
    </p>
  );
  return (
    <Frame current="duel" left={progress}>
      <QuickSort sort={sort} notSaved={notSaved} starting={starting} onChoose={choose} onUndo={undo} onStartDueling={startDueling} />
    </Frame>
  );
}
