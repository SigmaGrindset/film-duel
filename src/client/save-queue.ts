/**
 * Runs saves one at a time, in the order they were added, so a tap and its Undo can never arrive swapped.
 * `onFail` runs for a save that failed, and the ones after it still run. `onIdle` runs when the last one is done.
 */
export function createSaveQueue(onIdle: () => void) {
  let tail: Promise<unknown> = Promise.resolve();
  let pending = 0;
  let waiting: (() => void)[] = [];
  return {
    pending: () => pending,
    /** Resolves when no save is running: at once when none is. */
    idle: () => (pending === 0 ? Promise.resolve() : new Promise<void>((resolve) => waiting.push(resolve))),
    add(save: () => Promise<unknown>, onFail: (error: unknown) => void) {
      pending++;
      tail = tail
        .then(save)
        .catch(onFail)
        .then(() => {
          pending--;
          if (pending === 0) {
            const done = waiting;
            waiting = [];
            done.forEach((resolve) => resolve());
            onIdle();
          }
        });
    },
  };
}

/** The one queue the real For you and Watchlist stores share, so a film added in one is saved before the other reads its list. */
export const pageQueue = createSaveQueue(() => {});
export type SaveQueue = ReturnType<typeof createSaveQueue>;
