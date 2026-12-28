import type { ApiError } from "@holiday-planner/shared";

/** Sends a change to the API at `path` (an address under /api), with `body` as JSON. Answers what the API answers, or its error. */
export async function send<T>(method: "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T | ApiError> {
  try {
    const response = await fetch(path, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await response.json()) as T | ApiError;
  } catch {
    // The web app or the API did not answer as expected: the general message.
    return { code: "unknown" };
  }
}
