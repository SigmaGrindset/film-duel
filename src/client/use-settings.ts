"use client";

import { useEffect, useSyncExternalStore } from "react";
import { logOut } from "./login";
import { pageQueue } from "./save-queue";
import { emptyView, settingsStore as store } from "./settings-store";

/** Settings, and what can be done with them. It loads when the screen shows, and again whenever it is shown again. */
export function useSettings() {
  const view = useSyncExternalStore(store.subscribe, store.getView, () => emptyView);
  useEffect(() => {
    store.show();
    return store.hide;
  }, []);
  return {
    ...view,
    retry: store.retry,
    toggle: store.toggle,
    choose: store.choose,
    restoreHidden: store.restoreHidden,
    undoHidden: store.undoHidden,
    restoreUnranked: store.restoreUnranked,
    undoUnranked: store.undoUnranked,
  };
}

/**
 * Logs out once the saves that are running are done, then loads the front page afresh, so nothing of the owner's data
 * stays in memory. Resolves to false when logging out did not work. Duel answers not sent yet stay on the phone and go after the next login.
 */
export async function logOutAndLeave(): Promise<boolean> {
  while (pageQueue.pending() > 0) await pageQueue.idle();
  if (!(await logOut())) return false;
  window.location.assign(new URL("/", window.location.href));
  return true;
}
