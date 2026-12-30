"use client";

import { useEffect, useSyncExternalStore } from "react";
import { duelStore as store, emptyView } from "./duel-store";

/** The duel's data and what can be done with it. It loads when the screen shows, and again whenever it is shown again. */
export function useDuel() {
  const view = useSyncExternalStore(store.subscribe, store.getView, () => emptyView);
  useEffect(() => {
    store.show();
    return store.hide;
  }, []);
  return { ...view, retry: store.retry, choose: store.choose, undo: store.undo };
}
