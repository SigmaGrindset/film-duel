import type { Ranked } from "./types";

type Pair = [number, number];

const WINDOW = 200; // a pair is new when it did not meet within this many pairs
const FIRST_CHOICES = 8; // the first film comes from the films with the fewest duels
const CLOSE_CHOICES = 10; // the second film comes from the closest in score
const FAVOURITES = 0.7;
const FAVOURITES_OR_LIKED = 0.95;

const key = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/**
 * Chooses `count` pairs to duel. `recent` is the pairs already met, oldest first, and a pair counts as new when it is not
 * in the last 200 of `recent` followed by the pairs chosen here. All chance comes from `random`, and the inputs are not changed.
 *
 * Each pair rolls a group: both favourites (70%), a Liked film that is not a favourite against any film that is not Meh (25%),
 * or any two (5%). A group with no new pair left hands over to the next one down, and when no pair is new anywhere the pair
 * that met longest ago is used.
 */
export function nextPairs(ranked: Ranked[], recent: Pair[], count: number, random: () => number = Math.random): Pair[] {
  if (ranked.length < 2) return [];

  const lastMet = new Map<string, number>();
  let met = 0;
  const meet = (a: number, b: number) => lastMet.set(key(a, b), met++);
  for (const [a, b] of recent) meet(a, b);
  const isNew = (a: number, b: number) => {
    const at = lastMet.get(key(a, b));
    return at === undefined || met - at > WINDOW;
  };

  const duels = new Map(ranked.map((f) => [f.id, f.duels]));
  const favourites = ranked.filter((f) => f.favourite);
  const steps = [
    { firsts: favourites, seconds: favourites },
    { firsts: ranked.filter((f) => f.tap === "liked" && !f.favourite), seconds: ranked.filter((f) => f.tap !== "meh") },
    { firsts: ranked, seconds: ranked },
  ];

  /** The films by fewest duels, equal ones in random order. The first few are shuffled, so the pick among them is random too. */
  const firstCandidates = (pool: Ranked[]) => {
    const order = pool
      .map((film) => ({ film, chance: random() }))
      .sort((x, y) => duels.get(x.film.id)! - duels.get(y.film.id)! || x.chance - y.chance)
      .map((x) => x.film);
    const head = Math.min(FIRST_CHOICES, order.length);
    for (let i = head - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  };

  const opponentFor = (first: Ranked, pool: Ranked[]) => {
    const close = pool
      .filter((f) => f.id !== first.id && isNew(first.id, f.id))
      .map((film) => ({ film, gap: Math.abs(film.score - first.score), chance: random() }))
      .sort((x, y) => x.gap - y.gap || x.chance - y.chance)
      .slice(0, CLOSE_CHOICES);
    return close.length === 0 ? null : close[Math.floor(random() * close.length)].film;
  };

  const longestAgo = (): Pair => {
    let best: Pair[] = [];
    let bestAt = Infinity;
    for (let i = 0; i < ranked.length; i++) {
      for (let j = i + 1; j < ranked.length; j++) {
        const at = lastMet.get(key(ranked[i].id, ranked[j].id)) ?? -1;
        if (at < bestAt) [best, bestAt] = [[], at];
        if (at === bestAt) best.push([ranked[i].id, ranked[j].id]);
      }
    }
    return best[Math.floor(random() * best.length)];
  };

  const pairs: Pair[] = [];
  for (let n = 0; n < count; n++) {
    const roll = random();
    const start = roll < FAVOURITES ? 0 : roll < FAVOURITES_OR_LIKED ? 1 : 2;
    let pair: Pair | null = null;
    for (const { firsts, seconds } of steps.slice(start)) {
      for (const first of firstCandidates(firsts)) {
        const second = opponentFor(first, seconds);
        if (second) {
          pair = [first.id, second.id];
          break;
        }
      }
      if (pair) break;
    }
    pair ??= longestAgo();
    meet(pair[0], pair[1]);
    for (const id of pair) duels.set(id, duels.get(id)! + 1);
    pairs.push(random() < 0.5 ? pair : [pair[1], pair[0]]);
  }
  return pairs;
}
