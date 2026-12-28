"use client";

import { Field, Input, Textarea } from "@chakra-ui/react";
import {
  MAX_NOTES_LENGTH,
  MAX_URL_LENGTH,
  type ApiError,
  type MappedPlace,
  type Place,
  type Poi,
  type PoiSource,
  type Stay,
} from "@holiday-planner/shared";
import { useState } from "react";
import { formatDate } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { usePoiCategories } from "./poi-categories.tsx";
import { NativeSelect } from "./native-select.tsx";
import { PlacePicker } from "./place-picker.tsx";
import { FormRow } from "./layout.tsx";
import { tabAddress } from "../trip-tabs.ts";

/**
 * A new POI in the trip `tripId`, or with `poi` a change of that one: its place (the place
 * picker), category, the stay it is assigned to or none, url and notes. A value the API refuses
 * shows its message at that field. After saving, a new POI opens its stay, or the trip when it
 * has none, and a changed POI its own page, all loaded afresh.
 */
export function PoiForm({
  tripId,
  stays,
  poi,
  stayId,
  tileUrl,
  messages,
  locale,
  onCancel = () => loadPage(tabAddress(tripId, "pois")),
}: {
  tripId: string;
  /** The stays of the trip: what the POI can be assigned to. */
  stays: Stay[];
  poi?: Poi;
  /** The stay a new POI starts assigned to. */
  stayId?: string;
  tileUrl: string;
  messages: Pick<Messages, "pois" | "places" | "map" | "errors">;
  locale: Locale;
  /** Called when the user cancels. Without it, cancelling opens the trip. */
  onCancel?: () => void;
}) {
  const t = messages.pois;
  // A disabled category only for the POI that has it.
  const categories = usePoiCategories().filter(({ code, disabled }) => !disabled || code === poi?.category);
  const [values, setValues] = useState({
    category: poi?.category ?? categories[0]?.code ?? "",
    // Empty: not assigned. A stay the trip does not have (an old address) is not offered either.
    stayId: stays.find((stay) => stay.id === (poi ? poi.stayId : stayId))?.id ?? "",
    url: poi?.url ?? "",
    notes: poi?.notes ?? "",
  });
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (field: keyof typeof values) => (event: { target: { value: string } }) =>
    setValues({ ...values, [field]: event.target.value });

  async function save(place: Place & Partial<MappedPlace>, pickedBy?: PoiSource) {
    setBusy(true);
    setError(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(`/api/trips/${tripId}/pois${poi ? `/${poi.id}` : ""}`, {
        method: poi ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        // The source is how the location was last chosen: a POI whose location is left alone keeps its own.
        body: JSON.stringify({ ...values, stayId: values.stayId || null, place: { ...place, osm: place.osm ?? null }, source: pickedBy ?? poi?.source ?? "coordinates" }),
      });
      if (response.ok) {
        return loadPage(poi ? `/trips/${tripId}/pois/${poi.id}` : values.stayId ? `/trips/${tripId}/stays/${values.stayId}` : tabAddress(tripId, "pois"));
      }
      failure = (await response.json()) as ApiError;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setError(failure);
    setBusy(false);
  }

  // The message for the field the API refused, when it is one of the fields here.
  const refusedMessage = error?.code === "validation_failed" ? (t.invalid as Record<string, string | undefined>)[error.field ?? ""] : undefined;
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

  return (
    <PlacePicker
      tileUrl={tileUrl}
      messages={messages}
      locale={locale}
      initial={poi?.place}
      withAddress
      busy={busy}
      error={generalMessage}
      onPick={save}
      onCancel={onCancel}
    >
      <FormRow>
        <Field.Root invalid={!!fieldMessage("category")}>
          <Field.Label>{t.category}</Field.Label>
          <NativeSelect.Root>
            <NativeSelect.Field value={values.category} onChange={set("category")}>
              {categories.map(({ code, name }) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          <Field.ErrorText>{fieldMessage("category")}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!fieldMessage("stayId")}>
          <Field.Label>{t.stay}</Field.Label>
          <NativeSelect.Root>
            <NativeSelect.Field value={values.stayId} onChange={set("stayId")}>
              <option value="">{t.unassigned}</option>
              {stays.map((stay) => (
                // With its dates: the same place can be two stays.
                <option key={stay.id} value={stay.id}>
                  {`${stay.place.name} (${formatDate(new Date(stay.arrivalDate), locale)} – ${formatDate(new Date(stay.departureDate), locale)})`}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          <Field.ErrorText>{fieldMessage("stayId")}</Field.ErrorText>
        </Field.Root>
      </FormRow>
      <Field.Root invalid={!!fieldMessage("url")}>
        <Field.Label>{t.url}</Field.Label>
        {/* Not type="url": the browser would refuse some addresses itself, in its own words. */}
        <Input inputMode="url" value={values.url} maxLength={MAX_URL_LENGTH} autoComplete="off" onChange={set("url")} />
        <Field.HelperText>{t.urlHint}</Field.HelperText>
        <Field.ErrorText>{fieldMessage("url")}</Field.ErrorText>
      </Field.Root>
      <Field.Root invalid={!!fieldMessage("notes")}>
        <Field.Label>{t.notes}</Field.Label>
        <Textarea value={values.notes} maxLength={MAX_NOTES_LENGTH} rows={4} onChange={set("notes")} />
        <Field.ErrorText>{fieldMessage("notes")}</Field.ErrorText>
      </Field.Root>
    </PlacePicker>
  );
}
