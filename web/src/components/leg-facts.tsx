import { Text } from "@chakra-ui/react";
import type { Drive, Leg, TravelMode, TripLegs as Legs } from "@holiday-planner/shared";
import { formatDistance, formatDuration } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { Chip, SummaryLine } from "./layout.tsx";

// The parts of a leg that the legs list (TripLegs) and the timeline (TripTimeline) both show.

/** A leg by its ends: "{from} → {to}". */
export const legName = (leg: Pick<Leg, "from" | "to">, t: Messages["legs"]) => t.leg.replace(/\{(from|to)\}/g, (_, end: "from" | "to") => leg[end].name);

/**
 * The distance and travel time of a leg, or of a drive of an option (null: not there yet), as chips; until they are there, placeholders that take their
 * place; in their place, why the leg has none; with `error` (no numbers are on their way: the legs were refused, or the drives are not asked for yet), a dash.
 */
export function LegFacts({ leg, error, locale, messages: t }: { leg: Drive | Pick<Leg, "from" | "to"> | null; error: boolean; locale: Locale; messages: Messages["legs"] }) {
  // In the place of the numbers, in words: why this leg has none.
  if (leg && "status" in leg) return <Chip>{leg.status === "no_route" ? t.noRoute : t.unavailable}</Chip>;
  // No numbers are on their way: what is under the list says why.
  if (error) return <Text as="span">–</Text>;
  return (
    <>
      <Chip>{leg && "distanceMeters" in leg ? formatDistance(leg.distanceMeters, locale) : "…"}</Chip>
      <Chip>{leg && "durationSeconds" in leg ? formatDuration(leg.durationSeconds, locale) : "…"}</Chip>
    </>
  );
}

/** For which travel mode the times of the legs are, and that they are estimates (FR-06). */
export const LegTimesNote = ({ travelMode, messages: t }: { travelMode: TravelMode; messages: Messages["legs"] }) => (
  <Text textStyle="sm" color="fg.muted">
    {t.times[travelMode]}
  </Text>
);

/**
 * The total distance of the legs (`legs`, null until they are there), as the summary line: first
 * that the routes are on their way, then the total; in its place the API's refusal (`error`), so
 * what is above stays where it is. Last, one notice when some routes are unavailable.
 */
export function LegsTotal({ legs, error, locale, messages: t }: { legs: Legs | null; error: string | null; locale: Locale; messages: Messages["legs"] }) {
  return (
    <>
      {legs ? (
        <SummaryLine>
          {(legs.totalIncomplete ? t.totalAtLeast : t.total).replace("{distance}", () => formatDistance(legs.totalDistanceMeters, locale))}
        </SummaryLine>
      ) : error ? (
        <Text role="alert" color="fg.error">
          {error}
        </Text>
      ) : (
        <SummaryLine role="status">{t.loading}</SummaryLine>
      )}
      {legs?.legs.some((leg) => "status" in leg && leg.status === "unavailable") && (
        <Text role="alert" color="fg.error">
          {t.someUnavailable}
        </Text>
      )}
    </>
  );
}

