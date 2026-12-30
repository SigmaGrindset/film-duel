"use client";

import { useEffect, useSyncExternalStore } from "react";
import { emptyView, forYouStore as store } from "./for-you-store";

/** The For you list and what can be done with it. It loads when the screen shows, and again whenever it is shown again. */
export function useForYou() {
  const view = useSyncExternalStore(store.subscribe, store.getView, () => emptyView);
  useEffect(() => {
    store.show();
    return store.hide;
  }, []);
  return {
    ...view,
    retry: store.retry, reload: store.reload, more: store.more, watchlist: store.watchlist, notInterested: store.notInterested,
    seen: store.seen, undo: store.undo, hidePremise: store.hidePremise, showPremise: store.showPremise,
  };
}
