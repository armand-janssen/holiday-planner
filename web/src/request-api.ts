import { headers } from "next/headers";
import { apiUrl } from "./api-url.ts";

/** Why a GET gave nothing: see `requestFromApi`. */
export type RequestError = "not_found" | "unknown" | "unavailable";

/**
 * What the API answers to a GET of `path` for the visitor of the request being rendered. When
 * it gives nothing, the error says which message fits: `not_found` only when the API says so
 * (404), `unavailable` when the API is busy or down (failing, not reachable, too slow, answering
 * nonsense), `unknown` for any other refusal.
 */
export async function requestFromApi<T>(path: string): Promise<{ data: T } | { error: RequestError }> {
  try {
    const response = await fetch(new URL(path, apiUrl()), {
      headers: { cookie: (await headers()).get("cookie") ?? "" },
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (response.ok) return { data: (await response.json()) as T };
    if (response.status >= 500) return { error: "unavailable" };
    return { error: response.status === 404 ? "not_found" : "unknown" };
  } catch {
    return { error: "unavailable" };
  }
}
