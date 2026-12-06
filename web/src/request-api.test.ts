import { afterEach, expect, test, vi } from "vitest";
import { requestFromApi } from "./request-api.ts";

// The request's headers exist only inside a running Next.js server.
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: "session=abc" }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function apiAnswering(answer: () => Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

test("asks the API at API_URL with the visitor's cookie and gives what it answers", async () => {
  vi.stubEnv("API_URL", "http://api.test:3001");
  const fetchMock = apiAnswering(async () => Response.json([{ id: "7" }]));
  expect(await requestFromApi("/trips")).toEqual({ data: [{ id: "7" }] });
  const [url, init] = fetchMock.mock.calls[0];
  expect(String(url)).toBe("http://api.test:3001/trips");
  expect(new Headers(init?.headers).get("cookie")).toBe("session=abc");
});

test("what the API does not have is not found", async () => {
  apiAnswering(async () => Response.json({ code: "not_found" }, { status: 404 }));
  expect(await requestFromApi("/trips/7")).toEqual({ error: "not_found" });
});

test("a refusal is not 'not found' and not unavailable: the page says why", async () => {
  apiAnswering(async () => Response.json({ code: "forbidden" }, { status: 403 }));
  expect(await requestFromApi("/users")).toEqual({ error: "unknown" });
  apiAnswering(async () => Response.json({ code: "not_authenticated" }, { status: 401 }));
  expect(await requestFromApi("/trips/7")).toEqual({ error: "unknown" });
});

test("an API that fails, does not answer, answers too slowly or answers nonsense is unavailable, not a refusal", async () => {
  apiAnswering(async () => Response.json({ code: "internal_error" }, { status: 500 }));
  expect(await requestFromApi("/trips/7")).toEqual({ error: "unavailable" });
  apiAnswering(async () => new Response("Bad Gateway", { status: 502 }));
  expect(await requestFromApi("/trips/7")).toEqual({ error: "unavailable" });
  apiAnswering(() => Promise.reject(new TypeError("fetch failed")));
  expect(await requestFromApi("/trips/7")).toEqual({ error: "unavailable" });
  apiAnswering(() => Promise.reject(new DOMException("timed out", "TimeoutError")));
  expect(await requestFromApi("/trips/7")).toEqual({ error: "unavailable" });
  apiAnswering(async () => new Response("<html>", { status: 200 }));
  expect(await requestFromApi("/trips/7")).toEqual({ error: "unavailable" });
});
