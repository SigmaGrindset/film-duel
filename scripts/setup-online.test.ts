import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { getPool } from "@/server/db";
import { emptyTables } from "@/server/test-helpers";
import { fake } from "./fake-services";

const SETTINGS = ["DATABASE_URL", "OWNER_EMAIL", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "TMDB_TOKEN"];
const me = process.env.OWNER_EMAIL!;
const libraryRows = async () => (await getPool().query("select count(*)::int n from library where owner_email = $1", [me])).rows[0].n as number;
const tmdbRequests = async () => ((await (await fetch(`${new URL(process.env.TMDB_URL!).origin}/count`)).json()) as { count: number }).count;

/** Runs the script as its own program, like Vercel does. The settings are the test ones, changed by `env`. */
async function run(env: Record<string, string | undefined>) {
  const full = { ...process.env, VERCEL_ENV: "production", ...env };
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, ["--import", "tsx", "scripts/setup-online.ts"], { env: full as NodeJS.ProcessEnv });
    return { code: 0, out: stdout + stderr };
  } catch (error) {
    const e = error as { code: number; stdout: string; stderr: string };
    return { code: e.code, out: e.stdout + e.stderr };
  }
}
const noValueShown = (out: string) => {
  for (const name of SETTINGS) expect(out).not.toContain(process.env[name]!);
};

beforeEach(async () => {
  await emptyTables();
  await fake({});
});
afterAll(() => getPool().end());

describe("not the live app", () => {
  test("with VERCEL_ENV preview nothing is touched", async () => {
    const { code, out } = await run({ VERCEL_ENV: "preview", DATABASE_URL: "", TMDB_TOKEN: "" });
    expect(code).toBe(0);
    expect(out.trim().split("\n")).toHaveLength(1);
    expect(await libraryRows()).toBe(0);
    expect(await tmdbRequests()).toBe(0);
  });
});

describe("the live app with settings missing", () => {
  test.each([["missing", undefined], ["empty", ""]])("all seven %s are named, and nothing is stored", async (_kind, value) => {
    const { code, out } = await run(Object.fromEntries(SETTINGS.map((name) => [name, value])));
    expect(code).toBe(1);
    for (const name of SETTINGS) expect(out).toContain(name);
    expect(await libraryRows()).toBe(0);
    expect(await tmdbRequests()).toBe(0);
  }, 30_000);

  test("only the one that is missing is named", async () => {
    const { code, out } = await run({ TMDB_TOKEN: "" });
    expect(code).toBe(1);
    expect(out).toContain("TMDB_TOKEN");
    for (const other of SETTINGS.filter((s) => s !== "TMDB_TOKEN")) expect(out).not.toContain(other);
    expect(await libraryRows()).toBe(0);
    noValueShown(out);
  }, 30_000);
});

describe("the live app with a badly pasted setting", () => {
  test.each([[" "], ["\n"], ["\r\n"], ["\t"]])("a value with %j around it stops the deploy before the database, and is named without its value", async (pad) => {
    const { code, out } = await run({ OWNER_EMAIL: `${pad}${me}${pad}` });
    expect(code).toBe(1);
    expect(out).toContain("OWNER_EMAIL");
    for (const other of SETTINGS.filter((s) => s !== "OWNER_EMAIL")) expect(out).not.toContain(other);
    expect(out).not.toContain(me);
    expect(await libraryRows()).toBe(0);
    expect(await tmdbRequests()).toBe(0);
  }, 30_000);

  test("all seven are named when all have a space, and nothing is stored", async () => {
    const { code, out } = await run(Object.fromEntries(SETTINGS.map((name) => [name, `${process.env[name]} `])));
    expect(code).toBe(1);
    for (const name of SETTINGS) expect(out).toContain(name);
    expect(await libraryRows()).toBe(0);
    expect(await tmdbRequests()).toBe(0);
    noValueShown(out);
  }, 30_000);

  test("a missing one and a badly pasted one are named in the same run", async () => {
    const { code, out } = await run({ TMDB_TOKEN: "", OWNER_EMAIL: `${me}\n` });
    expect(code).toBe(1);
    expect(out).toContain("TMDB_TOKEN");
    expect(out).toContain("OWNER_EMAIL");
    for (const other of SETTINGS.filter((s) => !["TMDB_TOKEN", "OWNER_EMAIL"].includes(s))) expect(out).not.toContain(other);
    expect(await libraryRows()).toBe(0);
  }, 30_000);
});

describe("the live app with all settings", () => {
  test("the films are in the owner's library, nothing secret is printed, and it ends", async () => {
    const { code, out } = await run({});
    expect(code).toBe(0);
    expect(out).toContain("Database ready");
    expect(await libraryRows()).toBe(210);
    noValueShown(out);
  }, 120_000);

  test("a film TMDB cannot find is printed and the setup still finishes", async () => {
    await fake({ missing: ["tt0050083"] });
    const { code, out } = await run({});
    expect(code).toBe(0);
    expect(out).toContain("12 Angry Men (1957)");
    expect(out).toContain("Database ready");
    expect(await libraryRows()).toBe(209);
  }, 120_000);
});
