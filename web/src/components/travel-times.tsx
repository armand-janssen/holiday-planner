"use client";

import { Flex, Grid, Text } from "@chakra-ui/react";
import { TRAVEL_PROFILES, type PoiTravelTimes, type TravelProfile } from "@holiday-planner/shared";
import { formatDistance, formatDuration } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { useFetched } from "../use-fetched.ts";
import { Chip } from "./layout.tsx";

type Times = PoiTravelTimes["times"];

const unavailable = { status: "unavailable" } as const;
/** What a POI has when nothing answered: no travel time can be had right now. */
export const ALL_UNAVAILABLE: Times = { "driving-car": unavailable, "cycling-regular": unavailable, "foot-walking": unavailable };

/** The address the browser fetches the travel times of a stay from. */
export const travelTimesPath = (tripId: string, stayId: string) => `/api/trips/${tripId}/stays/${stayId}/travel-times`;

/**
 * The travel times of one POI: a line by car, by bike and on foot, each with its distance and
 * time or, in their place, why it has none. Always three lines of the same height: with `times`
 * null the numbers are still on their way, with "none" they will not come. `current` is the
 * profile a list is sorted by. With `oneLine` (a list) the three are next to each other on a
 * wide screen, each in a column of its own width, so the numbers arriving never move them, and
 * the distance and time, or why there are none, are chips.
 */
export function TravelTimeLines({
  times,
  current,
  messages: t,
  locale,
  oneLine = false,
}: {
  times: Times | "none" | null;
  current?: TravelProfile;
  messages: Messages["travelTimes"];
  locale: Locale;
  oneLine?: boolean;
}) {
  return (
    <Grid
      as="ul"
      columnGap="4"
      mt="1"
      listStyleType="none"
      textStyle="sm"
      // Side by side only where a column holds a mode with its longest reason on one line (in Dutch): a reason that
      // replaces the numbers' place never makes a POI higher.
      templateColumns={oneLine ? { base: "minmax(0, 1fr)", lg: "repeat(3, minmax(0, 1fr))" } : "minmax(0, 1fr)"}
    >
      {TRAVEL_PROFILES.map((profile) => {
        const Value = oneLine ? Chip : Text;
        const time = times && times !== "none" ? times[profile] : null;
        // Only the bike and the foot can be too far; the car has no text for it.
        const tooFar = { "driving-car": "–", "cycling-regular": t.tooFarToCycle, "foot-walking": t.tooFarToWalk }[profile];
        return (
          // Told apart by more than colour: bold.
          <Flex as="li" key={profile} wrap="wrap" columnGap="2" aria-current={profile === current ? "true" : undefined} fontWeight={profile === current ? "bold" : "normal"}>
            <Text as="span">{t.modes[profile]}</Text>
            {time && "status" in time ? (
              <Value as="span">{{ no_route: t.noRoute, too_far: tooFar, unavailable: t.unavailable }[time.status]}</Value>
            ) : times === "none" ? (
              <Text as="span">–</Text>
            ) : (
              <>
                <Value as="span">{time ? formatDistance(time.distanceMeters, locale) : "…"}</Value>
                <Value as="span">{time ? formatDuration(time.durationSeconds, locale) : "…"}</Value>
              </>
            )}
          </Flex>
        );
      })}
    </Grid>
  );
}

/**
 * The travel times of one POI from the stay it is assigned to, for a marker's popup. Fetched
 * when it is shown, which is when the popup opens: a map never asks for travel times nobody
 * looks at. When the API refuses or fails its message is shown in their place.
 */
export function PopupTravelTimes({
  tripId,
  stayId,
  poiId,
  messages,
  locale,
}: {
  tripId: string;
  stayId: string;
  poiId: string;
  messages: Pick<Messages, "travelTimes" | "errors">;
  locale: Locale;
}) {
  const path = travelTimesPath(tripId, stayId);
  const answer = useFetched<PoiTravelTimes[]>(path, path);
  if (answer && answer !== "failed" && !Array.isArray(answer)) {
    return (
      <Text as="span" display="block" mt="1" role="alert" color="fg.error">
        {(messages.errors as Record<string, string>)[answer.code] ?? messages.errors.unknown}
      </Text>
    );
  }
  const times = answer === "failed" ? ALL_UNAVAILABLE : answer && (answer.find((each) => each.poiId === poiId)?.times ?? "none");
  return <TravelTimeLines times={times} messages={messages.travelTimes} locale={locale} />;
}
