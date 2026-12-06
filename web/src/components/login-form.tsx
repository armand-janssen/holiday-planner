"use client";

import { Field, Input, Text } from "@chakra-ui/react";
import type { ApiError } from "@holiday-planner/shared";
import { useState, type FormEvent } from "react";
import type { Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { Button } from "./button.tsx";
import { FormStack } from "./layout.tsx";

/**
 * Username and password. A failed login shows the translated text for the API's error code.
 * After a login the page `next` (a path of this app, which the page decides) is loaded: the trip list by default.
 */
export function LoginForm({
  messages,
  errors,
  next = "/",
}: {
  messages: Messages["login"];
  errors: Messages["errors"];
  next?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    let code = "unknown";
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
      });
      if (response.ok) return loadPage(next);
      code = ((await response.json()) as ApiError).code;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setError((errors as Record<string, string>)[code] ?? errors.unknown);
    setBusy(false);
  }

  return (
    <form method="post" onSubmit={submit}>
      <FormStack>
        <Field.Root required>
          <Field.Label>{messages.username}</Field.Label>
          <Input name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" />
        </Field.Root>
        <Field.Root required>
          <Field.Label>{messages.password}</Field.Label>
          <Input name="password" type="password" autoComplete="current-password" />
        </Field.Root>
        {error && (
          <Text role="alert" color="fg.error">
            {error}
          </Text>
        )}
        <Button type="submit" loading={busy} alignSelf="start">
          {messages.submit}
        </Button>
      </FormStack>
    </form>
  );
}
