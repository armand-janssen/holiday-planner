"use client";

import { Box, Flex, Text } from "@chakra-ui/react";
import { MAX_OPTIONS, chosenOption, type Coordinates, type CrossingDates, type Me, type Place, type Poi, type Stay, type StayDates, type StayOption, type TravelMode, type TripDates } from "@holiday-planner/shared";
import { useEffect, useRef, useState } from "react";
import type { Locale, Messages } from "../messages.ts";
import { actionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { ConfirmBox, PageStack, SectionHeading } from "./layout.tsx";
import { PlaceMap } from "./place-map.tsx";
import { usePoiMarkers } from "./poi-markers.ts";
import { StayForm } from "./stay-form.tsx";
import { ChooseOption, StayOptions } from "./stay-options.tsx";
import { StayReachability } from "./stay-reachability.tsx";
import { tabAddress } from "../trip-tabs.ts";
import { useRemoval } from "../use-removal.ts";

/**
 * A stay on its own page: the map with it, its other options (each to choose from its popup) and the POIs assigned to it, and what can be done
 * with it: edit it (with its POIs, which may lose their day), or remove it after a confirmation that names it and says how many POIs
 * lose their stay and how many other options go with it. With several options, the card with them; and the way to add one. Under the map, the tool that draws the area reachable from the stay on it.
 * With `readOnly` (a reader) no editing and no option to choose, no marker to drag; the reachability tool stays.
 */
export function StayActions({
  tripId,
  trip,
  stays,
  crossings,
  stay,
  around,
  travelMode,
  pois,
  tileUrl,
  messages,
  locale,
  isochroneMaxMinutes,
  readOnly = false,
}: {
  tripId: string;
  /** The trip's dates, which the form's date fields offer. */
  trip?: TripDates;
  /** The dates of the trip's stays and crossings: what a stay without dates starts with when it gets them. */
  stays?: StayDates[];
  crossings?: CrossingDates[];
  stay: Stay;
  /** The places the journey comes from to the stay and goes on to, and how the trip drives: what its options are compared by. */
  around: { before: Place | null; after: Place | null };
  travelMode: TravelMode;
  /** The POIs assigned to the stay. */
  pois: Poi[];
  tileUrl: string;
  messages: Pick<Messages, "stays" | "legs" | "pois" | "travelTimes" | "reachability" | "places" | "map" | "errors">;
  locale: Locale;
  /** The most minutes of a reachability area per mode, from the current user's answer. */
  isochroneMaxMinutes: Me["isochroneMaxMinutes"];
  readOnly?: boolean;
}) {
  const t = messages.stays;
  const [doing, setDoing] = useState<"edit" | "remove" | "new" | StayOption | null>(null);
  const form = useRef<HTMLDivElement>(null);
  const editing = doing !== null && doing !== "remove";
  // The form comes in place of what was pressed, which can be far down the list of options: a keyboard goes on in it, and its start is in sight.
  useEffect(() => {
    const start = editing ? form.current : null;
    start?.focus({ preventScroll: true });
    if (start && start.getBoundingClientRect().top < 0) start.scrollIntoView();
  }, [editing]);
  const { busy, failed, remove, clearFailed } = useRemoval(`/api/trips/${tripId}/stays/${stay.id}`, tabAddress(tripId, "stays"), messages.errors);
  const chosenId = chosenOption(stay).id;
  // With the option it is the area of: it is not shown for another one.
  const [area, setArea] = useState<{ of: string; rings: Coordinates[][] } | null>(null);
  const { markers, moveFailed } = usePoiMarkers(tripId, pois, [stay], messages, locale, !readOnly);
  // Removing the stay keeps its POIs: the question says how many become unassigned.
  const question = pois.length === 0 ? t.removeConfirm : pois.length === 1 ? t.removeConfirmPoi : t.removeConfirmPois;
  const others = stay.options.filter((option) => !option.chosen);
  const withOptions = others.length === 0 ? "" : ` ${(others.length === 1 ? t.removeWithOption : t.removeWithOptions).replace("{count}", String(others.length))}`;
  const open = (what: "edit" | "new" | StayOption) => {
    setDoing(what);
    // The tool starts again with nothing shown after the form, so the map does too.
    setArea(null);
  };
  const stop = () => {
    setDoing(null);
    clearFailed();
  };

  // The form has the place picker's map: the stay's own map makes way for it.
  if (editing) {
    const option = doing === "edit" ? undefined : doing;
    return (
      <Box ref={form} tabIndex={-1} outline="none">
        <PageStack>
          {option && <SectionHeading>{option === "new" ? t.newOption : t.editOption}</SectionHeading>}
          <StayForm tripId={tripId} trip={trip} stays={stays} crossings={crossings} stay={stay} option={option} pois={option ? [] : pois} tileUrl={tileUrl} messages={messages} locale={locale} onCancel={stop} />
        </PageStack>
      </Box>
    );
  }
  const addOption = !readOnly && stay.options.length < MAX_OPTIONS && (
    <ActionButton icon={actionIcons.add} variant="outline" onClick={() => open("new")}>
      {t.addOption}
    </ActionButton>
  );
  return (
    <>
      {doing === "remove" ? (
        <ConfirmBox
          // A function, so a name like "$&" is not read as a pattern.
          question={question.replace("{count}", String(pois.length)).replace("{name}", () => stay.place.name) + withOptions}
          error={failed}
        >
          <ActionButton icon={actionIcons.remove} colorPalette="red" loading={busy} onClick={remove}>
            {t.removeConfirmed}
          </ActionButton>
          <Button variant="outline" disabled={busy} onClick={stop}>
            {t.cancel}
          </Button>
        </ConfirmBox>
      ) : readOnly ? null : (
        <Flex wrap="wrap" gap="2">
          <ActionButton row icon={actionIcons.edit} variant="outline" onClick={() => open("edit")}>
            {t.edit}
          </ActionButton>
          <ActionButton row icon={actionIcons.remove} variant="outline" colorPalette="red" onClick={() => setDoing("remove")}>
            {t.remove}
          </ActionButton>
          {others.length === 0 && addOption}
        </Flex>
      )}
      {others.length > 0 && (
        <StayOptions
          tripId={tripId}
          stay={stay}
          around={around}
          travelMode={travelMode}
          messages={messages}
          locale={locale}
          // The chosen one is changed with the stay, its dates included.
          onEdit={readOnly ? undefined : (option) => open(option.chosen ? "edit" : option)}
        >
          {addOption || (!readOnly && <Text color="fg.muted">{messages.errors.too_many_options}</Text>)}
        </StayOptions>
      )}
      <PlaceMap
        low
        tileUrl={tileUrl}
        messages={messages.map}
        markers={[
          // Before the chosen one, which is then on top where they are at one place.
          ...others.map((option) => ({
            kind: `option-${option.type}` as const,
            id: option.id,
            place: option.place,
            action: !readOnly && <ChooseOption size="xs" tripId={tripId} stayId={stay.id} option={option} messages={messages} />,
          })),
          { kind: stay.type, place: stay.place },
          ...markers,
        ]}
        area={area?.of === chosenId ? area.rings : undefined}
      />
      {moveFailed && (
        <Text role="alert" color="fg.error">
          {moveFailed}
        </Text>
      )}
      <StayReachability key={chosenId} place={stay.place} maxMinutes={isochroneMaxMinutes} messages={messages} onArea={(rings) => setArea(rings && { of: chosenId, rings })} />
    </>
  );
}
