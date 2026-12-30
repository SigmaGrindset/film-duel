"use client";

import { useEffect, useSyncExternalStore } from "react";
import { addStore } from "./add-store";
import { emptyView, watchlistStore as store } from "./watchlist-store";

const noAdds = { rows: [] };

/** The watchlist, the adds from the search that are not done, and what can be done with them. It loads when the screen shows, and again whenever it is shown again. */
export function useWatchlist() {
  const view = useSyncExternalStore(store.subscribe, store.getView, () => emptyView);
  const { rows } = useSyncExternalStore(addStore.subscribe, addStore.getView, () => noAdds);
  useEffect(() => {
    store.show();
    return store.hide;
  }, []);
  return { ...view, rows, retry: store.retry, retryAdd: addStore.retry, setOrder: store.setOrder, seen: store.seen, remove: store.remove, undo: store.undo, hidePremise: store.hidePremise, showPremise: store.showPremise };
}
