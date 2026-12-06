import { NextResponse, type NextRequest } from "next/server";
import { apiUrl } from "./api-url.ts";
import { fetchCurrentUser } from "./current-user.ts";
import { tileUrl } from "./tile-url.ts";

/**
 * The Content-Security-Policy of a page. Next.js puts the nonce on its own scripts, and 'strict-dynamic'
 * lets them load the rest. Styles stay inline: Emotion (Chakra) and Leaflet set them. The map's tiles
 * come from the tile server's origin ({s} becomes a wildcard). `next dev` needs eval.
 */
export function contentSecurityPolicy(nonce: string) {
  const tiles = /^https?:\/\/[^/]+/.exec(tileUrl())?.[0].replace("{s}", "*") ?? "";
  const evalInDev = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${evalInDev}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${tiles}`.trim(),
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/**
 * Serves the page (or `rewriteTo`) with a fresh nonce: in the CSP the browser gets, and in the request
 * headers, where Next.js finds it for its scripts and the layout as x-nonce.
 */
function withPolicy(request: NextRequest, rewriteTo?: URL) {
  const nonce = btoa(crypto.randomUUID());
  const policy = contentSecurityPolicy(nonce);
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);
  const response = rewriteTo
    ? NextResponse.rewrite(rewriteTo, { request: { headers } })
    : NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  return response;
}

// Every other page needs a session. The API guards its own endpoints.
const publicPages = ["/login"];
// An invitation page: one token, and nothing after it.
const invitePage = /^\/invite\/[^/]+$/;

/**
 * Forwards /api/... to the API, so the browser only ever talks to the web app's origin,
 * sends visitors without a session to the login page, and shows the unavailable page when the API cannot say.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    // Set path and query on the API's own URL: resolving them as a relative reference
    // would let a path like /api//other-host/x choose the host.
    const target = new URL(apiUrl());
    target.pathname = pathname.replace(/^\/api/, "");
    target.search = request.nextUrl.search;
    // The API counts failed logins per address from this header. Next.js fills it with the
    // visitor's address only when it is missing, so one the visitor sent himself is removed,
    // unless a trusted reverse proxy in front of this app sets it. The API then sees this app's
    // own address for everyone.
    if (process.env.TRUST_PROXY === "true") return NextResponse.rewrite(target);
    const headers = new Headers(request.headers);
    headers.delete("x-forwarded-for");
    return NextResponse.rewrite(target, { request: { headers } });
  }
  if (publicPages.includes(pathname) || invitePage.test(pathname)) return withPolicy(request);
  // Only ever shown in place of another address (below); opened by its own, trying again would never leave it.
  // The proxy does not run again for its own rewrite, so this never meets the visitor it rewrote.
  if (pathname === "/unavailable") {
    const start = request.nextUrl.clone();
    start.pathname = "/";
    start.search = "";
    return NextResponse.redirect(start);
  }
  // shortcut: the layout asks the API for the user a second time, pass it on from here when page loads get slow.
  const user = await fetchCurrentUser(request.headers.get("cookie"));
  // Not the login page: the session may be fine. The address stays, so loading it again tries again.
  if (user === "unavailable") {
    const unavailable = request.nextUrl.clone();
    unavailable.pathname = "/unavailable";
    unavailable.search = "";
    return withPolicy(request, unavailable);
  }
  if (user) return withPolicy(request);
  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.search = "";
  return NextResponse.redirect(login);
}

// Everything except the files of Next.js itself and the files at the top level (favicon.ico,
// robots.txt, an icon). Deeper addresses that end like a file are pages and still need a session.
export const config = {
  matcher: "/((?!_next/static|_next/image|[^/]+\\.(?:ico|png|svg|jpg|jpeg|gif|webp|txt|xml|webmanifest)$).*)",
};
