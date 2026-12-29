import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { getAuth } from "@/server/auth";
import { getPool } from "@/server/db";
import { saveBriefs } from "@/server/films";
import { place, setPlace } from "@/server/library";
import { visitor } from "@/server/owner";
import { emptyTables, film } from "@/server/test-helpers";
import { loginCookies } from "../../../e2e/login";
import * as library from "./library/[filmId]/route";
import * as sort from "./sort/route";

const me = process.env.OWNER_EMAIL!;
const as: Record<string, string> = {};
const url = "http://localhost:3100/api/library/1";
const loved = { state: "sorted", tap: "loved", skipped: false };

const header = async (email: string, verified = true) =>
  (await loginCookies(email, verified)).map((c) => `${c.name}=${c.value}`).join("; ");
const put = (cookie: string, body: unknown, filmId = "1") =>
  library.PUT(new Request(url, { method: "PUT", headers: { cookie }, body: typeof body === "string" ? body : JSON.stringify(body) }), {
    params: Promise.resolve({ filmId }),
  });

beforeAll(async () => {
  as.owner = await header(me);
  as.stranger = await header("stranger@example.com");
  as.unverified = await header("unverified@example.com", false);
  as.nobody = "";
});
beforeEach(async () => {
  await emptyTables();
  await saveBriefs([film(1)]);
});
afterAll(() => getPool().end());

describe("who gets in", () => {
  test.each([
    ["nobody", 401],
    ["unverified", 401],
    ["stranger", 403],
    ["owner", 204],
  ])("%s gets %i", async (who, status) => {
    const reply = await put(as[who], loved);
    expect(reply.status).toBe(status);
    if (status === 204) expect(await reply.text()).toBe("");
    expect((await place(me, 1)).state).toBe(status === 204 ? "sorted" : "none");
  });
});

test("an owner has no body to read in a 204, and no-store is set", async () => {
  const reply = await put(as.owner, loved);
  expect(reply.body).toBeNull();
  expect(reply.headers.get("cache-control")).toContain("no-store");
});

test.each([[""], ["  "], [undefined]])("when OWNER_EMAIL is %j nobody gets in", async (value) => {
  vi.stubEnv("OWNER_EMAIL", value as string);
  if (value === undefined) delete process.env.OWNER_EMAIL;
  try {
    expect((await put(as.owner, loved)).status).toBe(403);
    expect((await put(as.nobody, loved)).status).toBe(401);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("the owner's email in another letter case gets in", async () => {
  vi.stubEnv("OWNER_EMAIL", me.toUpperCase());
  try {
    expect((await put(as.owner, loved)).status).toBe(204);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("a bad body gets 400, an unknown film 404", async () => {
  const bad: unknown[] = [
    "{", "", { ...loved, state: "seen" }, { ...loved, tap: "great" }, { ...loved, skipped: "no" }, { state: "sorted", tap: null, skipped: false },
    { state: "unranked", tap: null, skipped: false }, { state: "none" },
  ];
  for (const body of bad) expect((await put(as.owner, body)).status).toBe(400);
  for (const id of ["abc", "-1", "1.5", "0x10", "99999999999"]) expect((await put(as.owner, loved, id)).status).toBe(400);
  expect((await put(as.owner, loved, "123456789")).status).toBe(404);
  expect((await place(me, 1)).state).toBe("none");
});

test("every other place is accepted", async () => {
  for (const body of [
    { state: "unsorted", tap: null, skipped: true }, { state: "watchlist", tap: null, skipped: false },
    { state: "hidden", tap: null, skipped: false }, { state: "unranked", tap: "meh", skipped: false },
    { state: "none", tap: null, skipped: false }, loved,
  ]) {
    expect((await put(as.owner, body)).status).toBe(204);
    expect(await place(me, 1)).toEqual(body);
  }
});

test("a login that took too long ends on our own page, not the login library's", async () => {
  const reply = await getAuth().handler(new Request("http://localhost:3100/api/auth/callback/google?code=x&state=forgotten"));
  expect(reply.status).toBe(302);
  expect(reply.headers.get("location")).toMatch(/^(http:\/\/localhost:3100)?\/\?error=/);
});

test("using the app keeps you logged in for another 90 days, on every answer", async () => {
  const cookie = await header(me);
  const token = decodeURIComponent(cookie.split("=")[1]).split(".")[0];
  await getPool().query(`update session set "expiresAt" = now() + interval '88 days' where token = $1`, [token]);

  // Opening the page can't renew the cookie, and mustn't stop the next save from doing it.
  expect(await visitor(new Headers({ cookie }))).toEqual({ kind: "owner", email: me });
  const reply = await put(cookie, loved);
  expect(reply.status).toBe(204);
  expect(reply.headers.get("set-cookie")).toContain(`Max-Age=${90 * 24 * 60 * 60}`);

  await getPool().query(`update session set "expiresAt" = now() + interval '88 days' where token = $1`, [token]);
  const refused = await put(cookie, "{");
  expect(refused.status).toBe(400);
  expect(refused.headers.get("set-cookie")).toContain(`Max-Age=${90 * 24 * 60 * 60}`);
});

describe("visitor tells the owner, a stranger and nobody apart", () => {
  test("each gets their own answer", async () => {
    expect(await visitor(new Headers({ cookie: as.owner }))).toEqual({ kind: "owner", email: me });
    expect(await visitor(new Headers({ cookie: as.stranger }))).toEqual({ kind: "stranger", email: "stranger@example.com" });
    expect(await visitor(new Headers({ cookie: as.unverified }))).toEqual({ kind: "nobody" });
    expect(await visitor(new Headers())).toEqual({ kind: "nobody" });
  });
});

describe("the quick sort", () => {
  const sortUrl = "http://localhost:3100/api/sort";
  const get = (cookie: string) => sort.GET(new Request(sortUrl, { headers: { cookie } }));
  const putSort = (cookie: string, body: unknown) =>
    sort.PUT(new Request(sortUrl, { method: "PUT", headers: { cookie }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  const unsorted = { state: "unsorted", tap: null, skipped: false } as const;
  const votes = (id: number, n: number | null) => getPool().query("update films set imdb_votes = $2, imdb_rating = 8.8 where id = $1", [id, n]);

  test("the queue is ordered by votes, then by lowest id, with films without votes last", async () => {
    await saveBriefs([film(1), film(2), film(3), film(4), film(5)]);
    for (const id of [1, 2, 3, 4, 5]) await setPlace(me, id, unsorted);
    await votes(1, null);
    await votes(2, 500);
    await votes(3, 9000);
    await votes(4, 500);
    await votes(5, 9000);
    const state = await (await get(as.owner)).json();
    expect(state.queue.map((f: { id: number }) => f.id)).toEqual([3, 5, 2, 4, 1]);
    expect(state.queue[0]).toEqual({ id: 3, title: "Film 3", year: 2000, posterPath: "/poster3.jpg" });
  });

  test("skipped films stay out of the queue but count in the total, and the counts add up", async () => {
    await saveBriefs([film(1), film(2), film(3), film(4), film(5)]);
    await setPlace(me, 1, unsorted);
    await setPlace(me, 2, { state: "unsorted", tap: null, skipped: true });
    await setPlace(me, 3, { state: "sorted", tap: "loved", skipped: false });
    await setPlace(me, 4, { state: "sorted", tap: "meh", skipped: false });
    await setPlace(me, 5, { state: "watchlist", tap: null, skipped: false });
    const reply = await get(as.owner);
    expect(reply.headers.get("cache-control")).toContain("no-store");
    expect(await reply.json()).toEqual({
      queue: [{ id: 1, title: "Film 1", year: 2000, posterPath: "/poster1.jpg" }],
      sorted: 2, loved: 1, total: 4, dueling: false,
    });
  });

  test("the answer holds no IMDb rating, votes or overview", async () => {
    await saveBriefs([film(1, { overview: "A secret twist." })]);
    await setPlace(me, 1, unsorted);
    await votes(1, 1234);
    const text = await (await get(as.owner)).text();
    expect(text.toLowerCase()).not.toContain("imdb");
    expect(text).not.toContain("secret twist");
    expect(text).not.toContain("1234");
    expect(text).not.toContain("8.8");
  });

  test("a film without a poster or a date still comes through", async () => {
    await saveBriefs([film(1, { posterPath: null, releaseDate: null })]);
    await setPlace(me, 1, unsorted);
    expect((await (await get(as.owner)).json()).queue).toEqual([{ id: 1, title: "Film 1", year: null, posterPath: null }]);
  });

  test("another owner's taps are not counted", async () => {
    await saveBriefs([film(1)]);
    await setPlace(me, 1, unsorted);
    await setPlace("someone@example.com", 1, { state: "sorted", tap: "loved", skipped: false });
    expect(await (await get(as.owner)).json()).toMatchObject({ sorted: 0, loved: 0, total: 1 });
  });

  test("starting the duels is saved, and it leaves the minimum rating alone", async () => {
    expect((await putSort(as.owner, { dueling: true })).status).toBe(204);
    expect((await (await get(as.owner)).json()).dueling).toBe(true);
    await getPool().query("update settings set min_rating = 8.5 where owner_email = $1", [me]);
    expect((await putSort(as.owner, { dueling: false })).status).toBe(204);
    expect((await (await get(as.owner)).json()).dueling).toBe(false);
    const { rows } = await getPool().query("select min_rating, dueling from settings where owner_email = $1", [me]);
    expect(rows).toEqual([{ min_rating: 8.5, dueling: false }]);
  });

  test("a first save keeps the usual minimum rating of 7", async () => {
    await putSort(as.owner, { dueling: true });
    const { rows } = await getPool().query("select min_rating from settings where owner_email = $1", [me]);
    expect(rows).toEqual([{ min_rating: 7 }]);
  });

  test("a bad body gets 400 and saves nothing", async () => {
    for (const body of ["{", "", {}, { dueling: "yes" }, { dueling: null }, [true]]) expect((await putSort(as.owner, body)).status).toBe(400);
    const { rowCount } = await getPool().query("select 1 from settings");
    expect(rowCount).toBe(0);
  });

  test.each([
    ["nobody", 401],
    ["unverified", 401],
    ["stranger", 403],
  ])("%s gets %i on both", async (who, status) => {
    expect((await get(as[who])).status).toBe(status);
    expect((await putSort(as[who], { dueling: true })).status).toBe(status);
    const { rowCount } = await getPool().query("select 1 from settings");
    expect(rowCount).toBe(0);
  });
});
