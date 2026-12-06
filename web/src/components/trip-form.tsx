"use client";

import { Field, Flex, Input, Text } from "@chakra-ui/react";
import { TRAVEL_MODES, followEnd, type ApiError, type Trip } from "@holiday-planner/shared";
import { useState, type FormEvent } from "react";
import type { Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { Button } from "./button.tsx";
import { NativeSelect } from "./native-select.tsx";
import { FormRow, FormStack } from "./layout.tsx";

/**
 * A new trip, or with `trip` a change of that one. A value the API refuses shows its message at
 * that field. A chosen start date moves an empty or earlier end date to it. After saving, the
 * trip's page is loaded afresh.
 */
export function TripForm({
  trip,
  messages,
  errors,
  onCancel,
}: {
  trip?: Trip;
  messages: Messages["trips"];
  errors: Messages["errors"];
  /** Adds a cancel button that calls this. */
  onCancel?: () => void;
}) {
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  // The end date offers no day before the start date.
  const [start, setStart] = useState(trip?.startDate ?? "");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)));
    setBusy(true);
    setError(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(trip ? `/api/trips/${trip.id}` : "/api/trips", {
        method: trip ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      const answer = (await response.json()) as Trip | ApiError;
      // A changed trip afresh at the address as it is, so the tab that is open stays open.
      if (response.ok) return loadPage(trip ? window.location.pathname + window.location.search : `/trips/${(answer as Trip).id}`);
      failure = answer as ApiError;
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
          error.field === "endDate" && error.reason === "before_start" ? "endDateBeforeStart" : (error.field ?? "")
        ]
      : undefined;
  const fieldMessage = (field: string) => (error?.field === field ? refusedMessage : undefined);
  const generalMessage =
    error && !refusedMessage ? ((errors as Record<string, string>)[error.code] ?? errors.unknown) : null;

  const input = (name: "name" | "startDate" | "endDate", props: Partial<Parameters<typeof Input>[0]>) => (
    <Field.Root invalid={!!fieldMessage(name)}>
      <Field.Label>{messages[name]}</Field.Label>
      <Input name={name} defaultValue={trip?.[name]} {...props} />
      <Field.ErrorText>{fieldMessage(name)}</Field.ErrorText>
    </Field.Root>
  );

  return (
    // Without the browser's own check: a date outside the fields' limits gets the API's message.
    <form method="post" noValidate onSubmit={submit}>
      <FormStack wide>
        {input("name", { autoComplete: "off" })}
        <FormRow>
          {input("startDate", {
            type: "date",
            onChange: (event) => {
              // The end field as it is on the screen: also what was typed before the page was ready.
              const end = event.currentTarget.form?.elements.namedItem("endDate") as HTMLInputElement;
              end.value = followEnd(event.currentTarget.value, end.value, 0);
              setStart(event.currentTarget.value);
            },
          })}
          {input("endDate", { type: "date", min: start || undefined })}
          <Field.Root invalid={!!fieldMessage("travelMode")}>
            <Field.Label>{messages.travelMode}</Field.Label>
            <NativeSelect.Root>
              <NativeSelect.Field name="travelMode" defaultValue={trip?.travelMode}>
                {TRAVEL_MODES.map((code) => (
                  <option key={code} value={code}>
                    {messages.travelModes[code]}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
            <Field.ErrorText>{fieldMessage("travelMode")}</Field.ErrorText>
          </Field.Root>
        </FormRow>
        {generalMessage && (
          <Text role="alert" color="fg.error">
            {generalMessage}
          </Text>
        )}
        <Flex gap="2">
          <Button type="submit" loading={busy}>
            {trip ? messages.save : messages.create}
          </Button>
          {onCancel && (
            <Button variant="outline" onClick={onCancel}>
              {messages.cancel}
            </Button>
          )}
        </Flex>
      </FormStack>
    </form>
  );
}
