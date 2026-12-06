import type { Me } from "@holiday-planner/shared";
import { apiUrl } from "./api-url.ts";

/**
 * The logged-in user according to the API, for a request's Cookie header: null when there is none
 * (no cookie, or the API does not know the session), "unavailable" when the API did not answer in
 * time or not as expected. Unavailable is not logged out: the session may be fine.
 */
export async function fetchCurrentUser(cookie: string | null): Promise<Me | null | "unavailable"> {
  if (!cookie) return null;
  try {
    const response = await fetch(new URL("/auth/me", apiUrl()), {
      headers: { cookie },
      cache: "no-store",
      // A page may wait twice: in the proxy and while rendering. A healthy answer takes milliseconds.
      signal: AbortSignal.timeout(3000),
    });
    if (response.status === 401) return null;
    return response.ok ? ((await response.json()) as Me) : "unavailable";
  } catch {
    return "unavailable";
  }
}
