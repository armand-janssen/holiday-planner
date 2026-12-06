"use client";

import type { ApiError } from "@holiday-planner/shared";
import { useEffect, useState } from "react";

/**
 * What the API answers to a GET of `path` (an address under /api), fetched by the browser once
 * the page is there and again whenever `key` changes: `key` is everything the answer is made
 * from. Null until the answer for this key is there; the API's own refusal or failure as its
 * error, with its code; "failed" when nothing answered, or not in time.
 */
export function useFetched<T>(path: string, key: string): T | ApiError | "failed" | null {
  const [fetched, setFetched] = useState<{ key: string; answer: T | ApiError | "failed" } | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      try {
        const response = await fetch(path, { signal: stop.signal });
        if (response.ok) return setFetched({ key, answer: (await response.json()) as T });
        // The API's own refusal or failure comes with its code. An error answer without one is the
        // web app's: when the API does not answer it, or not in time, Next answers 500 with plain text.
        const code = ((await response.json().catch(() => null)) as Partial<ApiError> | null)?.code;
        if (typeof code === "string") return setFetched({ key, answer: { code } });
        if (stop.signal.aborted) return;
      } catch {
        // What it was fetched for changed in the meantime: the new answer is on its way.
        if (stop.signal.aborted) return;
      }
      // Nothing answered, or not in time.
      setFetched({ key, answer: "failed" });
    })();
    return () => stop.abort();
  }, [path, key]);

  return fetched?.key === key ? fetched.answer : null;
}
