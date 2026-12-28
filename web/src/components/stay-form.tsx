"use client";

import { Field, Input } from "@chakra-ui/react";
import {
  AVAILABILITIES,
  STAY_TYPES,
  chosenOption,
  followDeparture,
  hasDates,
  newStayArrival,
  poisOutsideStay,
  readPrice,
  stayDateLimits,
  typedPrice,
  type ApiError,
  type CrossingDates,
  type MappedPlace,
  type Place,
  type Poi,
  type Stay,
  type StayOption,
  type StayDates,
  type TripDates,
} from "@holiday-planner/shared";
import { useState } from "react";
import type { Locale, Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { Button } from "./button.tsx";
import { Checkbox } from "./checkbox.tsx";
import { NativeSelect } from "./native-select.tsx";
import { NotesAndUrlFields } from "./notes-and-url.tsx";
import { PlacePicker } from "./place-picker.tsx";
import { ConfirmBox, FormRow } from "./layout.tsx";
import { tabAddress } from "../trip-tabs.ts";

/**
 * A new stay in the trip `tripId`, or with `stay` a change of that one: its place (the place
 * picker), type and dates, and optionally its price, availability, website and notes. A value the API refuses, and a price that
 * cannot be read, shows its message at that field; a date rule
 * the stay breaks shows its message at the save button. Dates, or none, that leave POIs of the stay without
 * the day they are planned on are saved only after a confirmation that says how many. The date
 * fields offer the trip's dates; a chosen arrival moves an empty or earlier departure to the day
 * after, and a new stay starts when the trip's last stay departs, or when the boat arrives that departs
 * then (`newStayArrival`), or on `dates` when given (a gap of the timeline). With "No dates yet" the stay
 * is without dates, and its date fields are hidden; an existing one without dates opens so, and with the choice taken off it starts as a new stay does. After saving, a new stay opens `back` (the trip's Stays tab unless given; always that tab without dates, as only that shows it) and a
 * changed stay its own page, both loaded afresh. With `option` the form is about that option of `stay`, or a new one: without
 * dates, saved as that option, after which the stay's page opens. A save is for the option the form was opened with, also when
 * another is chosen meanwhile.
 */
export function StayForm({
  tripId,
  trip,
  stays = [],
  crossings = [],
  stay,
  option,
  pois = [],
  tileUrl,
  messages,
  locale,
  dates,
  back = tabAddress(tripId, "stays"),
  onCancel = () => loadPage(back),
}: {
  tripId: string;
  /** The trip's dates, which the date fields offer. Without them the fields have no limits. */
  trip?: TripDates;
  /** The trip's stays: a stay that gets its first dates arrives when the last one departs. */
  stays?: StayDates[];
  /** The trip's crossings: such a stay arrives with the boat that departs then. */
  crossings?: CrossingDates[];
  /** The POIs assigned to the stay. */
  pois?: Poi[];
  tileUrl: string;
  messages: Pick<Messages, "stays" | "pois" | "places" | "map" | "errors">;
  locale: Locale;
  /** The dates a new stay starts with, in place of those after the trip's last stay. */
  dates?: StayDates;
  /** Where a new stay goes after saving, and cancelling it without `onCancel`. */
  back?: string;
  /** Called when the user cancels. Without it, cancelling opens `back`. */
  onCancel?: () => void;
} & (
  | { stay?: Stay; option?: undefined }
  /** `option` is one of `stay` to change by itself, or "new" for another one. Without it a change of the stay is one of its chosen option. */
  | { stay: Stay; option?: StayOption | "new" }
)) {
  const t = messages.stays;
  // What the form starts with: nothing for a new stay or option. Kept, as the page can bring a stay with another choice.
  const [initial] = useState(() => (option === "new" ? undefined : (option ?? (stay && chosenOption(stay)))));
  const [values, setValues] = useState(() => {
    const arrivalDate = stay?.arrivalDate ?? dates?.arrivalDate ?? newStayArrival(trip, stays, crossings);
    return {
      type: initial?.type ?? STAY_TYPES[0],
      arrivalDate,
      departureDate: stay?.departureDate ?? dates?.departureDate ?? followDeparture(arrivalDate, "", trip),
      // As it is typed: it is read when saving.
      price: typeof initial?.priceCents === "number" ? typedPrice(initial.priceCents, locale) : "",
      availability: initial?.availability ?? "",
      url: initial?.url ?? "",
      notes: initial?.notes ?? "",
    };
  });
  // The dates stay in `values`: they come back when the choice is taken off.
  const [noDates, setNoDates] = useState(!!stay && !hasDates(stay));
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  // Whether the POIs that lose their day were asked about: the next save of these dates saves.
  const [asking, setAsking] = useState(false);
  const set = (field: keyof typeof values) => (event: { target: { value: string } }) => {
    const value = event.target.value;
    // From the latest values: the hand-over of a page that was not ready changes several fields at
    // once, the arrival before a departure typed then, which therefore wins.
    setValues((latest) => ({
      ...latest,
      [field]: value,
      ...(field === "arrivalDate" && { departureDate: followDeparture(value, latest.departureDate, trip) }),
    }));
    setAsking(false);
  };
  const limits = stayDateLimits(trip, values.arrivalDate);
  // Without both dates the API refuses the stay anyway: nothing to ask.
  const losingDay = noDates ? pois.filter(({ day }) => day !== null).length : values.arrivalDate && values.departureDate ? poisOutsideStay(pois, values).length : 0;
  const [oneLoses, moreLose] = noDates ? [t.noDatesConfirmPoi, t.noDatesConfirmPois] : [t.datesConfirmPoi, t.datesConfirmPois];

  async function save(place: Place & Partial<MappedPlace>) {
    const { price, arrivalDate, departureDate, ...rest } = values;
    const priceCents = readPrice(price);
    if (priceCents === "invalid") return setError({ code: "validation_failed", field: "priceCents" });
    if (losingDay > 0 && !asking) return setAsking(true);
    setBusy(true);
    setError(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const optionPath = !option ? "" : option === "new" ? "/options" : `/options/${option.id}`;
      const response = await fetch(`/api/trips/${tripId}/stays${stay ? `/${stay.id}${optionPath}` : ""}`, {
        method: initial ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...rest, ...(!option && { ...(noDates ? { arrivalDate: null, departureDate: null } : { arrivalDate, departureDate }), optionId: initial?.id }), priceCents, place: { ...place, osm: place.osm ?? null } }),
      });
      if (response.ok) return loadPage(stay ? `/trips/${tripId}/stays/${stay.id}` : noDates ? tabAddress(tripId, "stays") : back);
      failure = (await response.json()) as ApiError;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setError(failure);
    setBusy(false);
  }

  // The message for the field the API refused, when it is one of the fields here.
  const refusedMessage =
    error?.code === "validation_failed"
      ? ({ ...t.invalid, url: messages.pois.invalid.url, notes: messages.pois.invalid.notes } as Record<string, string | undefined>)[
          error.field === "departureDate" && error.reason === "not_after_arrival" ? "departureNotAfterArrival" : (error.field ?? "")
        ]
      : undefined;
  const fieldMessage = (field: string) => (error?.field === field ? refusedMessage : undefined);
  // Anything else is said at the save button. What is left of a refused value is the place's address or name.
  const generalMessage =
    error && !refusedMessage
      ? error.code === "validation_failed"
        ? error.field === "address"
          ? messages.places.invalidAddress
          : messages.places.invalidName
        : ((messages.errors as Record<string, string>)[error.code] ?? messages.errors.unknown)
      : null;

  const date = (name: "arrivalDate" | "departureDate") => (
    <Field.Root invalid={!!fieldMessage(name)}>
      <Field.Label>{t[name]}</Field.Label>
      <Input type="date" value={values[name]} onChange={set(name)} {...limits[name]} />
      <Field.ErrorText>{fieldMessage(name)}</Field.ErrorText>
    </Field.Root>
  );

  return (
    <PlacePicker
      tileUrl={tileUrl}
      messages={messages}
      locale={locale}
      initial={initial?.place}
      withAddress
      busy={busy}
      error={generalMessage}
      onPick={(place) => save(place)}
      onCancel={onCancel}
    >
      {/* Before the row, so it stays under the finger when the dates under it go. */}
      {!option && (
        <Checkbox
          inForm
          label={t.noDatesYet}
          checked={noDates}
          onChange={() => {
            setNoDates(!noDates);
            setAsking(false);
          }}
        />
      )}
      <FormRow>
        <Field.Root invalid={!!fieldMessage("type")}>
          <Field.Label>{t.type}</Field.Label>
          <NativeSelect.Root>
            <NativeSelect.Field value={values.type} onChange={set("type")}>
              {STAY_TYPES.map((code) => (
                <option key={code} value={code}>
                  {t.types[code]}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          <Field.ErrorText>{fieldMessage("type")}</Field.ErrorText>
        </Field.Root>
        {!option && !noDates && date("arrivalDate")}
        {!option && !noDates && date("departureDate")}
      </FormRow>
      <FormRow>
        <Field.Root invalid={!!fieldMessage("priceCents")}>
          <Field.Label>{t.price}</Field.Label>
          {/* Not type="number": what the browser cannot read it would give as empty, which is no price. */}
          <Input inputMode="decimal" value={values.price} autoComplete="off" onChange={set("price")} />
          <Field.HelperText>{t.priceHint}</Field.HelperText>
          <Field.ErrorText>{fieldMessage("priceCents")}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!fieldMessage("availability")}>
          <Field.Label>{t.availability}</Field.Label>
          <NativeSelect.Root>
            <NativeSelect.Field value={values.availability} onChange={set("availability")}>
              <option value="">{t.noAvailability}</option>
              {AVAILABILITIES.map((code) => (
                <option key={code} value={code}>
                  {t.availabilities[code]}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          <Field.ErrorText>{fieldMessage("availability")}</Field.ErrorText>
        </Field.Root>
      </FormRow>
      <NotesAndUrlFields values={values} set={set} messageFor={fieldMessage} messages={messages.pois} />
      {asking && (
        <ConfirmBox question={(losingDay === 1 ? oneLoses : moreLose).replace("{count}", String(losingDay))}>
          {/* Submits the form, so the place is saved as it is now. */}
          <Button type="submit" loading={busy}>
            {t.datesConfirmed}
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => setAsking(false)}>
            {t.cancel}
          </Button>
        </ConfirmBox>
      )}
    </PlacePicker>
  );
}
