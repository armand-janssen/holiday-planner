"use client";

import { Flex, Link, Stack, Text } from "@chakra-ui/react";
import { hasDates, poisByDay, type Poi, type Stay } from "@holiday-planner/shared";
import NextLink from "next/link";
import { useEffect, useRef, useState } from "react";
import { formatStayDates } from "../format.ts";
import { actionIcons, poiIcons, sectionIcons } from "../icons.ts";
import { filtersInUse, matches, NO_STAY, noFilters } from "../list-filter.ts";
import type { Locale, Messages } from "../messages.ts";
import { categoryOf } from "../poi-categories.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { Checkbox } from "./checkbox.tsx";
import { Chip, EmptyState, RowFacts, SectionCard, SectionHeading } from "./layout.tsx";
import { ListFilter } from "./list-filter.tsx";
import { PoiAssignBar } from "./poi-assign-bar.tsx";
import { usePoiCategories } from "./poi-categories.tsx";
import { PoiList } from "./poi-list.tsx";

/**
 * The POIs tab of a trip: all its POIs, in a group per stay that has any, in the order the API gives
 * the stays (by arrival date), then those without a stay, with how far each is from every stay with dates; and,
 * unless `readOnly`, the way to add one. When the trip has a stay with dates too, several can be selected, each
 * with its checkbox or a whole group at once, and assigned to a stay together (`PoiAssignBar`).
 * From 6 POIs the list can be searched and filtered (`ListFilter`): the selection keeps what that hides.
 */
export function TripPois({
  tripId,
  pois,
  stays,
  readOnly,
  locale,
  showOnMap,
  messages,
}: {
  tripId: string;
  pois: Poi[];
  stays: Stay[];
  readOnly: boolean;
  locale: Locale;
  /** The text of each POI's button that shows it on the map. */
  showOnMap: string;
  messages: Pick<Messages, "pois" | "stays" | "map" | "errors">;
}) {
  const t = messages.pois;
  // What a POI can be assigned to and filtered by, and its distances are from.
  const planned = stays.filter(hasDates);
  const categories = usePoiCategories();
  const [chosen, setChosen] = useState(noFilters);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // How many POIs were just assigned to which stay.
  const [assigned, setAssigned] = useState("");
  const [barHeight, setBarHeight] = useState(0);
  const filterButton = useRef<HTMLButtonElement>(null);
  const firstCheckbox = useRef<HTMLInputElement>(null);
  const selectButton = useRef<HTMLButtonElement>(null);
  const wasSelecting = useRef(false);
  // The button that was pressed is gone: a keyboard goes on from here.
  useEffect(() => {
    if (selecting === wasSelecting.current) return;
    wasSelecting.current = selecting;
    // Without a match there is no checkbox.
    (selecting ? (firstCheckbox.current ?? filterButton.current) : selectButton.current)?.focus({ preventScroll: true });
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
  const list = { tripId, showOnMap, mapMessages: messages.map, messages: t, locale, selection };
  const datesOf = (stay: Stay) => formatStayDates(stay, locale, messages.stays.withoutDates);
  // With its dates: a trip can stay at the same place twice.
  const nameOf = (stay: Stay) => `${stay.place.name} (${datesOf(stay)})`;
  const kindOf = (poi: Poi) => categoryOf(categories, poi.category).code;
  const kinds = categories.filter(({ code }) => pois.some((poi) => kindOf(poi) === code)).map(({ code, name, icon }) => ({ code, name, icon: poiIcons[icon] }));
  const filters = filtersInUse(chosen, pois.length, kinds.map(({ code }) => code), planned.map(({ id }) => id));
  const shown = pois.filter((poi) => matches(filters, { ...poi, kind: kindOf(poi) }));
  // Without the ones that are gone from the page's new data.
  const selectedIds = pois.filter(({ id }) => selected.has(id)).map(({ id }) => id);
  const groups = stays.map((stay) => ({ stay, own: poisByDay(shown.filter((poi) => poi.stayId === stay.id)) })).filter(({ own }) => own.length > 0);
  const unassigned = shown.filter((poi) => poi.stayId === null);
  return (
    // In its own tab, which names it.
    <SectionCard
      alignItems="start"
      // What gets the keyboard's focus is scrolled clear of the bar at the bottom: a checkbox's input is a point in the middle of its target.
      css={selecting ? { "& :is(a, input)": { scrollMarginBottom: `${barHeight + 24}px` } } : undefined}
    >
      <ListFilter
        filters={filters}
        onChange={setChosen}
        kindLabel={t.category}
        kinds={kinds}
        stays={
          planned.length > 0
            ? { label: t.stay, ids: planned.map(({ id }) => id), names: { "": t.allStays, ...Object.fromEntries(planned.map((stay) => [stay.id, nameOf(stay)])), [NO_STAY]: t.unassigned } }
            : undefined
        }
        count={shown.length}
        total={pois.length}
        buttonRef={filterButton}
        messages={t}
      />
      {!readOnly && pois.length > 0 && planned.length > 0 && (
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
      {pois.length > 0 && shown.length === 0 && <EmptyState icon={actionIcons.search}>{t.noMatch}</EmptyState>}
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
          {planned.length > 0 && (
            <Text textStyle="sm" color="fg.muted">
              {t.straightLine}
            </Text>
          )}
          <PoiList {...list} pois={unassigned} stays={planned} label={t.unassigned} />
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
          poiIds={selectedIds}
          hidden={selectedIds.filter((id) => !shown.some((poi) => poi.id === id)).length}
          stays={planned}
          stayName={nameOf}
          messages={messages}
          onAssigned={stop}
          onCancel={() => stop()}
          onHeight={setBarHeight}
        />
      )}
    </SectionCard>
  );
}
