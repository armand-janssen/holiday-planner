"use client";

import { Flex, Text } from "@chakra-ui/react";
import { hasDates, isCrossing, journey, legEnds, type Coordinates, type Crossing, type Leg, type ListedStay, type TripLegs as Legs } from "@holiday-planner/shared";
import { useState, type ComponentProps } from "react";
import type { Messages } from "../messages.ts";
import { useFetched } from "../use-fetched.ts";
import { rowIcons, sectionIcons } from "../icons.ts";
import { LegFacts, legName, LegsTotal, LegTimesNote } from "./leg-facts.tsx";
import { CompactList, EmptyState, RowButton, SectionCard, selectedFill } from "./layout.tsx";
import { TripHome } from "./trip-home.tsx";
import { TripRoute } from "./trip-route.tsx";
import { useShownPlace } from "./trip-selection.tsx";
import { TripTimeline } from "./trip-timeline.tsx";
import { TripWorkspace } from "./trip-workspace.tsx";

type TripHomeProps = ComponentProps<typeof TripHome>;

/**
 * The trip's map and home (`TripHome`) with the trip's legs: each leg a line on the map, and
 * after it the overview that lists every leg with its distance and travel time, and the total
 * distance. A leg selected in the list or on the map is highlighted in both. The legs are
 * fetched once the page is there, and again when the trip's travel mode, home, stays or crossings change.
 * Until they are there the overview already has its place: the legs by name, as home, the
 * stays and the crossings tell them, so nothing below it moves when the distances arrive. A leg without a route
 * says why in place of its numbers and has no line; when routes are unavailable one notice
 * under the total says so, and the total is "at least" the legs that have a route. When the API
 * refuses or fails (no session, no such trip, an error of its own) its message takes the place
 * of the total, and the legs keep their names without numbers.
 *
 * Above the legs is the route tool (`TripRoute`): the route it calculates between
 * two places of the trip is drawn on the map until another is calculated. It is kept here only,
 * in the page: gone after a reload, and gone when a place of the trip is somewhere else.
 *
 * The map is beside or above the tabs of the trip (`TripWorkspace`): first the timeline
 * (`TripTimeline`), from the same legs, whose "show on map" chooses a stay or a crossing on the map; then the
 * route tool and the legs; then `tabs`. A stay or crossing chosen on the strip in the page's header
 * (`TripSelection`) opens the timeline there and is chosen on the map.
 * Stays without dates are on the map only, and the empty timeline says that there are some.
 */
export function TripLegs({
  messages,
  crossings,
  tabs = [],
  tabsLabel = "",
  ...props
}: Omit<TripHomeProps, "messages" | "lines" | "route" | "stays" | "crossings" | "selectedStay" | "selectedCrossing" | "selectedPoi"> & {
  stays: ListedStay[];
  /** The trip's crossings, in the order the API gives them. */
  crossings: Crossing[];
  messages: TripHomeProps["messages"] & Pick<Messages, "legs" | "route" | "timeline" | "stays" | "days" | "crossings">;
  /** The tabs after the route's, made by the page. */
  tabs?: ComponentProps<typeof TripWorkspace>["tabs"];
  /** The name of the list of tabs. */
  tabsLabel?: string;
}) {
  const { trip, pois, locale, readOnly } = props;
  const t = messages.legs;
  const stays = props.stays.filter(hasDates);
  const steps = journey(stays, crossings);
  // Where each step is: a stay its place, a crossing its two harbours.
  const stops = steps.map((step) => (isCrossing(step) ? [step.from, step.to] : [step.place]));
  // Everything the legs are made from: when it changes, what was fetched is no longer the trip's.
  const key = JSON.stringify([trip.id, trip.travelMode, trip.home, stops]);
  const answer = useFetched<Legs>(`/api/trips/${trip.id}/legs`, key);
  const [selected, setSelected] = useState<{ key: string; index: number } | null>(null);
  // What a route can go between: home, the stays and the harbours in the order of the journey, and the POIs. A route belongs to the places as they were when it was calculated.
  const places = [...(trip.home ? [trip.home] : []), ...stops.flat(), ...pois.map((poi) => poi.place)];
  const placesKey = JSON.stringify(places);
  const [route, setRoute] = useState<{ key: string; line: Coordinates[] } | null>(null);
  // The stay, crossing or POI chosen with "show on map" or on the strip.
  const { shown, show } = useShownPlace();
  const opened = shown?.open ? shown : undefined;

  const ends = legEnds(trip.home, steps);
  // The API's own refusal or failure, in words.
  const error =
    answer && answer !== "failed" && "code" in answer ? ((messages.errors as Record<string, string>)[answer.code] ?? messages.errors.unknown) : null;
  // Without an answer no route can be had right now: every leg is unavailable.
  const legs: Legs | null =
    answer === "failed"
      ? { legs: ends.map((leg) => ({ ...leg, status: "unavailable" })), totalDistanceMeters: 0, totalIncomplete: ends.length > 0 }
      : answer && "legs" in answer
        ? answer
        : null;
  const isSelected = (index: number) => selected?.key === key && selected.index === index;
  const select = (index: number) => setSelected(isSelected(index) ? null : { key, index });
  // What is listed: the legs as they were answered, and until then the legs by their ends alone.
  const listed: (Leg | Pick<Leg, "from" | "to">)[] = legs?.legs ?? ends;

  const map = (
    <TripHome
      // Every stay: one without dates is on the map too.
      {...props}
      crossings={crossings}
      messages={messages}
      // A leg without a route has no line.
      lines={legs?.legs.flatMap((leg, index) =>
        "geometry" in leg ? [{ points: leg.geometry, selected: isSelected(index), onSelect: () => select(index) }] : [],
      )}
      route={route?.key === placesKey ? route.line : undefined}
      selectedStay={shown?.kind === "stay" ? shown : undefined}
      selectedCrossing={shown?.kind === "crossing" ? shown : undefined}
      selectedPoi={shown?.kind === "poi" ? shown : undefined}
    />
  );
  const timelineTab = (
    <TripTimeline
      trip={trip}
      stays={props.stays}
      crossings={crossings}
      pois={pois}
      legs={legs}
      error={error}
      readOnly={!!readOnly}
      locale={locale}
      messages={messages}
      scrollTo={opened}
      onShowOnMap={(id, kind) => show(kind, id, false)}
    />
  );
  const routeTab = (
    <>
      {/* Made anew when a place changes: its choices and its answer were about the places as they were. */}
      <TripRoute key={placesKey} places={places} messages={messages} locale={locale} readOnly={readOnly} onRoute={(line) => setRoute(line && { key: placesKey, line })} />
      <SectionCard title={t.title} icon={sectionIcons.legs}>
        {listed.length > 0 && <LegTimesNote travelMode={trip.travelMode} messages={t} />}
        {listed.length === 0 ? (
          <EmptyState icon={sectionIcons.legs}>{t.empty}</EmptyState>
        ) : (
          <CompactList ordered aria-label={t.title}>
            {listed.map((leg, index) => (
              // Highlighted by more than colour: a bar at its start and bold text.
              <RowButton
                key={index}
                icon={rowIcons.leg}
                borderStartWidth={isSelected(index) ? "4px" : "0"}
                borderStartColor="fg"
                // Not dimmed when it has no route: its message must be as readable as the numbers.
                disabled={!legs}
                aria-pressed={isSelected(index)}
                fontWeight={isSelected(index) ? "bold" : "normal"}
                bg={isSelected(index) ? selectedFill : undefined}
                onClick={() => select(index)}
              >
                {/* How wide the numbers are never decides how high the leg is: on a narrow screen they have a line of their own under
                    the name, which their placeholders already take; on a wider one a column of a fixed width beside it. */}
                <Flex as="span" flex="1" minW="0" direction={{ base: "column", md: "row" }} columnGap="3" rowGap="1" align={{ base: "start", md: "center" }}>
                  <Text as="span" flex="1" minW="0" overflowWrap="anywhere">
                    {legName(leg, t)}
                  </Text>
                  <Flex as="span" w={{ md: "11rem" }} flexShrink="0" justify={{ md: "end" }} columnGap="2" wrap="wrap" textAlign={{ md: "end" }}>
                    <LegFacts leg={leg} error={!!error} locale={locale} messages={t} />
                  </Flex>
                </Flex>
              </RowButton>
            ))}
          </CompactList>
        )}
        <LegsTotal legs={legs} error={error} locale={locale} messages={t} />
      </SectionCard>
    </>
  );
  return (
    <TripWorkspace
      tripId={trip.id}
      map={map}
      tabs={[{ value: "timeline", label: messages.timeline.title, content: timelineTab }, { value: "route", label: messages.route.title, content: routeTab }, ...tabs]}
      label={tabsLabel}
      open={opened && { tab: "timeline", count: opened.count }}
    />
  );
}
