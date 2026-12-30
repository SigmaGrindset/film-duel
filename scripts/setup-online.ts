import { getPool } from "@/server/db";
import { setupDb } from "./setup-db";

const NEEDED = ["DATABASE_URL", "OWNER_EMAIL", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "TMDB_TOKEN"];

/** Runs before the live app is built. Anything wrong here stops the deploy, so the old version stays online. */
async function main() {
  if (process.env.VERCEL_ENV !== "production") {
    return console.log("Not the live app, so the database stays as it is");
  }
  const missing = NEEDED.filter((name) => !process.env[name]?.trim());
  // A space or line break pasted around a value can't be seen in Vercel's settings, but it ends up in the address or the email.
  const padded = NEEDED.filter((name) => !missing.includes(name) && process.env[name] !== process.env[name]!.trim());
  const problems = [
    missing.length && `Missing in Vercel's settings: ${missing.join(", ")}`,
    padded.length && `Spaces or line breaks around the value in Vercel's settings: ${padded.join(", ")}`,
  ].filter(Boolean);
  if (problems.length) throw new Error(problems.join(". "));
  const { notFound } = await setupDb(process.env.OWNER_EMAIL!);
  if (notFound.length) console.log(`TMDB cannot find ${notFound.length} films:\n${notFound.join("\n")}`);
  await getPool().end();
  console.log("Database ready");
}

main().then(
  () => process.exit(0),
  (error: Error) => {
    console.error("Database setup failed.", error.message || error);
    process.exit(1);
  },
);
