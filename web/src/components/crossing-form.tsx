"use client";

import { Field, Input, Text } from "@chakra-ui/react";
import {
  crossingDateLimits,
  followArrival,
  newCrossingDeparture,
  type ApiError,
  type Crossing,
  type CrossingDates,
  type MappedPlace,
  type Place,
  type StayDates,
  type TripDates,
} from "@holiday-planner/shared";
import { useEffect, useRef, useState } from "react";
import type { Locale, Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { tabAddress } from "../trip-tabs.ts";
import { FormRow, PageStack, SectionHeading } from "./layout.tsx";
import { PlacePicker, type PlaceDraft } from "./place-picker.tsx";

/**
 * A new crossing in the trip `tripId`, or with `crossing` a change of that one, in two steps: the
 * departure harbour, then the arrival harbour with the dates and times, each harbour in the place
 * picker. Going back and forth keeps what was filled in, and nothing is saved before the last step. A
 * refusal of the departure harbour opens the first step again with its message; every other one shows
 * in the second. A new crossing departs on the day the journey's last stay or crossing ends, or on
 * `departure` when given (a gap of the timeline), and a chosen departure moves an earlier arrival. After
 * saving, a new crossing opens `back` (the trip's Stays tab unless given) and a changed one its own page.
 */
export function CrossingForm({
  tripId,
  trip,
  stays = [],
  crossings = [],
  crossing,
  tileUrl,
  messages,
  locale,
  departure,
  back = tabAddress(tripId, "stays"),
  onCancel = () => loadPage(back),
}: {
  tripId: string;
  /** The trip's dates, which the date fields offer. */
  trip: TripDates;
  /** The trip's stays and crossings: a new crossing departs when the last one ends. */
  stays?: StayDates[];
  crossings?: CrossingDates[];
  /** The crossing that is changed. */
  crossing?: Crossing;
  tileUrl: string;
  messages: Pick<Messages, "crossings" | "places" | "map" | "errors">;
  locale: Locale;
  /** The day a new crossing departs, in place of the one the journey's last step ends on. */
  departure?: string;
  /** Where a new crossing goes after saving, and cancelling it without `onCancel`. */
  back?: string;
  /** Called when the user cancels. Without it, cancelling opens `back`. */
  onCancel?: () => void;
}) {
  const t = messages.crossings;
  const [step, setStep] = useState<"from" | "to">("from");
  // The departure harbour once it is picked, and what is filled in at each step.
  const [from, setFrom] = useState<Place & Partial<MappedPlace>>();
  const [drafts, setDrafts] = useState<{ from?: PlaceDraft; to?: PlaceDraft }>({});
  const [values, setValues] = useState(() => {
    const departureDate = crossing?.departureDate ?? departure ?? newCrossingDeparture(trip, stays, crossings);
    return {
      departureDate,
      departureTime: crossing?.departureTime ?? "",
      arrivalDate: crossing?.arrivalDate ?? followArrival(departureDate, "", trip),
      arrivalTime: crossing?.arrivalTime ?? "",
    };
  });
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const limits = crossingDateLimits(trip, values.departureDate);

  // Another step replaces the button that had the focus: it goes to the step's heading, which says where the user is.
  const heading = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current !== step) heading.current?.focus();
    shownStep.current = step;
  }, [step]);

  // The time fields: a half filled in one has no value, so only the browser knows that something is there.
  const times = { departureTime: useRef<HTMLInputElement>(null), arrivalTime: useRef<HTMLInputElement>(null) };

  async function save(place: Place & Partial<MappedPlace>) {
    for (const field of ["departureTime", "arrivalTime"] as const)
      if (times[field].current?.validity.badInput) return setError({ code: "validation_failed", field, reason: "invalid" });
    setBusy(true);
    setError(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(`/api/trips/${tripId}/crossings${crossing ? `/${crossing.id}` : ""}`, {
        method: crossing ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from, to: place, ...values }),
      });
      if (response.ok) return loadPage(crossing ? `/trips/${tripId}/crossings/${crossing.id}` : back);
      failure = (await response.json()) as ApiError;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    if (failure.field?.split(".")[0] === "from") setStep("from");
    setError(failure);
    setBusy(false);
  }

  // The message for the date or time the API refused.
  const refusedMessage =
    error?.code === "validation_failed"
      ? (t.invalid as Record<string, string | undefined>)[error.reason === "before_departure" ? "arrivalBeforeDeparture" : (error.field ?? "")]
      : undefined;
  // Anything else is said once. What is left of a refused value is a harbour's address or name.
  const generalMessage =
    error && !refusedMessage
      ? error.code === "validation_failed"
        ? error.field?.endsWith(".address")
          ? messages.places.invalidAddress
          : messages.places.invalidName
        : ((messages.errors as Record<string, string>)[error.code] ?? messages.errors.unknown)
      : null;

  const field = (name: keyof typeof values) => {
    const message = error?.field === name ? refusedMessage : undefined;
    const time = name === "departureTime" || name === "arrivalTime";
    return (
      <Field.Root invalid={!!message}>
        <Field.Label>{t[name]}</Field.Label>
        <Input
          type={time ? "time" : "date"}
          value={values[name]}
          onChange={({ target: { value } }) =>
            setValues((latest) => ({
              ...latest,
              [name]: value,
              ...(name === "departureDate" && { arrivalDate: followArrival(value, latest.arrivalDate, trip) }),
            }))
          }
          {...(time ? { ref: times[name] } : limits[name])}
        />
        {time && <Field.HelperText>{t.timeHint}</Field.HelperText>}
        <Field.ErrorText>{message}</Field.ErrorText>
      </Field.Root>
    );
  };

  const picker = { tileUrl, messages, locale, withAddress: true, onCancel };
  return (
    <PageStack>
      <SectionHeading ref={heading} tabIndex={-1}>
        {t[step]}
      </SectionHeading>
      {step === "from" ? (
        <>
          {/* Here and not at the button, which is out of sight when the step opens again. */}
          {generalMessage && (
            <Text role="alert" color="fg.error">
              {generalMessage}
            </Text>
          )}
          <PlacePicker
            key="from"
            {...picker}
            initial={crossing?.from}
            draft={drafts.from}
            submitLabel={t.next}
            onPick={(place, _source, draft) => {
              setFrom(place);
              setDrafts({ ...drafts, from: draft });
              setError(null);
              setStep("to");
            }}
          />
        </>
      ) : (
        <PlacePicker
          key="to"
          {...picker}
          initial={crossing?.to}
          draft={drafts.to}
          busy={busy}
          error={generalMessage}
          onPick={(place, _source, draft) => {
            setDrafts({ ...drafts, to: draft });
            void save(place);
          }}
          onBack={(draft) => {
            setDrafts({ ...drafts, to: draft });
            setError(null);
            setStep("from");
          }}
        >
          <FormRow>
            {field("departureDate")}
            {field("departureTime")}
          </FormRow>
          <FormRow>
            {field("arrivalDate")}
            {field("arrivalTime")}
          </FormRow>
        </PlacePicker>
      )}
    </PageStack>
  );
}
