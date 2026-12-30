import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { defineConfig } from "vitest/config";

Object.assign(process.env, parseEnv(readFileSync(".env.test", "utf8")));

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // All tests share one database and one fake server, so files run one after another. Some set up all 210 films, which takes a busy computer a while.
  test: { include: ["{src,scripts}/**/*.test.ts"], globalSetup: "./vitest.setup-db.ts", fileParallelism: false, testTimeout: 30_000 },
});
