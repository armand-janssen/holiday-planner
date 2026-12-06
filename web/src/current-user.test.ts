import { afterEach, expect, test, vi } from "vitest";
import { fetchCurrentUser } from "./current-user.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const me = { name: "Someone", isAdmin: false, language: null, colorMode: null, isochroneMaxMinutes: {} };

function apiAnswering(answer: () => Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

test("without a cookie there is no user, and the API is not asked", async () => {
  const fetchMock = apiAnswering(async () => Response.json(me));
  expect(await fetchCurrentUser(null)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("the user the API answers", async () => {
  apiAnswering(async () => Response.json(me));
  expect(await fetchCurrentUser("session=good")).toEqual(me);
});

test("no user when the API says the session is not known", async () => {
  apiAnswering(async () => Response.json({ code: "not_authenticated" }, { status: 401 }));
  expect(await fetchCurrentUser("session=ended")).toBeNull();
});

test.each([
  ["cannot be reached", () => Promise.reject(new TypeError("fetch failed"))],
  ["fails", async () => Response.json({ code: "internal_error" }, { status: 500 })],
  ["answers something that is not JSON", async () => new Response("<html>")],
])("unavailable, not logged out, when the API %s", async (_, answer) => {
  apiAnswering(answer);
  expect(await fetchCurrentUser("session=good")).toBe("unavailable");
});

test("unavailable when the API does not answer within the 3-second limit", async () => {
  // The limit's signal, given up at once instead of after 3 real seconds.
  const limit = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
  // An API that never answers: the request ends only when it is given up.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(
      (_, init) =>
        new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason))),
    ),
  );
  const answer = fetchCurrentUser("session=good");
  expect(timeout).toHaveBeenCalledExactlyOnceWith(3000);
  limit.abort(new DOMException("The operation timed out.", "TimeoutError"));
  expect(await answer).toBe("unavailable");
});
