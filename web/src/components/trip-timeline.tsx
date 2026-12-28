"use client";

import { Flex, Link, Stack, Text, VisuallyHidden } from "@chakra-ui/react";
import { hasDates, journey, legEnds, poisOfDay, stayDays, tripTimeline, type Crossing, type ListedStay, type Poi, type Trip, type TripLegs as Legs, type WithDates } from "@holiday-planner/shared";
import NextLink from "next/link";
import { useEffect } from "react";
import { formatDate, formatDateRange } from "../format.ts";
import { actionIcons, homeIcon, poiIcons, rowIcons, sectionIcons, stayTypeIcons, travelModeIcons } from "../icons.ts";
import type { Locale, Messages } from "../messages.ts";
import { categoryOf } from "../poi-categories.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { CrossingFacts } from "./crossing-facts.tsx";
import { HeaderImage } from "./header-image.tsx";
import { Card, cardStrip, Chip, CompactList, Connector, EmptyState, ListRow, RowFacts, SectionCard, SectionHeading, SubHeading, Timeline, TimelineStep } from "./layout.tsx";
import { LegFacts, legName, LegsTotal, LegTimesNote } from "./leg-facts.tsx";
import { StayChips, StayNotice } from "./option-chips.tsx";
import { usePoiCategories } from "./poi-categories.tsx";
import { useActionLabels } from "./provider.tsx";
import type { ShownKind, ShownPlace } from "./trip-selection.tsx";

type Props = {
  trip: Trip;
  /** The trip's stays, with the picture stored for each. Those without dates are not on the timeline. */
  stays: ListedStay[];
  /** The trip's crossings, in the order the API gives them. */
  crossings: Crossing[];
  pois: Poi[];
  /** The trip's legs as `TripLegs` fetched them; null until they are there, or when they were refused. */
  legs: Legs | null;
  /** Why the legs were refused, in words. */
  error: string | null;
  readOnly: boolean;
  locale: Locale;
  messages: Pick<Messages, "timeline" | "legs" | "stays" | "days" | "crossings">;
  /** Chooses the stay, or the crossing, with this id on the map. */
  onShowOnMap: (id: string, kind: ShownKind) => void;
  /** A stay or crossing to scroll to, counted, so choosing it again scrolls to it again (the strip, FR-83). */
  scrollTo?: Pick<ShownPlace, "kind" | "id" | "count">;
};

/**
 * The Timeline tab of a trip (FR-83): the journey from home through each stay and crossing in date
 * order back home (`tripTimeline`). Each leg is a connector with the travel mode's icon and its numbers
 * (`LegFacts`); each stay a card with its name as the link to its page, its type, dates and nights,
 * how it stands with its options (`StayChips`), its stored picture and its POIs per day; each crossing a card with its harbours as the link to
 * its page and its facts (`CrossingFacts`); each gap the nights neither has, with, unless
 * `readOnly`, the ways to add a stay and a crossing there. Home again last, with the total of the legs.
 * Without stays with dates and crossings, the empty state, which says so when there are stays without.
 */
export function TripTimeline({ trip, stays: allStays, crossings, pois, legs, error, readOnly, locale, messages, onShowOnMap, scrollTo }: Props) {
  const t = messages.timeline;
  const stays = allStays.filter(hasDates);
  const categories = usePoiCategories();
  // With its text the action is wide: on a phone it goes under the name, so a long name has the card's whole width.
  const actionBelow = useActionLabels() === "icon-text";
  useEffect(() => {
    if (!scrollTo) return;
    let frame = 0;
    // The tab's panel shows a moment after its tab is chosen: until then nothing in it can be scrolled to.
    const scroll = (tries: number) => {
      const step = document.querySelector(`[data-timeline-${scrollTo.kind}="${CSS.escape(scrollTo.id)}"]`);
      if (!step?.closest("[hidden]") || tries === 0) step?.scrollIntoView({ block: "nearest" });
      else frame = requestAnimationFrame(() => scroll(tries - 1));
    };
    scroll(10);
    return () => cancelAnimationFrame(frame);
  }, [scrollTo]);
  const date = (day: string) => formatDate(new Date(day), locale);
  const count = (one: string, many: string, number: number) => (number === 1 ? one : many.replace("{count}", String(number)));
  // In words of its own: the Route tab's total is on the page too, hidden.
  const total = <LegsTotal legs={legs} error={error} locale={locale} messages={{ ...messages.legs, total: t.total, totalAtLeast: t.totalAtLeast }} />;

  if (stays.length === 0 && crossings.length === 0)
    return (
      // In its own tab, which names it.
      <SectionCard alignItems="start">
        <EmptyState icon={sectionIcons.stays}>{allStays.length === 0 ? t.empty : t.emptyWithoutDates}</EmptyState>
        {!readOnly && (
          <Button asChild>
            <NextLink href={`/trips/${trip.id}/stays/new`}>
              <actionIcons.add />
              {allStays.length === 0 ? messages.stays.addFirst : messages.stays.add}
            </NextLink>
          </Button>
        )}
      </SectionCard>
    );

  // Until the legs are there, a leg by its ends alone, so nothing moves when the numbers come.
  const ends = legEnds(trip.home, journey(stays, crossings));
  const cardTitle = (name: string, page: string, showOnMap: () => void) => (
    <Flex direction={actionBelow ? { base: "column", sm: "row" } : "row"} align={actionBelow ? { base: "start", sm: "center" } : "center"} gap="2">
      <SectionHeading inCard flex="1" minW="0" overflowWrap="anywhere">
        <Link asChild overflowWrap="anywhere">
          <NextLink href={`/trips/${trip.id}/${page}`}>{name}</NextLink>
        </Link>
      </SectionHeading>
      <ActionButton row icon={actionIcons.showOnMap} variant="outline" aria-label={`${t.showOnMap}: ${name}`} onClick={showOnMap}>
        {t.showOnMap}
      </ActionButton>
    </Flex>
  );
  const stayCard = (stay: WithDates<ListedStay>, nights: number) => {
    const own = pois.filter((poi) => poi.stayId === stay.id);
    const days = stayDays(stay)
      .map((day) => ({ day, name: date(day), planned: poisOfDay(own, day) }))
      .filter(({ planned }) => planned.length > 0);
    const withoutDay = own.filter((poi) => poi.day === null);
    const groups = [...days, ...(withoutDay.length > 0 ? [{ day: "", name: messages.days.noDay, planned: withoutDay }] : [])];
    return (
      <Card gap="2">
        {stay.picture && (
          <HeaderImage
            src={`/api/trips/${trip.id}/stays/${stay.id}/${stay.picture === "place" ? "picture" : "example-photo/file"}`}
            position="center"
            lazy
            {...cardStrip}
          />
        )}
        {cardTitle(stay.place.name, `stays/${stay.id}`, () => onShowOnMap(stay.id, "stay"))}
        <RowFacts align="center" columnGap="2" rowGap="1">
          <Chip>{messages.stays.types[stay.type]}</Chip>
          <Chip>{formatDateRange(stay.arrivalDate, stay.departureDate, locale)}</Chip>
          <Chip>{count(t.night, t.nights, nights)}</Chip>
          <StayChips stay={stay} messages={messages.stays} />
        </RowFacts>
        <StayNotice stay={stay} messages={messages.stays} />
        {groups.map(({ day, name, planned }) => (
          <Stack key={day} gap="1">
            <SubHeading size="xs" color="fg.muted">
              {name}
            </SubHeading>
            <CompactList ordered={day !== ""} aria-label={name} textStyle="sm">
              {planned.map((poi) => (
                <ListRow key={poi.id} icon={poiIcons[categoryOf(categories, poi.category).icon]}>
                  <Link asChild overflowWrap="anywhere" minW="0">
                    <NextLink href={`/trips/${trip.id}/pois/${poi.id}`}>{poi.place.name}</NextLink>
                  </Link>
                </ListRow>
              ))}
            </CompactList>
          </Stack>
        ))}
      </Card>
    );
  };

  const items = tripTimeline(trip, stays, !!trip.home, crossings);
  return (
    // In its own tab, which names it.
    <SectionCard>
      {ends.length > 0 && <LegTimesNote travelMode={trip.travelMode} messages={messages.legs} />}
      <Timeline aria-label={t.label}>
        {items.map((step, index) => {
          if (step.kind === "home")
            return (
              <TimelineStep key={index} icon={homeIcon}>
                <Text fontWeight="bold" overflowWrap="anywhere">
                  {trip.home!.name}
                </Text>
                {/* Home again, last: the whole journey's distance. */}
                {index === items.length - 1 && total}
              </TimelineStep>
            );
          if (step.kind === "leg") {
            const leg = legs?.legs[step.index] ?? ends[step.index]!;
            return (
              <Connector key={index} icon={travelModeIcons[trip.travelMode]}>
                <VisuallyHidden>{legName(leg, messages.legs)}</VisuallyHidden>
                <LegFacts leg={leg} error={!!error} locale={locale} messages={messages.legs} />
              </Connector>
            );
          }
          if (step.kind === "gap")
            return (
              <TimelineStep key={index} icon={rowIcons.gap} muted>
                <RowFacts align="center" columnGap="2" rowGap="1">
                  <Text color="fg.muted">{count(t.gapDay, t.gapDays, step.nights)}</Text>
                  <Chip>{formatDateRange(step.arrivalDate, step.departureDate, locale)}</Chip>
                  {!readOnly &&
                    ([["stays", t.addHere], ["crossings", t.addCrossingHere]] as const).map(([what, text]) => (
                      // On a narrow phone the text is wider than the card: it wraps instead of making the page scroll sideways.
                      <Button key={what} asChild variant="outline" h="auto" minH="9" maxW="full" py="1" whiteSpace="normal" textAlign="start">
                        <NextLink href={`/trips/${trip.id}/${what}/new?arrival=${step.arrivalDate}&departure=${step.departureDate}`}>
                          <actionIcons.add />
                          {text}
                        </NextLink>
                      </Button>
                    ))}
                </RowFacts>
              </TimelineStep>
            );
          if (step.kind === "crossing")
            return (
              <TimelineStep key={index} icon={rowIcons.crossing} data-timeline-crossing={step.crossing.id}>
                <Card gap="2">
                  {cardTitle(legName(step.crossing, messages.legs), `crossings/${step.crossing.id}`, () => onShowOnMap(step.crossing.id, "crossing"))}
                  <RowFacts columnGap="2" rowGap="1">
                    {/* What the icon says: without it a screen reader hears one more drive. */}
                    <VisuallyHidden>{messages.crossings.crossing}</VisuallyHidden>
                    <CrossingFacts crossing={step.crossing} locale={locale} messages={messages.crossings} />
                  </RowFacts>
                </Card>
              </TimelineStep>
            );
          return (
            <TimelineStep key={index} icon={stayTypeIcons[step.stay.type]} data-timeline-stay={step.stay.id}>
              {stayCard(step.stay, step.nights)}
            </TimelineStep>
          );
        })}
      </Timeline>
      {/* Without a home there is no home to end with: the total after the last step. */}
      {!trip.home && total}
    </SectionCard>
  );
}
