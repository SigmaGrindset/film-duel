import { expect, test } from "vitest";
import { readWatched } from "./watched-films";

test("all 210 films are read, and a title with a comma keeps it", () => {
  const films = readWatched();
  expect(films).toHaveLength(210);
  expect(films).toContainEqual({ title: "Paris, Texas", year: "1984", imdbId: "tt0087884" });
  expect(films[0]).toEqual({ title: "12 Angry Men", year: "1957", imdbId: "tt0050083" });
  expect(films.every((f) => /^tt\d+$/.test(f.imdbId))).toBe(true);
});
