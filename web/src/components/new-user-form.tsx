"use client";

import { Field, Input, Text } from "@chakra-ui/react";
import type { ApiError, User } from "@holiday-planner/shared";
import { useState, type FormEvent } from "react";
import type { Messages } from "../messages.ts";
import { Button } from "./button.tsx";
import { FormStack } from "./layout.tsx";

export type Texts = { messages: Messages["users"]; errors: Messages["errors"] };

/** Sends a new user or a change to the API. Answers what the API answers (the user as it has it now), or the API's error. */
export async function send<T = User>(method: "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T | ApiError> {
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

/** The message for a refused field when that field has one, otherwise the one for the error's code. */
export function messageFor(error: ApiError, { messages, errors }: Texts) {
  const field = error.code === "username_taken" ? "username" : error.field;
  const atField =
    error.code === "username_taken"
      ? errors.username_taken
      : error.code === "validation_failed"
        ? (messages.invalid as Record<string, string | undefined>)[field ?? ""]
        : undefined;
  return atField
    ? { field, text: atField }
    : { field: undefined, text: (errors as Record<string, string>)[error.code] ?? errors.unknown };
}

/**
 * Username, name and password of a new user, sent to `path`: an admin's new user, or (with
 * `ownAccount`) someone's own account, which a password manager may save. `onCreated` gets the
 * API's answer; a refusal shows at its field.
 */
export function NewUserForm<T = User>({
  path,
  submit: submitLabel,
  ownAccount = false,
  onCreated,
  ...texts
}: { path: string; submit: string; ownAccount?: boolean; onCreated: (answer: T) => void } & Texts) {
  const { messages } = texts;
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError(null);
    const answer = await send<T>("POST", path, Object.fromEntries(new FormData(form)));
    setBusy(false);
    if (typeof answer === "object" && answer !== null && "code" in answer) return setError(answer);
    form.reset();
    onCreated(answer as T);
  }

  const refusal = error && messageFor(error, texts);
  const field = (name: "username" | "name" | "password", props: Partial<Parameters<typeof Input>[0]>) => (
    <Field.Root invalid={refusal?.field === name}>
      <Field.Label>{messages[name]}</Field.Label>
      <Input name={name} {...props} />
      <Field.ErrorText>{refusal?.field === name && refusal.text}</Field.ErrorText>
    </Field.Root>
  );
  return (
    <form method="post" onSubmit={submit}>
      <FormStack>
        {field("username", { autoComplete: ownAccount ? "username" : "off", autoCapitalize: "none", autoCorrect: "off" })}
        {field("name", { autoComplete: ownAccount ? "name" : "off" })}
        {field("password", { type: "password", autoComplete: "new-password" })}
        {refusal && !refusal.field && (
          <Text role="alert" color="fg.error">
            {refusal.text}
          </Text>
        )}
        <Button type="submit" loading={busy} alignSelf="start">
          {submitLabel}
        </Button>
      </FormStack>
    </form>
  );
}
