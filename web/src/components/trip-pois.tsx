"use client";

import { Flex, Link, Stack, Text } from "@chakra-ui/react";
import { poisByDay, type Poi, type Stay } from "@holiday-planner/shared";
import NextLink from "next/link";
import { useEffect, useRef, useState } from "react";
import { formatDate } from "../format.ts";
import { actionIcons, sectionIcons } from "../icons.ts";
import type { Locale, Messages } from "../messages.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { Checkbox } from "./checkbox.tsx";
import { Chip, EmptyState, RowFacts, SectionCard, SectionHeading } from "./layout.tsx";
import { PoiAssignBar } from "./poi-assign-bar.tsx";
import { PoiList } from "./poi-list.tsx";

/**
 * The POIs tab of a trip: all its POIs, in a group per stay that has any, in the order the API gives
 * the stays (by arrival date), then those without a stay, with how far each is from every stay; and,
 * unless `readOnly`, the way to add one. When the trip has a stay too, several can be selected, each
 * with its checkbox or a whole group at once, and assigned to a stay together (`PoiAssignBar`).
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
  messages: Pick<Messages, "pois" | "map" | "errors" | "timeline">;
}) {
  const t = messages.pois;
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // How many POIs were just assigned to which stay.
  const [assigned, setAssigned] = useState("");
  const firstCheckbox = useRef<HTMLInputElement>(null);
  const selectButton = useRef<HTMLButtonElement>(null);
  const wasSelecting = useRef(false);
  // The button that was pressed is gone: a keyboard goes on from here.
  useEffect(() => {
    if (selecting === wasSelecting.current) return;
    wasSelecting.current = selecting;
    (selecting ? firstCheckbox : selectButton).current?.focus({ preventScroll: true });
    // The message is beside the button. Asked for by itself: Safari does not scroll to what gets the focus this way.
    if (assigned) selectButton.current?.scrollIntoView({ block: "nearest" });
  }, [selecting, assigned]);
  const select = (ids: string[], on: boolean) =>
    setSelected((before) => {
      const after = new Set(before);
      for (const id of ids) if (on) after.add(id); else after.delete(id);
      return after;
    });
  const stop = (message = "") => {
    setSelecting(false);
    setSelected(new Set());
    setAssigned(message);
  };
  /** The checkbox of a group: selects all of `own`, or clears them when all are selected. */
  const groupCheckbox = (label: string, own: Poi[], first: boolean) => {
    const count = own.filter(({ id }) => selected.has(id)).length;
    const all = count === own.length;
    return (
      <Checkbox
        ref={first ? firstCheckbox : undefined}
        // A function, so a name like "$&" is not read as a pattern.
        label={t.selectGroup.replace("{group}", () => label)}
        checked={all || (count > 0 && "indeterminate")}
        onChange={() => select(own.map(({ id }) => id), !all)}
      />
    );
  };
  const selection = selecting ? { selected, toggle: (id: string) => select([id], !selected.has(id)) } : undefined;
  const list = { tripId, showOnMap: messages.timeline.showOnMap, mapMessages: messages.map, messages: t, locale, selection };
  const datesOf = (stay: Stay) => `${formatDate(new Date(stay.arrivalDate), locale)} – ${formatDate(new Date(stay.departureDate), locale)}`;
  // With its dates: a trip can stay at the same place twice.
  const nameOf = (stay: Stay) => `${stay.place.name} (${datesOf(stay)})`;
  const groups = stays.map((stay) => ({ stay, own: poisByDay(pois.filter((poi) => poi.stayId === stay.id)) })).filter(({ own }) => own.length > 0);
  const unassigned = pois.filter((poi) => poi.stayId === null);
  return (
    // In its own tab, which names it.
    <SectionCard
      alignItems="start"
      // What gets the keyboard's focus is scrolled clear of the bar at the bottom.
      css={selecting ? { "& :is(a, input)": { scrollMarginBottom: "10rem" } } : undefined}
    >
      {!readOnly && pois.length > 0 && stays.length > 0 && (
        <Flex wrap="wrap" align="center" columnGap="3" rowGap="1">
          {!selecting && (
            <ActionButton
              ref={selectButton}
              icon={actionIcons.select}
              variant="outline"
              onClick={() => {
                setSelecting(true);
                setAssigned("");
              }}
            >
              {t.select}
            </ActionButton>
          )}
          <Text role="status">{assigned}</Text>
        </Flex>
      )}
      {pois.length === 0 && <EmptyState icon={sectionIcons.pois}>{t.empty}</EmptyState>}
      {groups.map(({ stay, own }, index) => (
        <Stack key={stay.id} gap="1" alignSelf="stretch">
          <Flex align="center">
            {selecting && groupCheckbox(nameOf(stay), own, index === 0)}
            <RowFacts align="center">
              <SectionHeading inCard minW="0">
                <Link asChild overflowWrap="anywhere">
                  <NextLink href={`/trips/${tripId}/stays/${stay.id}`}>{stay.place.name}</NextLink>
                </Link>
              </SectionHeading>
              <Chip>{datesOf(stay)}</Chip>
            </RowFacts>
          </Flex>
          <PoiList {...list} pois={own} showDay label={nameOf(stay)} />
        </Stack>
      ))}
      {unassigned.length > 0 && (
        <Stack gap="1" alignSelf="stretch">
          <Flex align="center">
            {selecting && groupCheckbox(t.unassigned, unassigned, groups.length === 0)}
            <SectionHeading inCard>{t.unassigned}</SectionHeading>
          </Flex>
          {stays.length > 0 && (
            <Text textStyle="sm" color="fg.muted">
              {t.straightLine}
            </Text>
          )}
          <PoiList {...list} pois={unassigned} stays={stays} label={t.unassigned} />
        </Stack>
      )}
      {!readOnly && !selecting && (
        <Button asChild>
          <NextLink href={`/trips/${tripId}/pois/new`}>
            <actionIcons.add />
            {pois.length === 0 ? t.addFirst : t.add}
          </NextLink>
        </Button>
      )}
      {selecting && (
        <PoiAssignBar
          tripId={tripId}
          // Without the ones that are gone from the page's new data.
          poiIds={pois.filter(({ id }) => selected.has(id)).map(({ id }) => id)}
          stays={stays}
          stayName={nameOf}
          messages={messages}
          onAssigned={stop}
          onCancel={() => stop()}
        />
      )}
    </SectionCard>
  );
}
