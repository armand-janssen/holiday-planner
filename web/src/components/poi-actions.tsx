"use client";

import { Flex, Text } from "@chakra-ui/react";
import type { ApiError, Poi, Stay } from "@holiday-planner/shared";
import { useState } from "react";
import type { Locale, Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { actionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { ConfirmBox } from "./layout.tsx";
import { PlaceMap } from "./place-map.tsx";
import { PoiForm } from "./poi-form.tsx";
import { usePoiMarkers } from "./poi-markers.ts";
import { tabAddress } from "../trip-tabs.ts";

/**
 * A POI on its own page: the map zoomed to it, where its marker can be dragged to move it, and
 * what can be done with it: edit it, or delete it after a confirmation that names it. With
 * `readOnly` (a reader) only the map, with a marker that cannot be dragged.
 */
export function PoiActions({
  tripId,
  stays,
  poi,
  tileUrl,
  messages,
  locale,
  readOnly = false,
}: {
  tripId: string;
  stays: Stay[];
  poi: Poi;
  tileUrl: string;
  messages: Pick<Messages, "pois" | "travelTimes" | "places" | "map" | "errors">;
  locale: Locale;
  readOnly?: boolean;
}) {
  const t = messages.pois;
  const [doing, setDoing] = useState<"edit" | "delete" | null>(null);
  // Why deleting failed, as the message to show.
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { markers, moveFailed } = usePoiMarkers(tripId, [poi], messages, locale, !readOnly);
  const stop = () => {
    setDoing(null);
    setFailed(null);
  };

  async function remove() {
    setBusy(true);
    setFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(`/api/trips/${tripId}/pois/${poi.id}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
      });
      // Not found: someone deleted it already, which is what was asked for.
      if (response.ok || response.status === 404) return loadPage(tabAddress(tripId, "pois"));
      failure = (await response.json()) as ApiError;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setFailed((messages.errors as Record<string, string>)[failure.code] ?? messages.errors.unknown);
    setBusy(false);
  }

  // The form has the place picker's map: the POI's own map makes way for it.
  if (doing === "edit") {
    return <PoiForm tripId={tripId} stays={stays} poi={poi} tileUrl={tileUrl} messages={messages} locale={locale} onCancel={stop} />;
  }
  return (
    <>
      {doing === "delete" ? (
        <ConfirmBox
          // A function, so a name like "$&" is not read as a pattern.
          question={t.deleteConfirm.replace("{name}", () => poi.place.name)}
          error={failed}
        >
          <ActionButton icon={actionIcons.delete} colorPalette="red" loading={busy} onClick={remove}>
            {t.deleteConfirmed}
          </ActionButton>
          <Button variant="outline" disabled={busy} onClick={stop}>
            {t.cancel}
          </Button>
        </ConfirmBox>
      ) : readOnly ? null : (
        <Flex wrap="wrap" gap="2">
          <ActionButton row icon={actionIcons.edit} variant="outline" onClick={() => setDoing("edit")}>
            {t.edit}
          </ActionButton>
          <ActionButton row icon={actionIcons.delete} variant="outline" colorPalette="red" onClick={() => setDoing("delete")}>
            {t.delete}
          </ActionButton>
        </Flex>
      )}
      <PlaceMap tileUrl={tileUrl} messages={messages.map} markers={markers} />
      {moveFailed && (
        <Text role="alert" color="fg.error">
          {moveFailed}
        </Text>
      )}
    </>
  );
}
