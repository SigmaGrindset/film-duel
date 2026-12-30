import { describe, expect, test } from "vitest";
import { createChanges, type Changeable } from "./film-changes";
import { createSaveQueue } from "./save-queue";

type Row = Changeable & { tap: string };
const row = (id: number, tap = "liked"): Row => ({ card: { id }, gone: null, premiseHidden: false, notSaved: false, tap });
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function screen(items: Row[]) {
  const state = { items };
  return { state, hold: { items: () => state.items, setItems: (next: Row[]) => void (state.items = next) } };
}

describe("fields the server holds", () => {
  test("a failed save puts back a field the caller named, and says so", async () => {
    const { state, hold } = screen([row(1)]);
    const changes = createChanges<Row>(createSaveQueue(() => {}), hold, { fields: ["gone", "tap"] });
    changes.change(1, { tap: "loved" }, () => Promise.reject(new Error("no")));
    expect(state.items[0].tap).toBe("loved");
    await settled();
    expect(state.items[0]).toMatchObject({ tap: "liked", notSaved: true });
  });

  test("a save that works makes the new value the one to go back to", async () => {
    const { state, hold } = screen([row(1)]);
    const changes = createChanges<Row>(createSaveQueue(() => {}), hold, { fields: ["gone", "tap"] });
    changes.change(1, { tap: "loved" }, () => Promise.resolve());
    await settled();
    changes.change(1, { tap: "meh" }, () => Promise.reject(new Error("no")));
    await settled();
    expect(state.items[0]).toMatchObject({ tap: "loved", notSaved: true });
  });

  test("a tap that fails and is undone before the failure is known leaves no message", async () => {
    const { state, hold } = screen([row(1)]);
    const changes = createChanges<Row>(createSaveQueue(() => {}), hold, { fields: ["gone", "tap"] });
    changes.change(1, { tap: "loved" }, () => Promise.reject(new Error("no")));
    changes.change(1, { tap: "liked" }, () => Promise.resolve());
    await settled();
    expect(state.items[0]).toMatchObject({ tap: "liked", notSaved: false });
  });

  test("without the option only gone and premiseHidden are held, as before", async () => {
    const { state, hold } = screen([row(1)]);
    const changes = createChanges<Row>(createSaveQueue(() => {}), hold);
    changes.change(1, { gone: "Gone" }, () => Promise.reject(new Error("no")));
    await settled();
    expect(state.items[0]).toMatchObject({ gone: null, notSaved: true });
  });
});
