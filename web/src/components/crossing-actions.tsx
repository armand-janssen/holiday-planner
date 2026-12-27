"use client";

import { Flex } from "@chakra-ui/react";
import type { ApiError, Crossing } from "@holiday-planner/shared";
import { useState } from "react";
import { actionIcons } from "../icons.ts";
import type { Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { tabAddress } from "../trip-tabs.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { ConfirmBox } from "./layout.tsx";
import { legName } from "./leg-facts.tsx";
import { PlaceMap } from "./place-map.tsx";

/**
 * A crossing on its own page: the map with both harbours, and the way to remove it, after a
 * confirmation that names it. With `readOnly` (a reader) only the map.
 */
export function CrossingActions({
  tripId,
  crossing,
  tileUrl,
  messages,
  readOnly = false,
}: {
  tripId: string;
  crossing: Crossing;
  tileUrl: string;
  messages: Pick<Messages, "crossings" | "legs" | "map" | "errors">;
  readOnly?: boolean;
}) {
  const t = messages.crossings;
  const [removing, setRemoving] = useState(false);
  // Why the removal failed, as the message to show.
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    setFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(`/api/trips/${tripId}/crossings/${crossing.id}`, {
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

  return (
    <>
      {removing ? (
        <ConfirmBox
          // A function, so a name like "$&" is not read as a pattern.
          question={t.removeConfirm.replace("{name}", () => legName(crossing, messages.legs))}
          error={failed}
        >
          <ActionButton icon={actionIcons.remove} colorPalette="red" loading={busy} onClick={remove}>
            {t.removeConfirmed}
          </ActionButton>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setRemoving(false);
              setFailed(null);
            }}
          >
            {t.cancel}
          </Button>
        </ConfirmBox>
      ) : readOnly ? null : (
        <Flex wrap="wrap" gap="2">
          <ActionButton row icon={actionIcons.remove} variant="outline" colorPalette="red" onClick={() => setRemoving(true)}>
            {t.remove}
          </ActionButton>
        </Flex>
      )}
      <PlaceMap
        tileUrl={tileUrl}
        messages={messages.map}
        markers={[
          { kind: "place", place: crossing.from },
          { kind: "place", place: crossing.to },
        ]}
      />
    </>
  );
}
