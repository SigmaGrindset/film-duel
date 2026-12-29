import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ApiError, call } from "./api";

let assign: ReturnType<typeof vi.fn>;
let reload: ReturnType<typeof vi.fn>;
const stubPage = (pathname: string) => {
  const kept = new Map<string, string>();
  assign = vi.fn();
  reload = vi.fn();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  vi.stubGlobal("window", { location: { pathname, href: `http://localhost${pathname}`, assign, reload } });
};
const answers = (status: number) => vi.stubGlobal("fetch", () => Promise.resolve(new Response(null, { status })));
const failure = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error);

afterEach(() => vi.unstubAllGlobals());

describe("when the login has ended", () => {
  beforeEach(() => answers(401));

  test.each([401, 403])("a %i sends the browser to the front page and fails, so nothing waits forever", async (status) => {
    stubPage("/for-you");
    answers(status);
    const error = await failure(call("/api/sort"));
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, leaving: true });
    expect(assign).toHaveBeenCalledWith(new URL("http://localhost/"));
  });

  test("on the front page it reloads once, then fails without promising to leave, so it never loops", async () => {
    stubPage("/");
    expect(await failure(call("/api/sort"))).toMatchObject({ status: 401, leaving: true });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(await failure(call("/api/sort"))).toMatchObject({ status: 401, leaving: false });
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

test("another failure is an ApiError that is not leaving", async () => {
  stubPage("/");
  answers(500);
  expect(await failure(call("/api/sort"))).toMatchObject({ status: 500, leaving: false });
  expect(assign).not.toHaveBeenCalled();
});
