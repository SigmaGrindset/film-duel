import type { Duel, Ranked, Sorted } from "./types";

const START = { loved: 1600, liked: 1400, meh: 1200 };
const BIG_STEP = 48; // for a film's first 10 duels
const SMALL_STEP = 24;
const EARLY_DUELS = 10;

const expected = (own: number, other: number) => 1 / (1 + 10 ** ((other - own) / 400));

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((x, y) => x - y);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Every sorted film, best first, from its tap and the duels (oldest first). Duels with a film that is not in `sorted` are ignored. */
export function rank(sorted: Sorted[], duels: Duel[]): Ranked[] {
  const films = new Map(sorted.map((s) => [s.id, { ...s, score: START[s.tap], duels: 0 }]));
  for (const duel of duels) {
    const a = films.get(duel.a);
    const b = films.get(duel.b);
    if (!a || !b) continue;
    const resultA = duel.winner === "a" ? 1 : duel.winner === "b" ? 0 : 0.5;
    const stepA = a.duels < EARLY_DUELS ? BIG_STEP : SMALL_STEP;
    const stepB = b.duels < EARLY_DUELS ? BIG_STEP : SMALL_STEP;
    const [scoreA, scoreB] = [a.score, b.score];
    a.score = scoreA + stepA * (resultA - expected(scoreA, scoreB));
    b.score = scoreB + stepB * (1 - resultA - expected(scoreB, scoreA));
    a.duels++;
    b.duels++;
  }
  const all = [...films.values()];
  const middleLiked = median(all.filter((f) => f.tap === "liked").map((f) => f.score));
  const middleLoved = median(all.filter((f) => f.tap === "loved").map((f) => f.score));
  return all
    .map((f) => ({
      ...f,
      favourite:
        (f.tap === "loved" && (middleLiked === null || f.score >= middleLiked)) ||
        (f.tap === "liked" && middleLoved !== null && f.score > middleLoved),
    }))
    .sort((x, y) => y.score - x.score || x.id - y.id);
}
