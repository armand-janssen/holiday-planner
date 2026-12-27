import { Link, Stack, Text } from "@chakra-ui/react";
import { poisByDay, type Poi, type Stay } from "@holiday-planner/shared";
import NextLink from "next/link";
import { formatDate } from "../format.ts";
import { actionIcons, sectionIcons } from "../icons.ts";
import type { Locale, Messages } from "../messages.ts";
import { Button } from "./button.tsx";
import { Chip, EmptyState, RowFacts, SectionCard, SectionHeading } from "./layout.tsx";
import { PoiList } from "./poi-list.tsx";

/**
 * The POIs tab of a trip: all its POIs, in a group per stay that has any, in the order the API gives
 * the stays (by arrival date), then those without a stay, with how far each is from every stay; and,
 * unless `readOnly`, the way to add one.
 */
export function TripPois({
  tripId,
  pois,
  stays,
  readOnly,
  locale,
  messages,
}: {
  tripId: string;
  pois: Poi[];
  stays: Stay[];
  readOnly: boolean;
  locale: Locale;
  messages: Pick<Messages, "pois" | "map">;
}) {
  const t = messages.pois;
  const list = { tripId, mapMessages: messages.map, messages: t, locale };
  const groups = stays.map((stay) => ({ stay, own: poisByDay(pois.filter((poi) => poi.stayId === stay.id)) })).filter(({ own }) => own.length > 0);
  const unassigned = pois.filter((poi) => poi.stayId === null);
  return (
    // In its own tab, which names it.
    <SectionCard alignItems="start">
      {pois.length === 0 && <EmptyState icon={sectionIcons.pois}>{t.empty}</EmptyState>}
      {groups.map(({ stay, own }) => {
        const dates = `${formatDate(new Date(stay.arrivalDate), locale)} – ${formatDate(new Date(stay.departureDate), locale)}`;
        return (
          <Stack key={stay.id} gap="1" alignSelf="stretch">
            <RowFacts align="center">
              <SectionHeading inCard minW="0">
                <Link asChild overflowWrap="anywhere">
                  <NextLink href={`/trips/${tripId}/stays/${stay.id}`}>{stay.place.name}</NextLink>
                </Link>
              </SectionHeading>
              <Chip>{dates}</Chip>
            </RowFacts>
            {/* With its dates: a trip can stay at the same place twice. */}
            <PoiList {...list} pois={own} showDay label={`${stay.place.name} (${dates})`} />
          </Stack>
        );
      })}
      {unassigned.length > 0 && (
        <Stack gap="1" alignSelf="stretch">
          <SectionHeading inCard>{t.unassigned}</SectionHeading>
          {stays.length > 0 && (
            <Text textStyle="sm" color="fg.muted">
              {t.straightLine}
            </Text>
          )}
          <PoiList {...list} pois={unassigned} stays={stays} label={t.unassigned} />
        </Stack>
      )}
      {!readOnly && (
        <Button asChild>
          <NextLink href={`/trips/${tripId}/pois/new`}>
            <actionIcons.add />
            {pois.length === 0 ? t.addFirst : t.add}
          </NextLink>
        </Button>
      )}
    </SectionCard>
  );
}
