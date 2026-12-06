"use client";

import { deviceDate, todayOnStrip, tripStrip, type ListedStay, type StayDates } from "@holiday-planner/shared";
import type { BoxProps } from "@chakra-ui/react";
import { formatDate } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { tabAddress } from "../trip-tabs.ts";
import { Button } from "./button.tsx";
import { StripBar, TimelineStrip } from "./layout.tsx";
import { usePageReady } from "./page-ready.tsx";
import { useShownStay } from "./trip-selection.tsx";

type Trip = { id: string; startDate: string; endDate: string };
type Texts = Pick<Messages, "timeline">;

const fill = (template: string, values: Record<string, string | number>) => template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));

/** The strip's segments and its text ("3 stays, 12 of 14 nights planned"), and where today is: known only in the browser, so only once the page is ready. */
function useStrip<S extends StayDates>(trip: Trip, stays: S[], { timeline: t }: Texts) {
  const ready = usePageReady();
  const { nights, planned, segments } = tripStrip(trip, stays);
  const label = fill(t.strip, {
    stays: stays.length === 1 ? t.stripStay : fill(t.stripStays, { count: stays.length }),
    nights: fill(nights === 1 ? t.stripNight : t.stripNights, { planned, total: nights }),
  });
  return { segments, label, today: ready ? todayOnStrip(trip, deviceDate(new Date())) : null };
}

/** The small strip of a trip in the trip list (FR-83): not interactive, an image named by its text. */
export function TripListStrip({ trip, messages, ...props }: { trip: Trip & { stays: StayDates[] }; messages: Texts } & BoxProps) {
  const { segments, label, today } = useStrip(trip, trip.stays, messages);
  return (
    <TimelineStrip
      role="img"
      aria-label={label}
      h="3"
      segments={segments.map(({ start, width }) => ({ start, width, content: <StripBar h="1.5" /> }))}
      today={today}
      {...props}
    />
  );
}

/**
 * The strip under the trip's name on the trip page (FR-83), named by its text: each segment a
 * button named with the stay's name and dates, which opens the Timeline tab at that stay and
 * chooses it on the map.
 */
export function TripPageStrip({ trip, stays, locale, messages }: { trip: Trip; stays: ListedStay[]; locale: Locale; messages: Texts }) {
  const { show } = useShownStay();
  const { segments, label, today } = useStrip(trip, stays, messages);
  const date = (day: string) => formatDate(new Date(day), locale);
  return (
    <TimelineStrip
      role="group"
      aria-label={label}
      h="6"
      segments={segments.map(({ stay, start, width }) => ({
        start,
        width,
        content: (
          <Button
            variant="ghost"
            flex="1"
            h="full"
            minW="0"
            px="0"
            aria-label={fill(messages.timeline.stripSegment, { name: stay.place.name, dates: `${date(stay.arrivalDate)} – ${date(stay.departureDate)}` })}
            onClick={() => {
              // The address names the tab, as choosing the tab does (TripWorkspace).
              window.history.replaceState(null, "", tabAddress(trip.id, "timeline"));
              show(stay.id, true);
            }}
          >
            <StripBar h="2.5" />
          </Button>
        ),
      }))}
      today={today}
    />
  );
}
