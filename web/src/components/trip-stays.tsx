"use client";

import { Link, Stack, Text } from "@chakra-ui/react";
import { hasDates, STAY_TYPES, type Stay, type StayOption } from "@holiday-planner/shared";
import NextLink from "next/link";
import { useRef, useState } from "react";
import { formatStayDates } from "../format.ts";
import { actionIcons, sectionIcons, stayTypeIcons } from "../icons.ts";
import { filtersInUse, foundOption, noFilters } from "../list-filter.ts";
import type { Locale, Messages } from "../messages.ts";
import { Button } from "./button.tsx";
import { GoogleMapsLink } from "./google-maps-link.tsx";
import { Chip, CompactList, EmptyState, ListRow, RowFacts, SectionCard, SectionHeading } from "./layout.tsx";
import { ListFilter } from "./list-filter.tsx";
import { StayChips, StayNotice } from "./option-chips.tsx";
import { ShowOnMapButton } from "./show-on-map-button.tsx";

/**
 * The Stays tab of a trip: its stays in the order the API gives them (by arrival date), and under them those without
 * dates in a group with a heading, each with
 * its name as a link to its page, its type and dates, how it stands with its options (`StayChips`), and at the right edge the button that shows it on the map (not without dates: it is not on it) and its link to Google Maps; and, unless
 * `readOnly`, the way to add one. From 6 stays, with and without dates, the list can be searched and filtered (`ListFilter`).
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
    return option ? [{ stay, option }] : [];
  });
  const planned = shown.filter(({ stay }) => hasDates(stay));
  const withoutDates = shown.filter(({ stay }) => !hasDates(stay));
  const list = (label: string, items: { stay: Stay; option: StayOption }[]) => (
    <CompactList ordered aria-label={label}>
      {items.map(({ stay, option }) => (
        <ListRow
          key={stay.id}
          icon={stayTypeIcons[stay.type]}
          actions={
            <>
              {hasDates(stay) && <ShowOnMapButton kind="stay" id={stay.id} name={stay.place.name} text={showOnMap} />}
              <GoogleMapsLink inList place={stay.place} messages={messages.map} />
            </>
          }
        >
          <RowFacts align="center">
            <Link asChild fontWeight="bold" minW="0" overflowWrap="anywhere">
              <NextLink href={`/trips/${tripId}/stays/${stay.id}`}>{stay.place.name}</NextLink>
            </Link>
            <Chip>{t.types[stay.type]}</Chip>
            <Chip>{formatStayDates(stay, locale, t.withoutDates)}</Chip>
            <StayChips stay={stay} messages={t} />
          </RowFacts>
          <StayNotice stay={stay} messages={t} />
          {!option.chosen && (
            // Why a search finds this stay. A function, so a name like "$&" is not read as a pattern.
            <Text textStyle="sm" color="fg.muted" overflowWrap="anywhere">
              {t.foundByOption.replace("{name}", () => option.place.name)}
            </Text>
          )}
        </ListRow>
      ))}
    </CompactList>
  );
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
        <>
          {planned.length > 0 && list(t.title, planned)}
          {withoutDates.length > 0 && (
            <Stack gap="1" alignSelf="stretch">
              <SectionHeading inCard>{t.withoutDates}</SectionHeading>
              {list(t.withoutDates, withoutDates)}
            </Stack>
          )}
        </>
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
