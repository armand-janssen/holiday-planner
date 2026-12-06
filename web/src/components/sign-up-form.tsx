"use client";

import type { Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { NewUserForm } from "./new-user-form.tsx";

/**
 * Creating an account on the invitation `token`: the same fields and messages as an admin's new
 * user. The API logs the new user in and adds them to the trip, which then opens.
 */
export function SignUpForm({
  token,
  label,
  messages,
  errors,
}: {
  token: string;
  label: string;
  messages: Messages["users"];
  errors: Messages["errors"];
}) {
  return (
    <NewUserForm<{ tripId: string }>
      path={`/api/invites/${encodeURIComponent(token)}/accept`}
      submit={label}
      ownAccount
      onCreated={({ tripId }) => loadPage(`/trips/${tripId}`)}
      messages={messages}
      errors={errors}
    />
  );
}
