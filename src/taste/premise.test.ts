import { describe, expect, test } from "vitest";
import { HINTS, premise } from "./premise";

test.each([
  ["A retired detective goes home. He takes one last case. It goes wrong.", "A retired detective goes home. He takes one last case."],
  ["Dr. Reed moves to a small town. She opens a clinic.", "Dr. Reed moves to a small town. She opens a clinic."],
  ["A man takes a job at a hotel. A shocking secret waits there.", "A man takes a job at a hotel."],
  ["A quiet town hides a shocking twist. A man arrives.", null],
  ["A farmer spends his days mending fences.", "A farmer spends his days mending fences."],
  ["A woman discovers that her husband is not who he says. She runs.", null],
  ["In this award-winning masterpiece, a boy finds a dog.", null],
  ["", null],
])("%s", (overview, shown) => expect(premise(overview)).toBe(shown));

describe("sentence pieces", () => {
  test("only the first sentence when two run past 240 characters", () => {
    const first = `${"A".repeat(149)}.`;
    const second = `${"B".repeat(149)}.`;
    expect(premise(`${first} ${second}`)).toBe(first);
  });

  test("two sentences that just fit are both shown", () => {
    const first = `${"A".repeat(118)}.`;
    const second = `${"B".repeat(119)}.`;
    expect(first.length + 1 + second.length).toBe(240);
    expect(premise(`${first} ${second}`)).toBe(`${first} ${second}`);
  });

  test.each(["Dr.", "Mr.", "Mrs.", "Ms.", "St.", "Jr.", "Sr.", "vs."])("%s does not end a sentence", (abbreviation) => {
    const text = `A man named ${abbreviation} Brown arrives. He stays.`;
    expect(premise(text)).toBe(text);
  });

  test("a single initial, even the last letter of U.S., does not end a sentence", () => {
    expect(premise("J. K. Smith leaves. He returns.")).toBe("J. K. Smith leaves. He returns.");
    expect(premise("A spy leaves the U.S. Now he hides. He waits. He sleeps.")).toBe("A spy leaves the U.S. Now he hides. He waits.");
  });

  test("a hint in a joined piece drops the whole sentence", () => {
    expect(premise("Dr. Reed hides a secret. She waits.")).toBeNull();
  });

  test("extra spaces and line breaks around sentences are tidied", () => {
    expect(premise("  A man leaves.\n\n He returns.  ")).toBe("A man leaves. He returns.");
  });

  test("only blanks gives nothing", () => expect(premise("  \n ")).toBeNull());
});

describe("hint words", () => {
  test.each([
    "A twist.", "Twisted fate.", "It hides secrets.", "He is shocked.", "An unexpected guest.", "A surprising turn.", "The ending is near.",
    "The truth hurts.", "He will reveal all.", "A revelation.", "It turns out well.", "He learns that she lies.", "She finds out that it is true.",
    "Nothing is what it seems.", "A masterpiece.", "An award winner.", "Acclaimed by all.", "An unforgettable trip.", "A mind-bending trip.",
  ])("%s is dropped", (sentence) => expect(premise(sentence)).toBeNull());

  test("a hint inside a longer word does not count", () => {
    for (const sentence of ["A secretariat opens.", "He is spending the weekend.", "Truthful Tom arrives."]) expect(premise(sentence)).toBe(sentence);
  });

  test("hints are matched in any case", () => expect(premise("A SECRET.")).toBeNull());

  test("the list can be extended in one place", () => expect(HINTS.length).toBeGreaterThan(10));
});
