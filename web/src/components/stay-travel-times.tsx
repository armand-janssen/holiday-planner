"use client";

import { Flex, Text } from "@chakra-ui/react";
import { hasDates, TRAVEL_PROFILES, type Poi, type PoiTravelTimes, type Stay, type TravelProfile } from "@holiday-planner/shared";
import NextLink from "next/link";
import { useState } from "react";
import { actionIcons, sectionIcons } from "../icons.ts";
import type { Locale, Messages } from "../messages.ts";
import { SORTS, sortPois, type SortBy } from "../sort-pois.ts";
import { useFetched } from "../use-fetched.ts";
import { Button } from "./button.tsx";
import { EmptyState, SectionCard } from "./layout.tsx";
import { PoiList } from "./poi-list.tsx";
import { SelectField } from "./select-field.tsx";
import { ALL_UNAVAILABLE, TravelTimeLines, travelTimesPath } from "./travel-times.tsx";

/**
 * The POIs section of a stay's page: its POIs with their travel times, by name only when the stay has no dates, or the empty state when it
 * has none; and, unless `readOnly`, the way to add one, which starts assigned to this stay.
 */
export function StayPois({
  tripId,
  stay,
  pois,
  readOnly,
  messages,
  locale,
}: {
  tripId: string;
  stay: Stay;
  /** The POIs assigned to the stay. */
  pois: Poi[];
  readOnly: boolean;
  messages: Pick<Messages, "travelTimes" | "pois" | "map" | "errors">;
  locale: Locale;
}) {
  return (
    <SectionCard title={messages.pois.title} icon={sectionIcons.pois} alignItems="start">
      {pois.length === 0 ? (
        <EmptyState icon={sectionIcons.pois}>{messages.pois.emptyAtStay}</EmptyState>
      ) : hasDates(stay) ? (
        <StayTravelTimes tripId={tripId} stay={stay} pois={pois} messages={messages} locale={locale} />
      ) : (
        <PoiList
          tripId={tripId}
          pois={[...pois].sort((one, other) => one.place.name.localeCompare(other.place.name, locale))}
          label={messages.pois.title}
          mapMessages={messages.map}
          messages={messages.pois}
          locale={locale}
        />
      )}
      {!readOnly && (
        <Button asChild>
          <NextLink href={`/trips/${tripId}/pois/new?stay=${stay.id}`}>
            <actionIcons.add />
            {pois.length === 0 ? messages.pois.addFirst : messages.pois.add}
          </NextLink>
        </Button>
      )}
    </SectionCard>
  );
}

/**
 * The POIs of a stay as a list, each with its distance and travel time from the stay by car, by
 * bike and on foot. The list is sorted by distance or by travel time for the travel mode chosen
 * (by car at first); a POI without a result for that mode comes last. The travel times are
 * fetched once the page is there, and again when the stay or one of its POIs is somewhere else.
 * Until they are there the list already has its place: the POIs by name, each with its three
 * lines, so nothing below it moves when the numbers arrive; sorting changes the order only. A
 * travel time that cannot be had says why in place of its numbers; when some are unavailable one
 * notice under the list says so. When the API refuses or fails (no session, no such stay, an
 * error of its own) its message is under the list, and the POIs keep their names without numbers.
 */
export function StayTravelTimes({
  tripId,
  stay,
  pois,
  messages,
  locale,
}: {
  tripId: string;
  stay: Stay;
  /** The POIs assigned to the stay. */
  pois: Poi[];
  messages: Pick<Messages, "travelTimes" | "pois" | "map" | "errors">;
  locale: Locale;
}) {
  const t = messages.travelTimes;
  const [profile, setProfile] = useState<TravelProfile>("driving-car");
  const [sortBy, setSortBy] = useState<SortBy>("distance");
  // Everything the travel times are made from: when it changes, what was fetched is no longer the stay's.
  const key = JSON.stringify([stay.place.lat, stay.place.lon, pois.map((poi) => [poi.id, poi.place.lat, poi.place.lon])]);
  const answer = useFetched<PoiTravelTimes[]>(travelTimesPath(tripId, stay.id), key);
  // The API's own refusal or failure, in words.
  const error = answer && answer !== "failed" && !Array.isArray(answer) ? ((messages.errors as Record<string, string>)[answer.code] ?? messages.errors.unknown) : null;
  // Without an answer no travel time can be had right now.
  const times = answer === "failed" ? pois.map((poi) => ({ poiId: poi.id, times: ALL_UNAVAILABLE })) : Array.isArray(answer) ? answer : null;

  return (
    <>
      <Flex wrap="wrap" gap="3">
        <SelectField label={t.mode} value={profile} options={TRAVEL_PROFILES} names={t.modes} onChange={setProfile} />
        <SelectField label={t.sortBy} value={sortBy} options={SORTS} names={t.sorts} onChange={setSortBy} />
      </Flex>
      <PoiList
        tripId={tripId}
        pois={sortPois(pois, times, profile, sortBy, locale)}
        label={messages.pois.title}
        busy={!answer}
        mapMessages={messages.map}
        messages={messages.pois}
        locale={locale}
        details={(poi) => (
          <TravelTimeLines
            oneLine
            // A POI the answer does not have gets no numbers.
            times={times ? (times.find(({ poiId }) => poiId === poi.id)?.times ?? "none") : error ? "none" : null}
            current={profile}
            messages={t}
            locale={locale}
          />
        )}
      />
      {/* After the list, so it stays where it is when one of these appears. */}
      {error && (
        <Text role="alert" color="fg.error">
          {error}
        </Text>
      )}
      {times?.some((each) => Object.values(each.times).some((time) => "status" in time && time.status === "unavailable")) && (
        <Text role="alert" color="fg.error">
          {t.someUnavailable}
        </Text>
      )}
    </>
  );
}
