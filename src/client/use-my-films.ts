"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { addStore } from "./add-store";
import { emptyView, myFilmsStore as store } from "./my-films-store";

const noAdds = { rows: [] };

/** My films, the adds from the search that are not done, and what can be done with them. It loads when the screen shows, and again whenever it is shown again. */
export function useMyFilms() {
  const view = useSyncExternalStore(store.subscribe, store.getView, () => emptyView);
  const { rows } = useSyncExternalStore(addStore.subscribe, addStore.getView, () => noAdds);
  // The watchlist's own adds say so on the watchlist.
  const adding = useMemo(() => rows.filter((r) => r.place.state !== "watchlist"), [rows]);
  useEffect(() => {
    store.show();
    return store.hide;
  }, []);
  return {
    ...view,
    rows: adding,
    retry: store.retry,
    retryAdd: addStore.retry,
    setPart: store.setPart,
    holdRows: store.holdRows,
    answer: store.answer,
    unrank: store.unrank,
    remove: store.remove,
    restore: store.restore,
    sortUnsorted: store.sortUnsorted,
    removeUnsorted: store.removeUnsorted,
    undoUnsorted: store.undoUnsorted,
    continueSorting: store.continueSorting,
  };
}
