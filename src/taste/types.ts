export type Tap = "meh" | "liked" | "loved";
export type Sorted = { id: number; tap: Tap }; // id is always the TMDB id
export type Duel = { a: number; b: number; winner: "a" | "b" | "draw" };
export type Ranked = Sorted & { score: number; duels: number; favourite: boolean };
