import { Link } from "@chakra-ui/react";
import type { Stay } from "@holiday-planner/shared";
import NextLink from "next/link";
import { formatDate } from "../format.ts";
import { actionIcons, sectionIcons, stayTypeIcons } from "../icons.ts";
import type { Locale, Messages } from "../messages.ts";
import { Button } from "./button.tsx";
import { GoogleMapsLink } from "./google-maps-link.tsx";
import { Chip, CompactList, EmptyState, ListRow, RowFacts, SectionCard } from "./layout.tsx";
import { ShowOnMapButton } from "./show-on-map-button.tsx";

/**
 * The Stays tab of a trip: its stays in the order the API gives them (by arrival date), each with
 * its name as a link to its page, its type and dates, and at the right edge the button that shows it on the map and its link to Google Maps; and, unless
 * `readOnly`, the way to add one.
 */
export function TripStays({
  tripId,
  stays,
  readOnly,
  locale,
  messages,
}: {
  tripId: string;
  stays: Stay[];
  readOnly: boolean;
  locale: Locale;
  messages: Pick<Messages, "stays" | "map" | "timeline">;
}) {
  const t = messages.stays;
  return (
    // In its own tab, which names it.
    <SectionCard alignItems="start">
      {stays.length === 0 ? (
        <EmptyState icon={sectionIcons.stays}>{t.empty}</EmptyState>
      ) : (
        <CompactList ordered aria-label={t.title}>
          {stays.map((stay) => (
            <ListRow
              key={stay.id}
              icon={stayTypeIcons[stay.type]}
              actions={
                <>
                  <ShowOnMapButton kind="stay" id={stay.id} name={stay.place.name} text={messages.timeline.showOnMap} />
                  <GoogleMapsLink inList place={stay.place} messages={messages.map} />
                </>
              }
            >
              <RowFacts align="center">
                <Link asChild fontWeight="bold" minW="0" overflowWrap="anywhere">
                  <NextLink href={`/trips/${tripId}/stays/${stay.id}`}>{stay.place.name}</NextLink>
                </Link>
                <Chip>{t.types[stay.type]}</Chip>
                <Chip>
                  {formatDate(new Date(stay.arrivalDate), locale)} – {formatDate(new Date(stay.departureDate), locale)}
                </Chip>
              </RowFacts>
            </ListRow>
          ))}
        </CompactList>
      )}
      {!readOnly && (
        <Button asChild>
          <NextLink href={`/trips/${tripId}/stays/new`}>
            <actionIcons.add />
            {stays.length === 0 ? t.addFirst : t.add}
          </NextLink>
        </Button>
      )}
    </SectionCard>
  );
}
