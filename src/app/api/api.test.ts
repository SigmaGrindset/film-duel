import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { getAuth } from "@/server/auth";
import { getPool } from "@/server/db";
import { saveBriefs } from "@/server/films";
import { place } from "@/server/library";
import { ownerEmail } from "@/server/owner";
import { emptyTables, film } from "@/server/test-helpers";
import { loginCookies } from "../../../e2e/login";
import * as library from "./library/[filmId]/route";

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
  expect(await ownerEmail(new Headers({ cookie }))).toBe(me);
  const reply = await put(cookie, loved);
  expect(reply.status).toBe(204);
  expect(reply.headers.get("set-cookie")).toContain(`Max-Age=${90 * 24 * 60 * 60}`);

  await getPool().query(`update session set "expiresAt" = now() + interval '88 days' where token = $1`, [token]);
  const refused = await put(cookie, "{");
  expect(refused.status).toBe(400);
  expect(refused.headers.get("set-cookie")).toContain(`Max-Age=${90 * 24 * 60 * 60}`);
});
