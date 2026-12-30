/** Words that give the story away or praise the film. A sentence with one is never shown. Add new ones here. */
export const HINTS = [/\btwist(s|ed|ing)?\b/i, /\bsecret(s|ly)?\b/i, /\bshock(s|ed|ing|ingly)?\b/i, /\bunexpected(ly)?\b/i, /\bsurpris(e|es|ed|ing|ingly)\b/i,
  /\bending\b/i, /\btruths?\b/i, /\breveal(s|ed|ing)?\b/i, /\brevelations?\b/i, /\bturns? out\b/i, /\b(discover|realize|realise|learn|find out)s? that\b/i, /\bfinds out that\b/i,
  /\b(not|nothing|isn't|aren't)\b.{0,20}\bseems?\b/i, /\bmasterpiece\b/i, /\baward\b/i, /\bacclaimed\b/i, /\bunforgettable\b/i, /\bmind-bending\b/i];

const MAX_TWO = 240;
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
// A title or "vs.", or a single letter (also the last one of "U.S."), ends in a full stop without ending the sentence.
const NOT_AN_END = /(?:^|[^\p{L}])(?:(?:Dr|Mr|Mrs|Ms|St|Jr|Sr|vs)|\p{L})\.$/iu;

function split(text: string): string[] {
  const joined: string[] = [];
  let carry = "";
  for (const { segment } of sentences.segment(text)) {
    carry += segment;
    if (NOT_AN_END.test(carry.trim())) continue;
    joined.push(carry.trim());
    carry = "";
  }
  if (carry.trim()) joined.push(carry.trim());
  return joined.filter(Boolean);
}

/**
 * The first two sentences of TMDB's description, or only the first if both together run past 240 characters.
 * A sentence with a hint or praise word is dropped. If the first is dropped there is no premise. Never rewritten.
 */
export function premise(overview: string): string | null {
  const [first, second] = split(overview);
  if (!first || HINTS.some((hint) => hint.test(first))) return null;
  if (!second || HINTS.some((hint) => hint.test(second)) || first.length + 1 + second.length > MAX_TWO) return first;
  return `${first} ${second}`;
}
