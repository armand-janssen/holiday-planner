"use client";

import { deviceDate, hasDates, todayOnStrip, tripStrip, type Crossing, type CrossingDates, type ListedStay, type StayDates } from "@holiday-planner/shared";
import type { BoxProps } from "@chakra-ui/react";
import { formatDateRange } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { tabAddress } from "../trip-tabs.ts";
import { Button } from "./button.tsx";
import { legName } from "./leg-facts.tsx";
import { StripBar, TimelineStrip } from "./layout.tsx";
import { usePageReady } from "./page-ready.tsx";
import { useShownPlace, type ShownKind } from "./trip-selection.tsx";

type Trip = { id: string; startDate: string; endDate: string };
type Texts = Pick<Messages, "timeline">;

const fill = (template: string, values: Record<string, string | number>) => template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));

/** The strip's segments and its text ("3 stays, 12 of 14 nights planned", with crossings "3 stays, 1 crossing, ..."), and where today is: known only in the browser, so only once the page is ready. */
function useStrip<S extends StayDates, C extends CrossingDates>(trip: Trip, stays: S[], crossings: C[], { timeline: t }: Texts) {
  const ready = usePageReady();
  const { nights, planned, segments } = tripStrip(trip, stays, crossings);
  const label = fill(crossings.length === 0 ? t.strip : t.stripWithCrossings, {
    stays: stays.length === 1 ? t.stripStay : fill(t.stripStays, { count: stays.length }),
    crossings: crossings.length === 1 ? t.stripCrossing : fill(t.stripCrossings, { count: crossings.length }),
    nights: fill(nights === 1 ? t.stripNight : t.stripNights, { planned, total: nights }),
  });
  return { segments, label, today: ready ? todayOnStrip(trip, deviceDate(new Date())) : null };
}

/** The small strip of a trip in the trip list (FR-83): not interactive, an image named by its text. */
export function TripListStrip({ trip, messages, ...props }: { trip: Trip & { stays: StayDates[]; crossings?: CrossingDates[] }; messages: Texts } & BoxProps) {
  const { segments, label, today } = useStrip(trip, trip.stays, trip.crossings ?? [], messages);
  return (
    <TimelineStrip
      role="img"
      aria-label={label}
      h="3"
      segments={segments.map(({ start, width, ...step }) => ({ start, width, content: <StripBar h="1.5" striped={"crossing" in step} /> }))}
      today={today}
      {...props}
    />
  );
}

/**
 * The strip under the trip's name on the trip page (FR-83), named by its text: each segment a
 * button named with the stay's name, or the crossing's harbours, and dates, which opens the
 * Timeline tab at that stay or crossing and chooses it on the map. A stay without dates is not on it.
 */
export function TripPageStrip({
  trip,
  stays,
  crossings = [],
  locale,
  messages,
}: {
  trip: Trip;
  stays: ListedStay[];
  crossings?: Crossing[];
  locale: Locale;
  messages: Texts & Pick<Messages, "legs">;
}) {
  const { show } = useShownPlace();
  const { segments, label, today } = useStrip(trip, stays.filter(hasDates), crossings, messages);
  const button = (kind: ShownKind, id: string, name: string, from: string, to: string) => (
    <Button
      variant="ghost"
      flex="1"
      h="full"
      minW="0"
      px="0"
      aria-label={fill(messages.timeline.stripSegment, { name, dates: formatDateRange(from, to, locale) })}
      onClick={() => {
        // The address names the tab, as choosing the tab does (TripWorkspace).
        window.history.replaceState(null, "", tabAddress(trip.id, "timeline"));
        show(kind, id, true);
      }}
    >
      <StripBar h="2.5" striped={kind === "crossing"} />
    </Button>
  );
  return (
    <TimelineStrip
      role="group"
      aria-label={label}
      h="6"
      segments={segments.map(({ start, width, ...step }) => ({
        start,
        width,
        content:
          "crossing" in step
            ? button("crossing", step.crossing.id, legName(step.crossing, messages.legs), step.crossing.departureDate, step.crossing.arrivalDate)
            : button("stay", step.stay.id, step.stay.place.name, step.stay.arrivalDate, step.stay.departureDate),
      }))}
      today={today}
    />
  );
}
