/** Longer than the free database needs to wake up. */
const GIVE_UP_AFTER = 25_000;
/** When the browser was last sent back to the front page because the login ended, so that never loops. */
const SENT_BACK = "film-duel-sent-back";

/** There was no answer: no connection, or the server took longer than 25 seconds. */
export class Offline extends Error {
  constructor() {
    super("No connection");
  }
}

/** The server answered, and the answer was a failure. `status` tells a 400 from the rest. `leaving`: the browser is on its way to the login, so say nothing. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly leaving = false,
  ) {
    super(`The server answered ${status}`);
  }
}

/** Sends the browser to `/`, where the door shows the login. Already there, it reloads once. False when that was already tried a moment ago. */
function sendToFrontPage(): boolean {
  const recently = Number(sessionStorage.getItem(SENT_BACK) ?? 0) > Date.now() - 20_000;
  if (window.location.pathname === "/") {
    if (recently) return false;
    sessionStorage.setItem(SENT_BACK, String(Date.now()));
    window.location.reload();
  } else {
    window.location.assign(new URL("/", window.location.href));
  }
  return true;
}

/**
 * Asks the server and gives back its JSON (nothing for a 204). Changes are sent with `keepalive`, so a tap just before
 * closing the app is not lost. `giveUpAfter` (ms) is for the rare request that may run for minutes. When the login has ended the browser goes to `/` and this fails with `leaving` set.
 */
export async function call<T>(path: string, options: { method?: string; body?: unknown; giveUpAfter?: number } = {}): Promise<T> {
  const { method = "GET", body, giveUpAfter = GIVE_UP_AFTER } = options;
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      keepalive: method !== "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(giveUpAfter),
    });
  } catch {
    throw new Offline();
  }
  // Fails, not waits: if the page stays (blocked navigation, restored from the back/forward cache) nothing may hang.
  if (response.status === 401 || response.status === 403) throw new ApiError(response.status, sendToFrontPage());
  if (!response.ok) throw new ApiError(response.status);
  return (response.status === 204 ? undefined : await response.json().catch(() => {
    throw new Offline();
  })) as T;
}
