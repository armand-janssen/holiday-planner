"use client";

import type { ApiError } from "@holiday-planner/shared";
import { useState } from "react";
import type { Messages } from "./messages.ts";
import { loadPage } from "./navigate.ts";

/**
 * Removes what is at `path` (an address under /api) from its own page, and then loads the page
 * `next`. `failed` is why that did not work, as the message to show, until `clearFailed`.
 */
export function useRemoval(path: string, next: string, errors: Messages["errors"]) {
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    setFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(path, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
      });
      // Not found: someone removed it already, which is what was asked for.
      if (response.ok || response.status === 404) return loadPage(next);
      failure = (await response.json()) as ApiError;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setFailed((errors as Record<string, string>)[failure.code] ?? errors.unknown);
    setBusy(false);
  }

  return { busy, failed, remove, clearFailed: () => setFailed(null) };
}
