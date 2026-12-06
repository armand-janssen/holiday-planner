"use client";

import { Field, Input, Text } from "@chakra-ui/react";
import { COLOR_MODES, LANGUAGES, THEMES, type ApiError, type CurrentUser } from "@holiday-planner/shared";
import { useEffect, useState, type FormEvent } from "react";
import type { Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { Button } from "./button.tsx";
import { NativeSelect } from "./native-select.tsx";
import { FormStack } from "./layout.tsx";

/**
 * The user's own name, language, colour mode, theme and password. A value the API refuses shows its
 * message at that field. After saving the page is loaded afresh, so the new language, mode and
 * theme show everywhere.
 */
export function ProfileForm({
  user,
  messages,
  errors,
  saved,
}: {
  user: CurrentUser;
  messages: Messages["profile"];
  errors: Messages["errors"];
  /** The page was loaded by a save that succeeded. */
  saved: boolean;
}) {
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  // The address stops saying "saved", so a reload does not show the message again.
  useEffect(() => {
    if (saved) window.history.replaceState(null, "", window.location.pathname);
  }, [saved]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const currentPassword = form.get("currentPassword");
    const newPassword = form.get("newPassword");
    setBusy(true);
    setError(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch("/api/auth/me", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: form.get("name"),
          // Empty is "follow device", which the API stores as null.
          language: form.get("language") || null,
          colorMode: form.get("colorMode") || null,
          theme: form.get("theme"),
          ...(currentPassword || newPassword ? { currentPassword, newPassword } : {}),
        }),
      });
      if (response.ok) return loadPage("/profile?saved");
      failure = (await response.json()) as ApiError;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setError(failure);
    setBusy(false);
  }

  // The message for the field the API refused, when that field has one.
  const refusedMessage =
    error?.code === "validation_failed"
      ? (messages.invalid as Record<string, string | undefined>)[
          error.field === "currentPassword" && error.reason === "required"
            ? "currentPasswordRequired"
            : (error.field ?? "")
        ]
      : undefined;
  const fieldMessage = (field: string) => (error?.field === field ? refusedMessage : undefined);
  const generalMessage =
    error && !refusedMessage ? ((errors as Record<string, string>)[error.code] ?? errors.unknown) : null;

  // A theme has no "follow device": it is always one of the themes.
  const codes = { language: LANGUAGES, colorMode: COLOR_MODES, theme: THEMES };
  const select = (name: keyof typeof codes, label: string, options: Record<string, string>) => (
    <Field.Root>
      <Field.Label>{label}</Field.Label>
      <NativeSelect.Root>
        <NativeSelect.Field name={name} defaultValue={user[name] ?? ""}>
          {name !== "theme" && <option value="">{messages.followDevice}</option>}
          {codes[name].map((code) => (
            <option key={code} value={code}>
              {options[code]}
            </option>
          ))}
        </NativeSelect.Field>
        <NativeSelect.Indicator />
      </NativeSelect.Root>
    </Field.Root>
  );

  return (
    <form method="post" onSubmit={submit}>
      <FormStack>
        {saved && !error && <Text role="status">{messages.saved}</Text>}
        <Field.Root invalid={!!fieldMessage("name")}>
          <Field.Label>{messages.name}</Field.Label>
          <Input name="name" defaultValue={user.name} autoComplete="name" />
          <Field.ErrorText>{fieldMessage("name")}</Field.ErrorText>
        </Field.Root>
        {select("language", messages.language, messages.languages)}
        {select("colorMode", messages.colorMode, messages.colorModes)}
        {select("theme", messages.theme, messages.themes)}
        <Text color="fg.muted" textStyle="sm">
          {messages.passwordHint}
        </Text>
        <Field.Root invalid={!!fieldMessage("currentPassword")}>
          <Field.Label>{messages.currentPassword}</Field.Label>
          <Input name="currentPassword" type="password" autoComplete="current-password" />
          <Field.ErrorText>{fieldMessage("currentPassword")}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!fieldMessage("newPassword")}>
          <Field.Label>{messages.newPassword}</Field.Label>
          <Input name="newPassword" type="password" autoComplete="new-password" />
          <Field.ErrorText>{fieldMessage("newPassword")}</Field.ErrorText>
        </Field.Root>
        {generalMessage && (
          <Text role="alert" color="fg.error">
            {generalMessage}
          </Text>
        )}
        <Button type="submit" loading={busy} alignSelf="start">
          {messages.save}
        </Button>
      </FormStack>
    </form>
  );
}
