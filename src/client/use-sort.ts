"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createSortStore } from "./sort-store";

/** The quick sort's data and what can be done with it. It loads when the screen shows, and again whenever it is shown again. */
export function useSort() {
  const [store] = useState(createSortStore);
  const view = useSyncExternalStore(store.subscribe, store.getView, store.getView);
  useEffect(() => {
    store.show();
    return store.hide;
  }, [store]);
  return { ...view, retry: store.retry, choose: store.choose, undo: store.undo, startDueling: store.startDueling };
}
