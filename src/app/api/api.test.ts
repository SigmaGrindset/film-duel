import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { getAuth } from "@/server/auth";
import { getPool } from "@/server/db";
import { fake } from "../../../scripts/fake-services";
import { saveBriefs, saveDetails } from "@/server/films";
import { fillIn } from "@/server/refresh";
import { MIN_RATING_CHOICES, directorPointers, suggest, type Candidate, type Pointer } from "@/taste/suggest";
import { loadRanked, place, setPlace, type Place } from "@/server/library";
import { visitor } from "@/server/owner";
import { emptyTables, film } from "@/server/test-helpers";
import { loginCookies } from "../../../e2e/login";
import * as daily from "./daily/route";
import * as duels from "./duels/route";
import * as duel from "./duels/[id]/route";
import * as library from "./library/[filmId]/route";
import * as myFilms from "./my-films/route";
import * as premises from "./premises/[filmId]/route";
import * as sort from "./sort/route";
import * as suggestions from "./suggestions/route";
import * as refresh from "./suggestions/refresh/route";
import * as search from "./search/route";
import * as settings from "./settings/route";
import * as watchlist from "./watchlist/route";

const me = process.env.OWNER_EMAIL!;
const as: Record<string, string> = {};
const url = "http://localhost:3100/api/library/1";
const loved = { state: "sorted", tap: "loved", skipped: false } as const;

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

describe("starting a Google login", () => {
  const start = (body: object) =>
    getAuth().handler(
      new Request("http://localhost:3100/api/auth/sign-in/social", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3100" },
        body: JSON.stringify({ provider: "google", callbackURL: "/", ...body }),
      }),
    );
  const stored = async () => (await getPool().query("select count(*)::int as n from verification")).rows[0].n;

  test("a stranger can't fill the database through it", async () => {
    await getPool().query("delete from verification");
    const reply = await start({ additionalData: { junk: "x".repeat(100_000) } });
    expect(reply.status).toBe(200);
    expect(await stored()).toBe(0);
  });

  test("a normal login still goes to Google", async () => {
    const reply = await start({});
    expect(reply.status).toBe(200);
    expect(((await reply.json()) as { url: string }).url).toMatch(/^https:\/\/accounts\.google\.com\//);
    expect(reply.headers.get("set-cookie")).toContain("oauth_state=");
    expect(await stored()).toBe(0);
  });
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

describe("duels", () => {
  const duelsUrl = "http://localhost:3100/api/duels";
  const ids = [1, 2, 3, 4, 5, 6];
  const [u1, u2, u3] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
  const getPairs = (cookie: string, waiting?: string) =>
    duels.GET(new Request(waiting === undefined ? duelsUrl : `${duelsUrl}?waiting=${waiting}`, { headers: { cookie } }));
  const post = (cookie: string, body: unknown) =>
    duels.POST(new Request(duelsUrl, { method: "POST", headers: { cookie }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  const undo = (cookie: string, id: string) =>
    duel.DELETE(new Request(`${duelsUrl}/${id}`, { method: "DELETE", headers: { cookie } }), { params: Promise.resolve({ id }) });
  const answer = (id: string, a = 1, b = 2, winner = "a") => ({ id, a, b, winner });
  const rows = async () => (await getPool().query("select id, owner_email, film_a, film_b, winner from duels order by seq")).rows;
  const key = ([a, b]: { id: number }[]) => [a.id, b.id].sort().join("-");
  const sortThree = async () => {
    await saveBriefs([film(2), film(3)]);
    for (const id of [1, 2, 3]) await setPlace(me, id, loved);
  };

  beforeEach(async () => {
    await saveBriefs(ids.map((n) => film(n, { overview: `Secret twist ${n}.` })));
  });

  test("GET gives 10 pairs of tiles, with no IMDb text or overview", async () => {
    for (const id of ids) await setPlace(me, id, loved);
    await getPool().query("update films set imdb_rating = 8.8, imdb_votes = 1234");
    const reply = await getPairs(as.owner);
    expect(reply.status).toBe(200);
    expect(reply.headers.get("cache-control")).toContain("no-store");
    const text = await reply.text();
    const { pairs } = JSON.parse(text);
    expect(pairs).toHaveLength(10);
    expect(pairs[0][0]).toEqual({ id: expect.any(Number), title: expect.stringMatching(/^Film \d$/), year: 2000, posterPath: expect.stringMatching(/^\/poster\d\.jpg$/) });
    expect(Object.keys(pairs[0][0]).sort()).toEqual(["id", "posterPath", "title", "year"]);
    expect(text.toLowerCase()).not.toContain("imdb");
    expect(text).not.toContain("Secret twist");
    expect(text).not.toContain("1234");
    expect(text).not.toContain("8.8");
  });

  test("GET leaves out waiting pairs, as if they had just met", async () => {
    await sortThree();
    for (const waiting of ["1-2,1-3", "2-1,3-1", "1-2,3-1"]) {
      const { pairs } = await (await getPairs(as.owner, waiting)).json();
      expect(key(pairs[0])).toBe("2-3");
    }
  });

  test("GET treats the last saved duels as recent", async () => {
    await sortThree();
    expect((await post(as.owner, answer(u1, 1, 2))).status).toBe(204);
    expect((await post(as.owner, answer(u2, 3, 1))).status).toBe(204);
    expect(key((await (await getPairs(as.owner)).json()).pairs[0])).toBe("2-3");
  });

  test("GET counts saved duels oldest first, so the pair that met longest ago comes first", async () => {
    await sortThree();
    for (const [id, a, b] of [[u1, 1, 2], [u2, 1, 3], [u3, 2, 3]] as const) await post(as.owner, answer(id, a, b));
    const { pairs } = await (await getPairs(as.owner)).json();
    expect(pairs.slice(0, 3).map(key)).toEqual(["1-2", "1-3", "2-3"]);
  });

  test("GET takes missing and empty waiting, and 400 for a bad one", async () => {
    await sortThree();
    expect((await getPairs(as.owner)).status).toBe(200);
    expect((await getPairs(as.owner, "")).status).toBe(200);
    for (const bad of ["x", "1-", "-2", "1-2-3", "1-2,", "1-2,,3-4", "1-a", "1_2", "99999999999-1", "1-2;3-4"]) {
      expect((await getPairs(as.owner, bad)).status, bad).toBe(400);
    }
  });

  test("GET gives no pairs with fewer than 2 sorted films", async () => {
    expect(await (await getPairs(as.owner)).json()).toEqual({ pairs: [] });
    await setPlace(me, 1, loved);
    expect(await (await getPairs(as.owner)).json()).toEqual({ pairs: [] });
  });

  test("POST saves an answer for the owner", async () => {
    await sortThree();
    const reply = await post(as.owner, answer(u1, 1, 2, "draw"));
    expect(reply.status).toBe(204);
    expect(reply.body).toBeNull();
    expect(await rows()).toEqual([{ id: u1, owner_email: me, film_a: 1, film_b: 2, winner: "draw" }]);
  });

  test("saving the same answer twice counts once", async () => {
    await sortThree();
    expect((await post(as.owner, answer(u1))).status).toBe(204);
    expect((await post(as.owner, answer(u1))).status).toBe(204);
    expect(await rows()).toHaveLength(1);
  });

  test("two identical requests at the same moment save one row and both get 204", async () => {
    await sortThree();
    const replies = await Promise.all(Array.from({ length: 6 }, () => post(as.owner, answer(u1))));
    expect(replies.map((r) => r.status)).toEqual([204, 204, 204, 204, 204, 204]);
    expect(await rows()).toHaveLength(1);
  });

  test("a saved id gets 204 whatever changed since, and changes nothing", async () => {
    await sortThree();
    await post(as.owner, answer(u1, 1, 2, "a"));
    await setPlace(me, 2, { state: "watchlist", tap: null, skipped: false });
    expect((await post(as.owner, answer(u1, 1, 2, "a"))).status).toBe(204);
    expect((await post(as.owner, answer(u1, 1, 3, "b"))).status).toBe(204);
    expect(await rows()).toEqual([{ id: u1, owner_email: me, film_a: 1, film_b: 2, winner: "a" }]);
  });

  test("a bad answer gets 400 and saves nothing", async () => {
    await sortThree();
    await setPlace(me, 4, { state: "unsorted", tap: null, skipped: false });
    await setPlace(me, 5, { state: "unranked", tap: "loved", skipped: false });
    const bad: unknown[] = [
      "{", "", [], {}, answer(u1, 1, 1), answer(u1, 1, 4), answer(u1, 4, 1), answer(u1, 1, 5), answer(u1, 1, 6), answer(u1, 1, 99),
      answer("not-a-uuid"), answer(""), answer(u1, 1, 2, "tie"), answer(u1, 1.5, 2), answer(u1, -1, 2), answer(u1, 1, 99999999999),
      { ...answer(u1), a: "1" }, { a: 1, b: 2, winner: "a" }, { id: u1, a: 1, b: 2 }, { ...answer(u1), id: 5 },
    ];
    for (const body of bad) expect((await post(as.owner, body)).status, JSON.stringify(body)).toBe(400);
    expect(await rows()).toEqual([]);
  });

  test("undo removes the answer", async () => {
    await sortThree();
    const start = await loadRanked(me);
    await post(as.owner, answer(u1, 1, 2, "a"));
    expect(await loadRanked(me)).not.toEqual(start);
    const reply = await undo(as.owner, u1);
    expect(reply.status).toBe(204);
    expect(reply.body).toBeNull();
    expect(await loadRanked(me)).toEqual(start);
    expect((await undo(as.owner, u1)).status).toBe(204);
  });

  test("undo of someone else's duel does nothing", async () => {
    await sortThree();
    await getPool().query("insert into duels (id, owner_email, film_a, film_b, winner) values ($1, 'someone@example.com', 1, 2, 'a')", [u3]);
    expect((await undo(as.owner, u3)).status).toBe(204);
    expect(await rows()).toHaveLength(1);
  });

  test("undo takes only the id it is given", async () => {
    await sortThree();
    await post(as.owner, answer(u1));
    await post(as.owner, answer(u2, 1, 3));
    await undo(as.owner, u1);
    expect((await rows()).map((r) => r.id)).toEqual([u2]);
  });

  test("undo with an id that is not a uuid gets 400", async () => {
    await sortThree();
    await post(as.owner, answer(u1));
    for (const id of ["1", "abc", "11111111-1111-4111-8111-11111111111", "11111111111141118111111111111111", "%20"]) {
      expect((await undo(as.owner, id)).status, id).toBe(400);
    }
    expect(await rows()).toHaveLength(1);
  });

  test.each([
    ["nobody", 401],
    ["unverified", 401],
    ["stranger", 403],
  ])("%s gets %i on all three", async (who, status) => {
    await sortThree();
    await post(as.owner, answer(u2, 1, 3));
    expect((await getPairs(as[who])).status).toBe(status);
    expect((await post(as[who], answer(u1))).status).toBe(status);
    expect((await undo(as[who], u2)).status).toBe(status);
    expect((await rows()).map((r) => r.id)).toEqual([u2]);
  });
});

describe("for you", () => {
  const base = "http://localhost:3100/api";
  const getCards = (cookie: string) => suggestions.GET(new Request(`${base}/suggestions`, { headers: { cookie } }));
  const fill = (cookie: string) => refresh.POST(new Request(`${base}/suggestions/refresh`, { method: "POST", headers: { cookie } }));
  const premise = (method: "PUT" | "DELETE", cookie: string, filmId: string) =>
    premises[method](new Request(`${base}/premises/${filmId}`, { method, headers: { cookie } }), { params: Promise.resolve({ filmId }) });
  const hiddenPremises = async () => (await getPool().query("select film_id from hidden_premises order by 1")).rows.map((r) => r.film_id);
  const favourites = [2, 9, 18, 27, 36];
  const noMinimum = () => getPool().query("insert into settings (owner_email, min_rating) values ($1, null)", [me]);

  beforeEach(async () => {
    await fake({});
    await saveBriefs(favourites.map((n) => film(n)));
    for (const n of favourites) await setPlace(me, n, loved);
  });

  test.each([
    ["nobody", 401],
    ["unverified", 401],
    ["stranger", 403],
  ])("%s gets %i on all four routes and changes nothing", async (who, status) => {
    expect((await getCards(as[who])).status).toBe(status);
    expect((await fill(as[who])).status).toBe(status);
    expect((await premise("PUT", as[who], "2")).status).toBe(status);
    expect((await premise("DELETE", as[who], "2")).status).toBe(status);
    expect(await hiddenPremises()).toEqual([]);
    expect((await getPool().query("select 1 from films where detailed_at is not null")).rowCount).toBe(0);
  });

  test("the refresh route may run for 5 minutes", () => expect(refresh.maxDuration).toBe(300));

  test("before the first fill there are no cards and it is not complete, after it there are cards and it is", async () => {
    const first = await getCards(as.owner);
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toContain("no-store");
    expect(await first.json()).toEqual({ cards: [], loved: 5, complete: false });
    const reply = await fill(as.owner);
    expect(reply.status).toBe(204);
    expect(reply.body).toBeNull();
    expect(reply.headers.get("cache-control")).toContain("no-store");
    const { cards, complete } = await (await getCards(as.owner)).json();
    expect(complete).toBe(true);
    expect(cards.length).toBeGreaterThan(0);
  });

  test("the answer holds only the card's own fields: no overview, no dropped sentence, no raw IMDb or TMDB numbers", async () => {
    await fill(as.owner);
    await noMinimum();
    const text = await (await getCards(as.owner)).text();
    const { cards } = JSON.parse(text);
    expect(cards.find((c: { id: number }) => c.id === 9004)).toBeTruthy();
    for (const card of cards) {
      expect(Object.keys(card).sort()).toEqual(["genres", "id", "imdbId", "imdbRating", "matches", "posterPath", "premise", "runtime", "title", "year"]);
    }
    expect(text).not.toContain("overview");
    expect(text).not.toContain("shocking twist");
    expect(text).not.toContain("A man arrives");
    expect(text.toLowerCase()).not.toContain("tmdb");
    // The IMDb id is there for the link, whole and nowhere else.
    expect(cards.some((c: { imdbId: string | null }) => c.imdbId !== null)).toBe(true);
    for (const { imdbId } of cards) expect(imdbId === null || /^tt\d{7}$/.test(imdbId)).toBe(true);
  });

  test("a film's premise can be hidden and shown again, any number of times", async () => {
    await fill(as.owner);
    const premiseOf = async (id: number) => (await (await getCards(as.owner)).json()).cards.find((c: { id: number }) => c.id === id).premise;
    const id = (await (await getCards(as.owner)).json()).cards[0].id;
    expect(await premiseOf(id)).toEqual(expect.any(String));
    for (const method of ["PUT", "PUT"] as const) {
      const reply = await premise(method, as.owner, String(id));
      expect(reply.status).toBe(204);
      expect(reply.body).toBeNull();
    }
    expect(await hiddenPremises()).toEqual([id]);
    expect(await premiseOf(id)).toBeNull();
    for (const method of ["DELETE", "DELETE"] as const) expect((await premise(method, as.owner, String(id))).status).toBe(204);
    expect(await hiddenPremises()).toEqual([]);
    expect(await premiseOf(id)).toEqual(expect.any(String));
  });

  test("hiding a premise for an unknown film gets 404 and a bad id gets 400, on both methods", async () => {
    for (const method of ["PUT", "DELETE"] as const) {
      expect((await premise(method, as.owner, "123456789")).status).toBe(404);
      for (const id of ["abc", "-1", "1.5", "0x10", "99999999999", ""]) expect((await premise(method, as.owner, id)).status, id).toBe(400);
    }
    expect(await hiddenPremises()).toEqual([]);
  });

  test("with TMDB down, refresh gives 503 and the stored cards still load", async () => {
    await fill(as.owner);
    const stored = await (await getCards(as.owner)).json();
    await getPool().query("update films set recommended_at = now() - interval '31 days' where id = 2");
    await fake({ down: true });
    const reply = await fill(as.owner);
    expect(reply.status).toBe(503);
    expect(await reply.json()).toEqual({ error: "TMDB is unavailable" });
    const again = await (await getCards(as.owner)).json();
    expect(again.cards).toEqual(stored.cards);
    expect(again.complete).toBe(false);
  });

  test("when only IMDb fails, refresh gives 503 with its own message and keeps what TMDB gave", async () => {
    await fake({ badRatings: true });
    const reply = await fill(as.owner);
    expect(reply.status).toBe(503);
    expect(await reply.json()).toEqual({ error: "IMDb is unavailable" });
    expect((await getPool().query("select 1 from films where detailed_at is not null")).rowCount).toBeGreaterThan(5);
    await fake({});
    expect((await fill(as.owner)).status).toBe(204);
    expect((await (await getCards(as.owner)).json()).complete).toBe(true);
  });
});

describe("the watchlist and adding films", () => {
  const base = "http://localhost:3100/api";
  const onList: Place = { state: "watchlist", tap: null, skipped: false };
  const favourites = [2, 9, 18, 27, 36];
  const post = (cookie: string, body: unknown, filmId = "3") =>
    library.POST(new Request(`${base}/library/${filmId}`, { method: "POST", headers: { cookie }, body: typeof body === "string" ? body : JSON.stringify(body) }), {
      params: Promise.resolve({ filmId }),
    });
  const getList = (cookie: string) => watchlist.GET(new Request(`${base}/watchlist`, { headers: { cookie } }));
  const find = (cookie: string, title: string | null) =>
    search.GET(new Request(`${base}/search${title === null ? "" : `?title=${encodeURIComponent(title)}`}`, { headers: { cookie } }));
  const dated = (id: number, date: string) => getPool().query("update library set added_at = $2 where film_id = $1", [id, date]);
  const addedAt = async (id: number) => (await getPool().query("select added_at from library where film_id = $1", [id])).rows[0].added_at as Date;
  const everything = async () => (await getPool().query("select owner_email, film_id, state, tap, skipped, added_at from library order by 1, 2")).rows;

  beforeEach(() => fake({}));

  describe("who gets in", () => {
    test.each([
      ["nobody", 401],
      ["unverified", 401],
      ["stranger", 403],
    ])("%s gets %i on all three routes and changes nothing", async (who, status) => {
      expect((await getList(as[who])).status).toBe(status);
      expect((await find(as[who], "Film 3")).status).toBe(status);
      expect((await post(as[who], onList)).status).toBe(status);
      expect(await everything()).toEqual([]);
      expect((await getPool().query("select 1 from films where id = 3")).rowCount).toBe(0);
    });
  });

  describe("adding a film", () => {
    test("the route may run for a minute", () => expect(library.maxDuration).toBe(60));

    test("a new film is added, then the same request says already", async () => {
      const first = await post(as.owner, onList);
      expect(first.status).toBe(200);
      expect(first.headers.get("cache-control")).toContain("no-store");
      expect(await first.json()).toEqual({ result: "added" });
      expect(await place(me, 3)).toEqual(onList);
      expect(await (await post(as.owner, onList)).json()).toEqual({ result: "already" });
    });

    test.each([
      [{ state: "sorted", tap: "liked", skipped: false }],
      [{ state: "unsorted", tap: null, skipped: false }],
    ])("a film can be added as %j", async (body) => {
      expect(await (await post(as.owner, body)).json()).toEqual({ result: "added" });
      expect(await place(me, 3)).toEqual(body);
    });

    test("a seen film is never reset", async () => {
      await saveBriefs([film(3)]);
      await setPlace(me, 3, loved);
      expect(await (await post(as.owner, onList)).json()).toEqual({ result: "already" });
      expect(await place(me, 3)).toEqual(loved);
    });

    test.each([
      ["hidden", { state: "hidden", tap: null, skipped: false }],
      ["none", { state: "none", tap: null, skipped: false }],
      ["unranked", { state: "unranked", tap: "loved", skipped: false }],
      ["sorted without a tap", { state: "sorted", tap: null, skipped: false }],
      ["a watchlist film with a tap", { ...onList, tap: "loved" }],
      ["an unsorted film with a tap", { state: "unsorted", tap: "loved", skipped: false }],
      ["an unknown state", { ...onList, state: "seen" }],
      ["no skipped", { state: "watchlist", tap: null }],
      ["not json", "{"],
      ["empty", ""],
    ])("%s gets 400 and adds nothing", async (_name, body) => {
      expect((await post(as.owner, body)).status).toBe(400);
      expect(await everything()).toEqual([]);
    });

    test.each(["abc", "-1", "1.5", "0x10", "99999999999"])("the film id %s gets 400", async (id) => {
      expect((await post(as.owner, onList, id)).status).toBe(400);
      expect(await everything()).toEqual([]);
    });

    test("a film TMDB does not know gets 404", async () => {
      expect((await post(as.owner, onList, "9999999")).status).toBe(404);
      expect(await everything()).toEqual([]);
    });

    test("with TMDB down it gives 503 and adds nothing, but a film that cannot change still answers", async () => {
      await fake({ down: true });
      const reply = await post(as.owner, onList);
      expect(reply.status).toBe(503);
      expect(await reply.json()).toEqual({ error: "TMDB is unavailable" });
      expect(await everything()).toEqual([]);
      await saveBriefs([film(4)]);
      await setPlace(me, 4, loved);
      expect(await (await post(as.owner, onList, "4")).json()).toEqual({ result: "already" });
    });

    test("when the ratings fail the film is still added", async () => {
      await fake({ badRatings: true });
      expect(await (await post(as.owner, onList)).json()).toEqual({ result: "added" });
    });
  });

  describe("undo", () => {
    test("PUT with undo puts a film back on the watchlist with its old date, without undo it is dated now", async () => {
      await saveBriefs([film(1)]);
      await setPlace(me, 1, onList);
      await dated(1, "2020-01-01");
      expect((await put(as.owner, { state: "hidden", tap: null, skipped: false })).status).toBe(204);
      expect((await put(as.owner, { ...onList, undo: true })).status).toBe(204);
      expect(await addedAt(1)).toEqual(new Date("2020-01-01"));
      await put(as.owner, loved);
      await put(as.owner, onList);
      expect(Date.now() - (await addedAt(1)).getTime()).toBeLessThan(60_000);
    });

    test("undo must be a boolean, and the place is saved without it", async () => {
      expect((await put(as.owner, { ...onList, undo: "yes" })).status).toBe(400);
      expect((await place(me, 1)).state).toBe("none");
      expect((await put(as.owner, { ...onList, undo: false })).status).toBe(204);
      expect(await place(me, 1)).toEqual(onList);
    });
  });

  describe("search", () => {
    test("gives the tiles in TMDB's order, with where each film is, and nothing else", async () => {
      await saveBriefs([film(2), film(3), film(4), film(5)]);
      await setPlace(me, 2, loved);
      await setPlace(me, 3, onList);
      await setPlace(me, 4, { state: "hidden", tap: null, skipped: false });
      await setPlace(me, 5, { state: "none", tap: null, skipped: false });
      const reply = await find(as.owner, "anything");
      expect(reply.status).toBe(200);
      expect(reply.headers.get("cache-control")).toContain("no-store");
      const text = await reply.text();
      const { films } = JSON.parse(text);
      expect(films.map((f: { id: number }) => f.id)).toEqual([1, 2, 3, 4, 5]);
      expect(films.map((f: { place: string }) => f.place)).toEqual(["none", "sorted", "watchlist", "hidden", "none"]);
      for (const f of films) expect(Object.keys(f).sort()).toEqual(["id", "place", "posterPath", "title", "year"]);
      expect(films[0]).toEqual({ id: 1, title: "Film 1", year: 2000, posterPath: "/poster1.jpg", place: "none" });
      expect(text).not.toContain("overview");
      expect(text).not.toContain("story of film");
      expect(text).not.toContain("imdb");
    });

    test("a film without a poster still comes through", async () => {
      const { films } = await (await find(as.owner, "Film 9001")).json();
      expect(films).toEqual([{ id: 9001, title: "Film 9001", year: 2000, posterPath: null, place: "none" }]);
    });

    test("searching stores nothing", async () => {
      await find(as.owner, "anything");
      expect((await getPool().query("select id from films")).rows).toEqual([{ id: 1 }]); // the one every test starts with
      expect(await everything()).toEqual([]);
    });

    test("another person's answers are not shown", async () => {
      await saveBriefs([film(1)]);
      await setPlace("other@example.com", 1, loved);
      expect((await (await find(as.owner, "Film 1")).json()).films[0].place).toBe("none");
    });

    test("the title is trimmed and reaches TMDB unchanged, special characters and all", async () => {
      const title = `Tom & Jerry #1: café "x" 'y' 100% + more?`;
      const spy = vi.spyOn(globalThis, "fetch");
      try {
        expect((await find(as.owner, `  ${title}\n `)).status).toBe(200);
        const sent = spy.mock.calls.map(([u]) => new URL(u instanceof Request ? u.url : String(u))).find((u) => u.pathname.endsWith("/search/movie"));
        expect(sent?.searchParams.get("query")).toBe(title);
      } finally {
        spy.mockRestore();
      }
    });

    test.each([[null], [""], ["   "], ["x".repeat(201)], ["  " + "x".repeat(201) + "  "]])("the title %j gets 400", async (title) => {
      expect((await find(as.owner, title)).status).toBe(400);
    });

    test("a title of 200 characters is fine, also with spaces around it", async () => {
      expect((await find(as.owner, " " + "x".repeat(200) + " ")).status).toBe(200);
    });

    test("with TMDB down it gives 503", async () => {
      await fake({ down: true });
      const reply = await find(as.owner, "Film 1");
      expect(reply.status).toBe(503);
      expect(await reply.json()).toEqual({ error: "TMDB is unavailable" });
    });
  });

  describe("the list", () => {
    const listed = async (cookie = as.owner) => (await (await getList(cookie)).json()).cards as {
      id: number; title: string; addedAt: string; score: number; matches: string[]; premise: string | null;
    }[];

    test("is empty for a new person", async () => {
      const reply = await getList(as.owner);
      expect(reply.status).toBe(200);
      expect(reply.headers.get("cache-control")).toContain("no-store");
      expect(await reply.json()).toEqual({ cards: [] });
    });

    describe("with 5 films loved and their lists stored", () => {
      beforeEach(async () => {
        await saveBriefs(favourites.map((n) => film(n)));
        for (const n of favourites) await setPlace(me, n, loved);
        await fillIn(me);
      });

      test("newest first, equal dates by film id, as ISO dates", async () => {
        for (const n of [10, 11, 12, 13, 14]) await setPlace(me, n, onList);
        await dated(10, "2024-05-01T10:00:00.000Z");
        await dated(11, "2025-01-01T00:00:00.000Z");
        await dated(12, "2024-05-01T10:00:00.000Z");
        await dated(13, "2025-01-01T00:00:00.000Z");
        await dated(14, "2023-01-01T00:00:00.000Z");
        const cards = await listed();
        expect(cards.map((c) => c.id)).toEqual([11, 13, 10, 12, 14]);
        expect(cards[0].addedAt).toBe("2025-01-01T00:00:00.000Z");
        expect(cards.every((c) => typeof c.score === "number")).toBe(true);
      });

      test("only this person's watchlist films, and not the seen or hidden ones", async () => {
        await setPlace(me, 10, onList);
        await setPlace(me, 11, { state: "hidden", tap: null, skipped: false });
        await setPlace(me, 12, loved);
        await setPlace("other@example.com", 13, onList);
        expect((await listed()).map((c) => c.id)).toEqual([10]);
      });

      test("each card has the card's fields and the date and score, nothing from the story", async () => {
        await setPlace(me, 10, onList);
        await setPlace(me, 9004, onList);
        const text = await (await getList(as.owner)).text();
        for (const card of JSON.parse(text).cards) {
          expect(Object.keys(card).sort()).toEqual([
            "addedAt", "genres", "id", "imdbId", "imdbRating", "matches", "posterPath", "premise", "runtime", "score", "title", "year",
          ]);
        }
        expect(text).not.toContain("overview");
        expect(text).not.toContain("shocking twist");
        expect(text.toLowerCase()).not.toContain("tmdb");
      });

      test("a hidden premise stays hidden", async () => {
        await setPlace(me, 10, onList);
        await setPlace(me, 11, onList);
        await getPool().query("insert into hidden_premises values ($1, 10)", [me]);
        const cards = await listed();
        expect(cards.find((c) => c.id === 10)!.premise).toBeNull();
        expect(cards.find((c) => c.id === 11)!.premise).toEqual(expect.any(String));
      });

      test("scores and matches are what suggest gives for the watchlist films alone, and 0 and none for films it leaves out", async () => {
        // 9002 is Balkan and 9003 is not out yet: suggest leaves both out.
        const ids = [3, 10, 11, 12, 20, 9002, 9003];
        for (const n of ids) await setPlace(me, n, onList);
        await getPool().query("update films set imdb_rating = 6.1, imdb_votes = 500 where id = 12");
        const ranked = await loadRanked(me);
        const liked = ranked.filter((f) => f.tap !== "meh").map((f) => f.id);
        const pointers: Pointer[] = (await getPool().query("select from_film, to_film from recommendations where from_film = any($1)", [liked])).rows
          .map((r) => ({ from: r.from_film, to: r.to_film, strength: 1 }));
        const directorsOf = new Map<number, number[]>();
        for (const r of (await getPool().query("select film_id, director_id from directed where film_id = any($1)", [liked])).rows) {
          directorsOf.set(r.film_id, [...(directorsOf.get(r.film_id) ?? []), r.director_id]);
        }
        const filmsBy = new Map<number, number[]>();
        for (const r of (await getPool().query(
          "select director_id, film_id from directed where director_id in (select director_id from directed where film_id = any($1))", [liked])).rows) {
          filmsBy.set(r.director_id, [...(filmsBy.get(r.director_id) ?? []), r.film_id]);
        }
        pointers.push(...directorPointers(directorsOf, filmsBy));
        const candidates: Candidate[] = [];
        for (const f of (await getPool().query("select * from films where id = any($1)", [ids])).rows) {
          const directors = (await getPool().query("select director_id from directed where film_id = $1", [f.id])).rows.map((r) => r.director_id);
          candidates.push({
            id: f.id, originalLanguage: f.original_language, releaseDate: f.release_date, adult: f.adult, runtime: f.runtime, directors,
            imdbRating: f.imdb_rating, imdbVotes: f.imdb_votes, tmdbRating: f.tmdb_rating, tmdbVotes: f.tmdb_votes,
          });
        }
        const expected = suggest({ ranked, pointers, candidates, exclude: new Set(), minRating: null, today: new Date().toISOString().slice(0, 10) });
        expect(expected.length).toBeGreaterThan(3);
        expect(expected.length).toBeLessThan(ids.length);

        const cards = await listed();
        expect(cards.map((c) => c.id).sort((a, b) => a - b)).toEqual([...ids].sort((a, b) => a - b));
        for (const card of cards) {
          const want = expected.find((s) => s.id === card.id);
          expect(card.score, String(card.id)).toBe(want ? want.score : 0);
          expect(card.matches, String(card.id)).toEqual(want ? want.matches.map((m) => `Film ${m}`) : []);
          if (want) expect(card.score).toBeGreaterThan(0);
        }
        expect(cards.find((c) => c.id === 9002)!.score).toBe(0);
        expect(cards.find((c) => c.id === 9003)!.score).toBe(0);
        expect(expected.some((s) => s.matches.length > 0)).toBe(true);
      });

      test("films that do not follow any favourite get score 0 and no matches", async () => {
        await saveBriefs([film(150)]);
        await setPlace(me, 150, onList);
        const [card] = await listed();
        expect(card).toMatchObject({ id: 150, score: 0, matches: [] });
      });
    });

    test("with fewer than 5 films loved every score is 0 and no film has matches", async () => {
      await saveBriefs([2, 3, 4, 5, 6, 7].map((n) => film(n)));
      for (const n of [2, 3, 4, 5]) await setPlace(me, n, loved);
      await setPlace(me, 6, onList);
      await setPlace(me, 7, onList);
      const cards = await listed();
      expect(cards).toHaveLength(2);
      expect(cards.every((c) => c.score === 0 && c.matches.length === 0)).toBe(true);
    });
  });
});

describe("my films and settings", () => {
  const base = "http://localhost:3100/api";
  const getMine = (cookie: string) => myFilms.GET(new Request(`${base}/my-films`, { headers: { cookie } }));
  const getSettings = (cookie: string) => settings.GET(new Request(`${base}/settings`, { headers: { cookie } }));
  const putSettings = (cookie: string, body: unknown) =>
    settings.PUT(new Request(`${base}/settings`, { method: "PUT", headers: { cookie }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  const meh = { state: "sorted", tap: "meh", skipped: false } as const;
  const unsorted = { state: "unsorted", tap: null, skipped: false } as const;
  const skipped = { state: "unsorted", tap: null, skipped: true } as const;
  const hiddenFilm = { state: "hidden", tap: null, skipped: false } as const;
  const mine = async (cookie = as.owner) => (await getMine(cookie)).json();
  const idsOf = (list: { id: number }[]) => list.map((f) => f.id);
  const minRating = async () => (await getSettings(as.owner).then((r) => r.json())).minRating;

  describe("who gets in", () => {
    test.each([
      ["nobody", 401],
      ["unverified", 401],
      ["stranger", 403],
    ])("%s gets %i on all three and changes nothing", async (who, status) => {
      expect((await getMine(as[who])).status).toBe(status);
      expect((await getSettings(as[who])).status).toBe(status);
      expect((await putSettings(as[who], { minRating: 8 })).status).toBe(status);
      expect((await getPool().query("select 1 from settings")).rowCount).toBe(0);
    });
  });

  describe("GET /api/my-films", () => {
    test("is empty for a new person, and is not cached", async () => {
      const reply = await getMine(as.owner);
      expect(reply.status).toBe(200);
      expect(reply.headers.get("cache-control")).toContain("no-store");
      expect(await reply.json()).toEqual({ ranking: [], unsorted: [], taste: [] });
    });

    test("the ranking is in the order of loadRanked, each film with exactly its fields", async () => {
      await saveBriefs([film(2), film(3), film(4)]);
      await setPlace(me, 1, meh);
      await setPlace(me, 2, loved);
      await setPlace(me, 3, { state: "sorted", tap: "liked", skipped: false });
      await getPool().query("update films set imdb_rating = 8.1 where id = 2");
      const { ranking } = await mine();
      expect(idsOf(ranking)).toEqual((await loadRanked(me)).map((f) => f.id));
      expect(idsOf(ranking)).toEqual([2, 3, 1]);
      expect(ranking[0]).toEqual({ id: 2, title: "Film 2", year: 2000, posterPath: "/poster2.jpg", tap: "loved", imdbId: null, imdbRating: 8.1 });
      expect(ranking[1].imdbRating).toBeNull();
      for (const f of ranking) expect(Object.keys(f).sort()).toEqual(["id", "imdbId", "imdbRating", "posterPath", "tap", "title", "year"]);
    });

    test("duels change the order", async () => {
      await saveBriefs([film(2)]);
      await setPlace(me, 1, loved);
      await setPlace(me, 2, loved);
      await getPool().query("insert into duels (id, owner_email, film_a, film_b, winner) values ($1, $2, 1, 2, 'b')", ["11111111-1111-4111-8111-111111111111", me]);
      expect(idsOf((await mine()).ranking)).toEqual([2, 1]);
    });

    test("unsorted films: skipped first, then by votes (none last), then id, with exactly their fields", async () => {
      await saveBriefs([film(2), film(3), film(4), film(5), film(6)]);
      await setPlace(me, 1, unsorted);
      await setPlace(me, 2, skipped);
      await setPlace(me, 3, unsorted);
      await setPlace(me, 4, skipped);
      await setPlace(me, 5, unsorted);
      await setPlace(me, 6, meh);
      const votes = (id: number, n: number | null) => getPool().query("update films set imdb_votes = $2 where id = $1", [id, n]);
      await votes(1, null);
      await votes(2, 10);
      await votes(3, 500);
      await votes(4, 900);
      await votes(5, 500);
      const { unsorted: list } = await mine();
      expect(idsOf(list)).toEqual([4, 2, 3, 5, 1]);
      expect(list[0]).toEqual({ id: 4, title: "Film 4", year: 2000, posterPath: "/poster4.jpg", imdbId: null, skipped: true });
      expect(list[2].skipped).toBe(false);
      for (const f of list) expect(Object.keys(f).sort()).toEqual(["id", "imdbId", "posterPath", "skipped", "title", "year"]);
    });

    test("taste is the profile over the ranking", async () => {
      const other = { directors: [{ id: 502, name: "Other Director" }] };
      // Directors are stored with a film's details, not with its brief.
      for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) await saveDetails(film(n, n > 3 ? other : {}));
      for (const id of [1, 2, 3]) await setPlace(me, id, loved);
      for (const id of [4, 5, 6, 7, 8, 9, 10]) await setPlace(me, id, meh);
      const { taste } = await mine();
      expect(taste).toEqual(["You rank Director 1's films well above your average (3 films)"]);
    });

    test("other people's films never show up, and neither do films that are not sorted or unsorted", async () => {
      await saveBriefs([film(2), film(3), film(4), film(5)]);
      await setPlace("other@example.com", 1, loved);
      await setPlace("other@example.com", 2, unsorted);
      await setPlace(me, 3, { state: "watchlist", tap: null, skipped: false });
      await setPlace(me, 4, hiddenFilm);
      await setPlace(me, 5, { state: "unranked", tap: "loved", skipped: false });
      expect(await mine()).toEqual({ ranking: [], unsorted: [], taste: [] });
    });

    test("holds no overview, keywords or tagline", async () => {
      await saveBriefs([film(2, { overview: "A secret twist." })]);
      await setPlace(me, 1, loved);
      await setPlace(me, 2, unsorted);
      const text = await (await getMine(as.owner)).text();
      expect(text).not.toContain("secret twist");
      expect(text).not.toContain("story of film");
    });

    test("every move the screens make", async () => {
      await saveBriefs([film(2), film(3)]);
      await setPlace(me, 1, loved);
      await setPlace(me, 2, loved);
      await setPlace(me, 3, loved);
      await getPool().query("insert into duels (id, owner_email, film_a, film_b, winner) values ($1, $2, 1, 2, 'a'), ($3, $2, 2, 3, 'a')", [
        "11111111-1111-4111-8111-111111111111", me, "22222222-2222-4222-8222-222222222222",
      ]);
      expect(idsOf((await mine()).ranking)).toEqual([1, 2, 3]);

      // Loved to Meh moves the film down.
      await setPlace(me, 1, meh);
      expect(idsOf((await mine()).ranking)).toEqual([2, 3, 1]);
      await setPlace(me, 1, loved);
      expect(idsOf((await mine()).ranking)).toEqual([1, 2, 3]);

      // Don't rank it: out of the ranking and into settings, with its tap.
      await setPlace(me, 2, { state: "unranked", tap: "loved", skipped: false });
      expect(idsOf((await mine()).ranking)).toEqual([1, 3]);
      expect((await (await getSettings(as.owner)).json()).unranked).toEqual([
        { id: 2, title: "Film 2", year: 2000, posterPath: "/poster2.jpg", tap: "loved" },
      ]);

      // Back to sorted: its duels were kept, so it is back in its old place.
      await setPlace(me, 2, loved);
      expect(idsOf((await mine()).ranking)).toEqual([1, 2, 3]);
      expect((await (await getSettings(as.owner)).json()).unranked).toEqual([]);

      // Not seen: gone for good, and its duels with it.
      await setPlace(me, 2, { state: "none", tap: null, skipped: false });
      expect(idsOf((await mine()).ranking)).toEqual([1, 3]);
      expect((await getPool().query("select 1 from duels")).rowCount).toBe(0);
      await setPlace(me, 2, loved);
      expect(idsOf((await mine()).ranking)).toEqual([1, 2, 3]);
      expect((await loadRanked(me)).map((f) => f.score)).toEqual([1600, 1600, 1600]);
    });
  });

  describe("settings", () => {
    test("a new person has the minimum rating 7 and nothing hidden", async () => {
      const reply = await getSettings(as.owner);
      expect(reply.status).toBe(200);
      expect(reply.headers.get("cache-control")).toContain("no-store");
      expect(await reply.json()).toEqual({ minRating: 7, hidden: [], unranked: [] });
    });

    test("hidden and unranked films, each by title without regard to case, then id, with exactly their fields", async () => {
      await saveBriefs([film(2, { title: "banana" }), film(3, { title: "Apple" }), film(4, { title: "apple" }), film(5, { title: "Cherry" })]);
      await setPlace(me, 2, hiddenFilm);
      await setPlace(me, 3, hiddenFilm);
      await setPlace(me, 4, hiddenFilm);
      await setPlace(me, 5, hiddenFilm);
      await setPlace(me, 1, { state: "unranked", tap: "meh", skipped: false });
      const { hidden, unranked } = await (await getSettings(as.owner)).json();
      expect(idsOf(hidden)).toEqual([3, 4, 2, 5]);
      expect(hidden[0]).toEqual({ id: 3, title: "Apple", year: 2000, posterPath: "/poster3.jpg" });
      expect(unranked).toEqual([{ id: 1, title: "Film 1", year: 2000, posterPath: "/poster1.jpg", tap: "meh" }]);
    });

    test("unranked films come by title too, and another person's films never show", async () => {
      await saveBriefs([film(2, { title: "Zed" }), film(3, { title: "alpha" }), film(4)]);
      await setPlace(me, 2, { state: "unranked", tap: "loved", skipped: false });
      await setPlace(me, 3, { state: "unranked", tap: "liked", skipped: false });
      await setPlace("other@example.com", 4, hiddenFilm);
      await setPlace("other@example.com", 1, { state: "unranked", tap: "loved", skipped: false });
      const { hidden, unranked } = await (await getSettings(as.owner)).json();
      expect(idsOf(unranked)).toEqual([3, 2]);
      expect(hidden).toEqual([]);
    });

    test("the minimum rating roundtrips, null included", async () => {
      for (const value of [6, 6.5, 7, 7.5, 8, null, 7]) {
        const reply = await putSettings(as.owner, { minRating: value });
        expect(reply.status).toBe(204);
        expect(reply.body).toBeNull();
        expect(await minRating()).toBe(value);
      }
    });

    test("saving the minimum rating never changes dueling, and the other way round", async () => {
      await putSettings(as.owner, { minRating: 8 });
      expect((await sort.GET(new Request(`${base}/sort`, { headers: { cookie: as.owner } })).then((r) => r.json())).dueling).toBe(false);
      await sort.PUT(new Request(`${base}/sort`, { method: "PUT", headers: { cookie: as.owner }, body: JSON.stringify({ dueling: true }) }));
      expect(await minRating()).toBe(8);
      await putSettings(as.owner, { minRating: null });
      const { rows } = await getPool().query("select min_rating, dueling from settings where owner_email = $1", [me]);
      expect(rows).toEqual([{ min_rating: null, dueling: true }]);
    });

    test("a first save of the minimum rating leaves dueling off, and only the owner's row changes", async () => {
      await putSettings(as.owner, { minRating: 6.5 });
      await getPool().query("insert into settings (owner_email, min_rating, dueling) values ('other@example.com', 7, true)");
      await putSettings(as.owner, { minRating: 8 });
      const { rows } = await getPool().query("select owner_email, min_rating, dueling from settings order by 1");
      expect(rows).toEqual([
        { owner_email: "other@example.com", min_rating: 7, dueling: true },
        { owner_email: me, min_rating: 8, dueling: false },
      ]);
    });

    test("a stored null reads as off and no row as 7", async () => {
      await getPool().query("insert into settings (owner_email, min_rating) values ($1, null)", [me]);
      expect(await minRating()).toBeNull();
      await getPool().query("truncate settings");
      expect(await minRating()).toBe(7);
    });

    test("anything else gets 400 and saves nothing", async () => {
      const bad: unknown[] = [
        "{", "", {}, [], null, { minRating: undefined }, { minRating: 5 }, { minRating: 9 }, { minRating: 7.2 }, { minRating: "7" }, { minRating: "off" },
        { minRating: 0 }, { minRating: -1 }, { minRating: true }, { minRating: [7] }, { rating: 7 },
      ];
      for (const body of bad) expect((await putSettings(as.owner, body)).status, JSON.stringify(body)).toBe(400);
      expect((await getPool().query("select 1 from settings")).rowCount).toBe(0);
    });

    test("the choices are the ones in MIN_RATING_CHOICES", () => expect(MIN_RATING_CHOICES).toEqual([null, 6, 6.5, 7, 7.5, 8]));
  });

  describe("for you follows the minimum rating", () => {
    const favourites = [2, 9, 18, 27, 36];
    const cards = async () => (await (await suggestions.GET(new Request(`${base}/suggestions`, { headers: { cookie: as.owner } }))).json()).cards as { id: number; imdbRating: number | null }[];

    test("turning it off brings lower-rated films back, and a lower minimum too", async () => {
      await fake({});
      await saveBriefs(favourites.map((n) => film(n)));
      for (const n of favourites) await setPlace(me, n, loved);
      await fillIn(me);
      const usual = await cards();
      await putSettings(as.owner, { minRating: 8 });
      const strict = await cards();
      await putSettings(as.owner, { minRating: null });
      const off = await cards();
      expect(off.length).toBeGreaterThan(usual.length);
      expect(strict.length).toBeLessThanOrEqual(usual.length);
      const lower = off.filter((c) => !usual.some((u) => u.id === c.id));
      expect(lower.length).toBeGreaterThan(0);
      expect(lower.every((c) => c.imdbRating === null || c.imdbRating < 7)).toBe(true);
      await putSettings(as.owner, { minRating: 7 });
      expect((await cards()).map((c) => c.id)).toEqual(usual.map((c) => c.id));
    });
  });
});

describe("the daily route", () => {
  const scheduler = {
    "ce-specversion": "1.0", "ce-type": "com.vercel.schedule.v1beta", "ce-source": "vercel", "ce-id": "run-1",
    "ce-vssscheduledat": "2026-12-30T05:00:00Z", "ce-vssscheduleid": "sched-1", "ce-vssschedulename": "daily-films",
    "ce-vssnamespace": "film-duel", "ce-vssschedulesource": "vercel.json", "ce-vssexpression": "0 5 * * *",
  };
  const post = (headers: Record<string, string>) => daily.POST(new Request("http://localhost:3100/api/daily", { method: "POST", headers }));
  const filmThere = async () => (await getPool().query("select 1 from films where id = 1")).rowCount === 1;

  test("it may run for 5 minutes and answers no GET", () => {
    expect(daily.maxDuration).toBe(300);
    expect("GET" in daily).toBe(false);
  });

  test("without the scheduler's headers it gets 400 and runs nothing", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ ...scheduler, "ce-vssschedulename": "" })).status).toBe(400);
    expect(await filmThere()).toBe(true);
  });

  test("with them it runs the job", async () => {
    expect((await post(scheduler)).status).toBe(200);
    expect(await filmThere()).toBe(false); // film 1 is in nobody's library
  });
});
