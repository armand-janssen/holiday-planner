"use client";

import { Stack, Text } from "@chakra-ui/react";
import type { ApiError } from "@holiday-planner/shared";
import { useState } from "react";
import type { Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { Button } from "./button.tsx";

/**
 * The button that accepts the invitation `token` for the logged-in user, and then opens the trip.
 * When the session has ended meanwhile, the invitation page loads again.
 */
export function InviteJoin({ token, label, errors }: { token: string; label: string; errors: Messages["errors"] }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join() {
    setBusy(true);
    setError(null);
    let code = "unknown";
    try {
      const response = await fetch(`/api/invites/${encodeURIComponent(token)}/accept`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (response.ok) return loadPage(`/trips/${((await response.json()) as { tripId: string }).tripId}`);
      code = ((await response.json()) as ApiError).code;
      // The session ended since the page was loaded: the API took this for a sign-up without its
      // fields. The page again, now with the forms to log in or sign up.
      if (code === "validation_failed") return loadPage(`/invite/${encodeURIComponent(token)}`);
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setError((errors as Record<string, string>)[code] ?? errors.unknown);
    setBusy(false);
  }

  return (
    <Stack gap="2" align="start">
      <Button loading={busy} onClick={join}>
        {label}
      </Button>
      {error && (
        <Text role="alert" color="fg.error">
          {error}
        </Text>
      )}
    </Stack>
  );
}
