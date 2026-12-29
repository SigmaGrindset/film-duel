import { readFileSync } from "node:fs";

export type Watched = { title: string; year: string; imdbId: string };

/** The 210 films in data/watched-films.csv. A title with a comma is in quotes, and "" inside quotes is one quote. */
export function readWatched(): Watched[] {
  const lines = readFileSync("data/watched-films.csv", "utf8").split(/\r?\n/).filter(Boolean);
  return lines.slice(1).map((line) => {
    const [, quoted, plain, year, imdbId] = line.match(/^(?:"((?:[^"]|"")*)"|([^,]*)),([^,]*),([^,]*)$/)!;
    return { title: quoted === undefined ? plain : quoted.replaceAll('""', '"'), year, imdbId };
  });
}
