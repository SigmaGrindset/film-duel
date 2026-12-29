import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { parseEnv } from "node:util";
import { startFakeServices } from "./fake-services";
import { startLocalDb } from "./local-db";

const APP = "http://localhost:3100";
const DOOR_PORT = 3101;

/**
 * Runs the app on this computer with a throwaway database and the 210 films. The page on port 3101 stands in for Google:
 * it logs you in as the made-up owner and sends you to the app. It's a separate program, so the app has no such door.
 * With a TMDB_TOKEN in .env.local (the only value taken from it) the real TMDB and IMDb are used, otherwise fake ones.
 */
async function main() {
  Object.assign(process.env, parseEnv(readFileSync(".env.test", "utf8")), { DB_POOL_MAX: "3" });
  const token = existsSync(".env.local") ? parseEnv(readFileSync(".env.local", "utf8")).TMDB_TOKEN : undefined;
  if (token) {
    process.env.TMDB_TOKEN = token;
    delete process.env.TMDB_URL; // the real addresses are the defaults
    delete process.env.IMDB_RATINGS_URL;
    console.log("Using the real TMDB and IMDb");
  } else {
    await startFakeServices(Number(new URL(process.env.TMDB_URL!).port));
    console.log("Using fake films: put a TMDB_TOKEN in .env.local to use the real TMDB and IMDb");
  }
  process.env.DATABASE_URL = (await startLocalDb(5435)).url;

  const { setupDb } = await import("./setup-db");
  const { loginCookies } = await import("../e2e/login");
  const owner = process.env.OWNER_EMAIL!;
  const { notFound } = await setupDb(owner);
  if (notFound.length > 0) console.log(`TMDB cannot find: ${notFound.join(", ")}`);

  const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3100"], { stdio: "inherit" });
  app.on("exit", (code) => process.exit(code ?? 0));
  process.on("exit", () => app.kill());

  const door = createServer(async (request, response) => {
    if (request.url !== "/") return response.writeHead(404).end();
    const cookies = await loginCookies(owner);
    response.setHeader("set-cookie", cookies.map((c) => `${c.name}=${c.value}; Path=/; HttpOnly; SameSite=Lax`));
    response.writeHead(302, { location: APP }).end();
  });
  door.listen(DOOR_PORT, "127.0.0.1", () => console.log(`Open http://localhost:${DOOR_PORT} to try the app`));
}

void main();
