import { vi } from "vitest";

/** A request the store sent. If `auto` did not answer it, it waits for the test to. */
export type Request = {
  method: string;
  path: string;
  body: unknown;
  /** How long the call was ready to wait (ms). */
  timeout: number | undefined;
  done: boolean;
  ok(body?: unknown): void;
  fail(): void;
  status(code: number): void;
};

/** For store tests: replaces `fetch`. `auto` answers a request at once, or gives undefined to leave it to the test. Undo with `vi.unstubAllGlobals()`. */
export function stubFetch(auto: (request: Pick<Request, "method" | "path" | "body">) => Response | undefined = () => undefined) {
  const requests: Request[] = [];
  const real = AbortSignal.timeout.bind(AbortSignal);
  let lastTimeout: number | undefined;
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => ((lastTimeout = ms), real(ms)));
  vi.stubGlobal("fetch", (path: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(init.body) : undefined;
    const request: Request = {
      method, path, body, timeout: lastTimeout, done: false,
      ok: () => {},
      fail: () => {},
      status: () => {},
    };
    requests.push(request);
    const answer = auto({ method, path, body });
    if (answer) {
      request.done = true;
      return Promise.resolve(answer);
    }
    return new Promise<Response>((resolve, reject) => {
      request.ok = (json) => {
        request.done = true;
        resolve(json === undefined ? new Response(null, { status: 204 }) : Response.json(json));
      };
      request.fail = () => {
        request.done = true;
        reject(new TypeError("offline"));
      };
      request.status = (code) => {
        request.done = true;
        resolve(new Response(null, { status: code }));
      };
    });
  });
  return requests;
}
