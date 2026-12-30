/** How long taps are ignored. */
const QUIET_MS = 250;

/**
 * After an answer something else is under the finger, so a double tap would answer for the next film, or open a link.
 * `start` begins a moment in which taps are ignored, and `stop` ignores them: it goes on `onClickCapture` of what holds the buttons.
 */
export function createQuiet() {
  let until = 0;
  return {
    start() {
      until = performance.now() + QUIET_MS;
    },
    stop(event: { preventDefault(): void; stopPropagation(): void }) {
      if (performance.now() >= until) return;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
