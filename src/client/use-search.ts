"use client";

import { useEffect, useSyncExternalStore } from "react";
import { emptyView, searchStore as store } from "./search-store";

/** The film search: what is in the field, what was found, and adding a film from a result. Opens empty, each time the screen shows. */
export function useSearch() {
  const view = useSyncExternalStore(store.subscribe, store.getView, () => emptyView);
  useEffect(() => {
    store.show();
    return store.hide;
  }, []);
  return { ...view, type: store.type, submit: store.submit, retry: store.retry, add: store.add };
}
