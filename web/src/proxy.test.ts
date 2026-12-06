import { NextRequest } from "next/server";
import {
  getRedirectUrl,
  getRewrittenUrl,
  isRewrite,
  unstable_doesMiddlewareMatch,
} from "next/experimental/testing/server";
import { afterEach, expect, test, vi } from "vitest";
import { config, contentSecurityPolicy, proxy } from "./proxy.ts";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("a call to /api/... is forwarded to the API without the /api prefix", async () => {
  vi.stubEnv("API_URL", "http://api.test:3001");
  const response = await proxy(new NextRequest("http://web.test/api/trips/7?sort=name"));
  expect(getRewrittenUrl(response)).toBe("http://api.test:3001/trips/7?sort=name");
});

test("a path that looks like another host is still forwarded to the API", async () => {
  vi.stubEnv("API_URL", "http://api.test:3001");
  const response = await proxy(new NextRequest("http://web.test/api//other-host.test/x"));
  expect(getRewrittenUrl(response)).toBe("http://api.test:3001//other-host.test/x");
});

/**
 * The headers the API gets with a forwarded request. Next.js replaces the request's headers with
 * the ones the proxy lists in x-middleware-override-headers; without that list they pass unchanged.
 */
function forwardedHeaders(request: NextRequest, response: Response) {
  const overridden = response.headers.get("x-middleware-override-headers");
  if (overridden === null) return new Headers(request.headers);
  return new Headers(
    // The explicit tuple keeps the type check from depending on file order (a stale tsbuildinfo, #87).
    overridden.split(",").map((name): [string, string] => [name, response.headers.get(`x-middleware-request-${name}`) ?? ""]),
  );
}

const withForwardedFor = () =>
  new NextRequest("http://web.test/api/auth/login", {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.9", cookie: "session=good" },
  });

test("an X-Forwarded-For the visitor sent himself does not reach the API", async () => {
  vi.stubEnv("API_URL", "http://api.test:3001");
  const request = withForwardedFor();
  const forwarded = forwardedHeaders(request, await proxy(request));
  expect(forwarded.has("x-forwarded-for")).toBe(false);
  // The other headers still go along.
  expect(forwarded.get("cookie")).toBe("session=good");
});

test("behind a trusted reverse proxy, X-Forwarded-For reaches the API unchanged", async () => {
  vi.stubEnv("API_URL", "http://api.test:3001");
  vi.stubEnv("TRUST_PROXY", "true");
  const request = withForwardedFor();
  const forwarded = forwardedHeaders(request, await proxy(request));
  expect(forwarded.get("x-forwarded-for")).toBe("203.0.113.9");
  expect(forwarded.get("cookie")).toBe("session=good");
});

/** The proxy's answer to a page request, with the API answering the current-user question with `apiAnswer`. */
async function visit(path: string, cookie?: string, apiAnswer = () => Promise.resolve(Response.json({ code: "not_authenticated" }, { status: 401 }))) {
  vi.stubEnv("API_URL", "http://api.test:3001");
  const fetchMock = vi.fn<typeof fetch>(apiAnswer);
  vi.stubGlobal("fetch", fetchMock);
  const response = await proxy(
    new NextRequest(`http://web.test${path}`, { headers: cookie ? { cookie } : undefined }),
  );
  // Neither redirected nor forwarded: the page itself is served.
  const served = getRedirectUrl(response) === null && !isRewrite(response);
  const csp = response.headers.get("content-security-policy");
  return { redirect: getRedirectUrl(response), rewrite: getRewrittenUrl(response), served, fetchMock, csp, response };
}

const user = () =>
  Promise.resolve(Response.json({ name: "Someone", isAdmin: false, language: null, colorMode: null, theme: "default" }));

test("a visitor without a session cookie is sent to the login page", async () => {
  const { redirect, fetchMock } = await visit("/");
  expect(redirect).toBe("http://web.test/login");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a visitor whose session the API does not know is sent to the login page", async () => {
  const { redirect, fetchMock } = await visit("/trips/7?tab=map", "session=ended");
  expect(redirect).toBe("http://web.test/login");
  expect(String(fetchMock.mock.calls[0][0])).toBe("http://api.test:3001/auth/me");
  expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("cookie")).toBe("session=ended");
});

// The session may be fine: the login page would not help. The address stays, so loading it again tries again.
test.each([
  ["cannot be reached", () => Promise.reject(new TypeError("fetch failed"))],
  ["fails", () => Promise.resolve(Response.json({ code: "internal_error" }, { status: 500 }))],
])("a visitor with a session gets the unavailable page, not the login page, when the API %s", async (_, answer) => {
  const { redirect, rewrite } = await visit("/trips/7", "session=good", answer);
  expect(redirect).toBeNull();
  expect(rewrite).toBe("http://web.test/unavailable");
});

// Trying again there would only ever reload the message.
test("the unavailable page opened by its own address sends the visitor to the start page, without asking the API", async () => {
  const { redirect, fetchMock } = await visit("/unavailable?x=1", "session=good", user);
  expect(redirect).toBe("http://web.test/");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a visitor with a session gets the page", async () => {
  expect((await visit("/", "session=good", user)).served).toBe(true);
});

test("the login page needs no session", async () => {
  const { served, fetchMock } = await visit("/login");
  expect(served).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
});

// Its details are for admins (NFR-30); the public check is the API's /health, through /api/health.
test("the status page needs a session", async () => {
  expect((await visit("/status")).redirect).toBe("http://web.test/login");
});

test("an invitation page needs no session", async () => {
  const { served, fetchMock } = await visit("/invite/abc_-123");
  expect(served).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a page whose address only starts like a public page needs a session", async () => {
  for (const path of ["/status/extra", "/loginx", "/apix", "/invite", "/invite/abc/extra", "/invitex/abc"]) {
    expect((await visit(path)).redirect).toBe("http://web.test/login");
  }
});

test("the proxy runs for pages and API calls, but not for the app's own files", () => {
  const runsFor = (path: string) =>
    unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: path });
  for (const path of ["/", "/login", "/status", "/trips/7", "/api/auth/me", "/api/trips/7"]) {
    expect(runsFor(path), path).toBe(true);
  }
  for (const path of ["/favicon.ico", "/robots.txt", "/icon.png", "/_next/static/chunks/main.js", "/_next/image"]) {
    expect(runsFor(path), path).toBe(false);
  }
  // Only files at the top level are skipped: a page address that ends like a file still needs a session.
  for (const path of ["/trips/7.png", "/trips/favicon.ico", "/api/x.png"]) {
    expect(runsFor(path), path).toBe(true);
  }
});

const nonceOf = (csp: string | null) => /'nonce-([^']+)'/.exec(csp ?? "")?.[1];

test("every page gets a CSP with a nonce of its own, which Next.js and the layout find in the request", async () => {
  const first = await visit("/login");
  const second = await visit("/trips/7", "session=good", user);
  const unavailable = await visit("/trips/7", "session=good", () => Promise.reject(new TypeError("fetch failed")));
  for (const { csp, response } of [first, second, unavailable]) {
    const nonce = nonceOf(csp);
    expect(nonce).toMatch(/^[A-Za-z0-9+/=]{20,}$/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(response.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
    expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
  }
  expect(nonceOf(first.csp)).not.toBe(nonceOf(second.csp));
});

test("redirects and API calls get no page CSP", async () => {
  expect((await visit("/")).csp).toBeNull();
  vi.stubEnv("API_URL", "http://api.test:3001");
  expect((await proxy(new NextRequest("http://web.test/api/trips"))).headers.get("content-security-policy")).toBeNull();
});

test("the map's tile server may serve pictures, also with a {s} subdomain", () => {
  vi.stubEnv("TILE_URL", "http://localhost:3722/tiles/{z}/{x}/{y}.png");
  expect(contentSecurityPolicy("n")).toContain("img-src 'self' data: blob: http://localhost:3722;");
  vi.stubEnv("TILE_URL", "https://{s}.tile.example.org/{z}/{x}/{y}.png");
  expect(contentSecurityPolicy("n")).toContain("img-src 'self' data: blob: https://*.tile.example.org;");
});
