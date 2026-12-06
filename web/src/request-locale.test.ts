import { afterEach, expect, test, vi } from "vitest";
import { requestLocale } from "./request-locale.ts";

// The request's headers exist only inside a running Next.js server.
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: "session=good", "accept-language": "nl-NL,nl;q=0.9" }),
}));

afterEach(() => vi.unstubAllGlobals());

const apiAnswering = (answer: () => Promise<Response>) => vi.stubGlobal("fetch", vi.fn<typeof fetch>(answer));

test("the user's own language comes before the browser's", async () => {
  apiAnswering(async () => Response.json({ name: "Someone", isAdmin: false, language: "en", colorMode: null }));
  expect(await requestLocale()).toBe("en");
});

test("the browser's language when the API cannot say who the visitor is", async () => {
  apiAnswering(() => Promise.reject(new TypeError("fetch failed")));
  expect(await requestLocale()).toBe("nl");
});
