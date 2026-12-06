"use client";

import { Flex, Text } from "@chakra-ui/react";
import type { ApiError, Coordinates, Me, Poi, Stay, Trip } from "@holiday-planner/shared";
import { useState } from "react";
import type { Locale, Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { actionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { ConfirmBox } from "./layout.tsx";
import { PlaceMap } from "./place-map.tsx";
import { usePoiMarkers } from "./poi-markers.ts";
import { StayForm } from "./stay-form.tsx";
import { StayReachability } from "./stay-reachability.tsx";
import { tabAddress } from "../trip-tabs.ts";

/**
 * A stay on its own page: the map with it and the POIs assigned to it, and what can be done
 * with it: edit it (with its POIs, which may lose their day), or remove it after a confirmation that names it and says how many POIs
 * lose their stay. Under the map, the tool that draws the area reachable from the stay on it.
 * With `readOnly` (a reader) no editing and no marker to drag; the reachability tool stays.
 */
export function StayActions({
  tripId,
  trip,
  stay,
  pois,
  tileUrl,
  messages,
  locale,
  isochroneMaxMinutes,
  readOnly = false,
}: {
  tripId: string;
  /** The trip's dates, which the form's date fields offer. */
  trip?: Pick<Trip, "startDate" | "endDate">;
  stay: Stay;
  /** The POIs assigned to the stay. */
  pois: Poi[];
  tileUrl: string;
  messages: Pick<Messages, "stays" | "pois" | "travelTimes" | "reachability" | "places" | "map" | "errors">;
  locale: Locale;
  /** The most minutes of a reachability area per mode, from the current user's answer. */
  isochroneMaxMinutes: Me["isochroneMaxMinutes"];
  readOnly?: boolean;
}) {
  const t = messages.stays;
  const [doing, setDoing] = useState<"edit" | "remove" | null>(null);
  // Why the removal failed, as the message to show.
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [area, setArea] = useState<Coordinates[][] | null>(null);
  const { markers, moveFailed } = usePoiMarkers(tripId, pois, messages, locale, !readOnly);
  // Removing the stay keeps its POIs: the question says how many become unassigned.
  const question = pois.length === 0 ? t.removeConfirm : pois.length === 1 ? t.removeConfirmPoi : t.removeConfirmPois;
  const stop = () => {
    setDoing(null);
    setFailed(null);
  };

  async function remove() {
    setBusy(true);
    setFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(`/api/trips/${tripId}/stays/${stay.id}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
      });
      // Not found: someone removed it already, which is what was asked for.
      if (response.ok || response.status === 404) return loadPage(tabAddress(tripId, "stays"));
      failure = (await response.json()) as ApiError;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setFailed((messages.errors as Record<string, string>)[failure.code] ?? messages.errors.unknown);
    setBusy(false);
  }

  // The form has the place picker's map: the stay's own map makes way for it.
  if (doing === "edit") {
    return <StayForm tripId={tripId} trip={trip} stay={stay} pois={pois} tileUrl={tileUrl} messages={messages} locale={locale} onCancel={stop} />;
  }
  return (
    <>
      {doing === "remove" ? (
        <ConfirmBox
          // A function, so a name like "$&" is not read as a pattern.
          question={question.replace("{count}", String(pois.length)).replace("{name}", () => stay.place.name)}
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
          <ActionButton
            row
            icon={actionIcons.edit}
            variant="outline"
            onClick={() => {
              setDoing("edit");
              // The tool starts again with nothing shown after the form, so the map does too.
              setArea(null);
            }}
          >
            {t.edit}
          </ActionButton>
          <ActionButton row icon={actionIcons.remove} variant="outline" colorPalette="red" onClick={() => setDoing("remove")}>
            {t.remove}
          </ActionButton>
        </Flex>
      )}
      <PlaceMap low tileUrl={tileUrl} messages={messages.map} markers={[{ kind: stay.type, place: stay.place }, ...markers]} area={area ?? undefined} />
      {moveFailed && (
        <Text role="alert" color="fg.error">
          {moveFailed}
        </Text>
      )}
      <StayReachability place={stay.place} maxMinutes={isochroneMaxMinutes} messages={messages} onArea={setArea} />
    </>
  );
}
