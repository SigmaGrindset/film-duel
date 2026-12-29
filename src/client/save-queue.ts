/**
 * Runs saves one at a time, in the order they were added, so a tap and its Undo can never arrive swapped.
 * `onFail` runs for a save that failed, and the ones after it still run. `onIdle` runs when the last one is done.
 */
export function createSaveQueue(onIdle: () => void) {
  let tail: Promise<unknown> = Promise.resolve();
  let pending = 0;
  return {
    pending: () => pending,
    add(save: () => Promise<unknown>, onFail: (error: unknown) => void) {
      pending++;
      tail = tail
        .then(save)
        .catch(onFail)
        .then(() => {
          pending--;
          if (pending === 0) onIdle();
        });
    },
  };
}
