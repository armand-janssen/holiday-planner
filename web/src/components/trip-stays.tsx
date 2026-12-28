"use client";

import { Link, Text } from "@chakra-ui/react";
import { STAY_TYPES, type Stay } from "@holiday-planner/shared";
import NextLink from "next/link";
import { useRef, useState } from "react";
import { formatDateRange } from "../format.ts";
import { actionIcons, sectionIcons, stayTypeIcons } from "../icons.ts";
import { filtersInUse, foundOption, noFilters } from "../list-filter.ts";
import type { Locale, Messages } from "../messages.ts";
import { Button } from "./button.tsx";
import { GoogleMapsLink } from "./google-maps-link.tsx";
import { Chip, CompactList, EmptyState, ListRow, RowFacts, SectionCard } from "./layout.tsx";
import { ListFilter } from "./list-filter.tsx";
import { StayChips, StayNotice } from "./option-chips.tsx";
import { ShowOnMapButton } from "./show-on-map-button.tsx";

/**
 * The Stays tab of a trip: its stays in the order the API gives them (by arrival date), each with
 * its name as a link to its page, its type and dates, how it stands with its options (`StayChips`), and at the right edge the button that shows it on the map and its link to Google Maps; and, unless
 * `readOnly`, the way to add one. From 6 stays the list can be searched and filtered (`ListFilter`).
 */
export function TripStays({
  tripId,
  stays,
  readOnly,
  locale,
  showOnMap,
  messages,
}: {
  tripId: string;
  stays: Stay[];
  readOnly: boolean;
  locale: Locale;
  /** The text of each stay's button that shows it on the map. */
  showOnMap: string;
  messages: Pick<Messages, "stays" | "map">;
}) {
  const t = messages.stays;
  const [chosen, setChosen] = useState(noFilters);
  const filterButton = useRef<HTMLButtonElement>(null);
  const types = STAY_TYPES.filter((type) => stays.some((stay) => stay.type === type));
  const filters = filtersInUse(chosen, stays.length, types);
  const shown = stays.flatMap((stay) => {
    const option = foundOption(filters, stay);
    return option ? [{ stay, also: option.chosen ? null : option.place.name }] : [];
  });
  return (
    // In its own tab, which names it.
    <SectionCard alignItems="start">
      <ListFilter
        filters={filters}
        onChange={setChosen}
        kindLabel={t.type}
        kinds={types.map((type) => ({ code: type, name: t.types[type], icon: stayTypeIcons[type] }))}
        count={shown.length}
        total={stays.length}
        buttonRef={filterButton}
        messages={t}
      />
      {stays.length === 0 ? (
        <EmptyState icon={sectionIcons.stays}>{t.empty}</EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState icon={actionIcons.search}>{t.noMatch}</EmptyState>
      ) : (
        <CompactList ordered aria-label={t.title}>
          {shown.map(({ stay, also }) => (
            <ListRow
              key={stay.id}
              icon={stayTypeIcons[stay.type]}
              actions={
                <>
                  <ShowOnMapButton kind="stay" id={stay.id} name={stay.place.name} text={showOnMap} />
                  <GoogleMapsLink inList place={stay.place} messages={messages.map} />
                </>
              }
            >
              <RowFacts align="center">
                <Link asChild fontWeight="bold" minW="0" overflowWrap="anywhere">
                  <NextLink href={`/trips/${tripId}/stays/${stay.id}`}>{stay.place.name}</NextLink>
                </Link>
                <Chip>{t.types[stay.type]}</Chip>
                <Chip>{formatDateRange(stay.arrivalDate, stay.departureDate, locale)}</Chip>
                <StayChips stay={stay} messages={t} />
              </RowFacts>
              <StayNotice stay={stay} messages={t} />
              {also !== null && (
                // Why a search finds this stay. A function, so a name like "$&" is not read as a pattern.
                <Text textStyle="sm" color="fg.muted" overflowWrap="anywhere">
                  {t.foundByOption.replace("{name}", () => also)}
                </Text>
              )}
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
