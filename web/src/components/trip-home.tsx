"use client";

import { Flex, Text } from "@chakra-ui/react";
import { hasDates, type ApiError, type Crossing, type Place, type Poi, type Stay, type Trip } from "@holiday-planner/shared";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { Locale, Messages } from "../messages.ts";
import { actionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { crossingMarkers } from "./crossing-markers.ts";
import { GoogleMapsLink } from "./google-maps-link.tsx";
import { sectionIcons } from "../icons.ts";
import { EmptyState, SectionCard } from "./layout.tsx";
import { PlaceMap, type PlaceMapProps } from "./place-map.tsx";
import { PlacePicker } from "./place-picker.tsx";
import { usePoiMarkers } from "./poi-markers.ts";
import { useTripEditing } from "./trip-editing.tsx";

/**
 * The trip's map, with home, the stays, the crossings and the POIs on it, and its optional home location: set
 * with the place picker, and in edit mode (`TripEditing`) changed or removed. After a change the
 * page's data is fetched again, without loading the page: what is typed in the trip's form stays.
 * A stay without dates has the marker of an option that is not chosen, and says so in its popup.
 * A POI is moved by dragging its marker. `lines` and `route` are drawn on the trip's map.
 * With `readOnly` (a reader) the map and home are only shown: nothing to change, no marker to drag.
 */
export function TripHome({
  trip,
  stays,
  crossings = [],
  pois,
  tileUrl,
  messages,
  locale,
  lines,
  route,
  selectedStay,
  selectedCrossing,
  selectedPoi,
  readOnly = false,
}: {
  trip: Trip;
  stays: Stay[];
  crossings?: Crossing[];
  pois: Poi[];
  tileUrl: string;
  messages: Pick<Messages, "home" | "stays" | "pois" | "travelTimes" | "places" | "map" | "errors">;
  locale: Locale;
  lines?: PlaceMapProps["lines"];
  route?: PlaceMapProps["route"];
  /** The stay chosen elsewhere (the timeline's "show on map"), and how often: shown on the map each time. */
  selectedStay?: { id: string; count: number };
  /** The same for a crossing and a POI: one place is chosen at a time, so only one of the three is given. */
  selectedCrossing?: { id: string; count: number };
  selectedPoi?: { id: string; count: number };
  readOnly?: boolean;
}) {
  const t = messages.home;
  const router = useRouter();
  const [editing] = useTripEditing();
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = saving || refreshing;
  const [error, setError] = useState<string | null>(null);
  // The choices of a place to show (counted) that the map has had: the map the picker's Cancel brings back must not show them again.
  const [chosenBefore, setChosenBefore] = useState(0);
  const chosen = (selected: typeof selectedStay, id: string) => (selected?.id === id && selected.count > chosenBefore ? selected.count : undefined);
  const { markers, moveFailed } = usePoiMarkers(trip.id, pois, stays, messages, locale, !readOnly, (id) => chosen(selectedPoi, id));

  // Home's line takes the focus once the picker or the Remove button that had it is gone.
  const line = useRef<HTMLDivElement>(null);
  const toFocus = useRef(false);
  useEffect(() => {
    if (!toFocus.current || picking || busy) return;
    toFocus.current = false;
    // Unless the user is somewhere else on the page by now.
    if (document.activeElement === document.body) line.current?.focus();
  }, [picking, busy]);

  function closePicker() {
    toFocus.current = true;
    setPicking(false);
    setError(null);
    setChosenBefore((selectedStay ?? selectedCrossing ?? selectedPoi)?.count ?? 0);
  }

  /** Saves `home` as the trip's home, or removes home with null. */
  async function save(home: Place | null) {
    setSaving(true);
    setError(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(`/api/trips/${trip.id}/home`, {
        method: home ? "PUT" : "DELETE",
        headers: { "content-type": "application/json" },
        body: home ? JSON.stringify(home) : undefined,
      });
      if (response.ok) {
        setSaving(false);
        // The picker stays until the new home is there.
        return startRefresh(() => {
          router.refresh();
          closePicker();
        });
      }
      failure = (await response.json()) as ApiError;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setError(
      failure.code === "validation_failed"
        ? messages.places.invalidName
        : ((messages.errors as Record<string, string>)[failure.code] ?? messages.errors.unknown),
    );
    setSaving(false);
  }

  return (
    // On a wide screen it fills the height beside the tabs, with the map taking what home leaves.
    <SectionCard title={t.title} icon={sectionIcons.home} flex={{ lg: "1" }}>
      {picking ? (
        <PlacePicker
          tileUrl={tileUrl}
          messages={messages}
          locale={locale}
          initial={trip.home ?? undefined}
          busy={busy}
          error={error}
          onPick={save}
          onCancel={closePicker}
        />
      ) : (
        <>
          {/* Home on one line: its name, its link to Google Maps and what can be done with it. The title has home's icon. */}
          <Flex ref={line} tabIndex={-1} wrap="wrap" align="center" columnGap="3" rowGap="1">
            {trip.home ? (
              <Text overflowWrap="anywhere" minW="0">
                {trip.home.name}
              </Text>
            ) : (
              <EmptyState overflowWrap="anywhere" minW="0">
                {t.none}
              </EmptyState>
            )}
            {trip.home && <GoogleMapsLink place={trip.home} messages={messages.map} />}
            {!readOnly && (editing || !trip.home) && (
              <Flex wrap="wrap" gap="2">
                <ActionButton
                  // Change is a row action; Set home, the only action without a home, always shows its text.
                  row={!!trip.home}
                  icon={trip.home ? actionIcons.edit : actionIcons.add}
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    // What went wrong with removing home is not about the place being picked.
                    setError(null);
                    setPicking(true);
                  }}
                >
                  {trip.home ? t.change : t.set}
                </ActionButton>
                {trip.home && (
                  <ActionButton row icon={actionIcons.remove} variant="outline" colorPalette="red" loading={busy} onClick={() => save(null)}>
                    {t.remove}
                  </ActionButton>
                )}
              </Flex>
            )}
          </Flex>
          {error && (
            <Text role="alert" color="fg.error">
              {error}
            </Text>
          )}
          <PlaceMap
            tileUrl={tileUrl}
            messages={messages.map}
            markers={[
              ...(trip.home ? [{ kind: "home" as const, place: trip.home }] : []),
              // Before those with dates, which are then on top where they are at one place.
              ...[...stays.filter((stay) => !hasDates(stay)), ...stays.filter(hasDates)].map((stay) => ({
                kind: hasDates(stay) ? stay.type : (`option-${stay.type}` as const),
                place: stay.place,
                href: `/trips/${trip.id}/stays/${stay.id}`,
                details: hasDates(stay) ? undefined : { label: messages.stays.withoutDates, notes: null, url: null },
                selected: chosen(selectedStay, stay.id),
              })),
              ...crossings.flatMap((crossing) => crossingMarkers(crossing, locale, `/trips/${trip.id}/crossings/${crossing.id}`, chosen(selectedCrossing, crossing.id))),
              ...markers,
            ]}
            crossings={crossings.map(({ from, to }) => [from, to])}
            lines={lines}
            route={route}
            wholeTrip
            fill
          />
          {moveFailed && (
            <Text role="alert" color="fg.error">
              {moveFailed}
            </Text>
          )}
        </>
      )}
    </SectionCard>
  );
}
