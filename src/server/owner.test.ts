import { describe, expect, test, vi } from "vitest";

const events: string[] = [];
vi.mock("./auth", () => ({
  getAuth: () => {
    events.push("database");
    return { api: { getSession: async () => ({ headers: new Headers(), response: null }) } };
  },
}));

import { asOwner } from "./owner";

describe("asOwner", () => {
  test("reads the request before it touches the database, so Next builds the route as dynamic", async () => {
    events.length = 0;
    const request = {
      get headers() {
        events.push("request");
        return new Headers();
      },
    } as Request;
    const response = await asOwner(request, async () => ({ status: 200 }));
    expect(events.indexOf("request")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("request")).toBeLessThan(events.indexOf("database"));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
});
