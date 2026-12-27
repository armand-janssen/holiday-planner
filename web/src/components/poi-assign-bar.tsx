"use client";

import { Flex, Text } from "@chakra-ui/react";
import type { ApiError, Stay } from "@holiday-planner/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Messages } from "../messages.ts";
import { Button } from "./button.tsx";
import { SelectField } from "./select-field.tsx";

/** The choice of no stay; "" is no choice yet. */
const NO_STAY = "none";

/**
 * The bar under the POIs of a trip while several are selected (FR-12): how many, the stay to assign
 * them to, or none, and the button that assigns them all in one request. It sticks to the bottom of
 * what scrolls while its list goes on under it, and is after the list at its end, so it covers no row for good.
 */
export function PoiAssignBar({
  tripId,
  poiIds,
  stays,
  stayName,
  messages,
  onAssigned,
  onCancel,
}: {
  tripId: string;
  /** The POIs that are selected. */
  poiIds: string[];
  stays: Stay[];
  stayName: (stay: Stay) => string;
  messages: Pick<Messages, "pois" | "errors">;
  /** Called with the message that says how many POIs went where, together with the page's new data. */
  onAssigned: (message: string) => void;
  onCancel: () => void;
}) {
  const t = messages.pois;
  const router = useRouter();
  const [chosen, setChosen] = useState("");
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [failed, setFailed] = useState<string | null>(null);
  const names: Record<string, string> = { "": t.chooseStay, ...Object.fromEntries(stays.map((stay) => [stay.id, stayName(stay)])), [NO_STAY]: t.unassigned };
  // A stay that is gone from the page's new data is no longer chosen.
  const choice = chosen in names ? chosen : "";
  const busy = sending || refreshing;

  async function assign() {
    setSending(true);
    setFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(`/api/trips/${tripId}/pois/stay`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ poiIds, stayId: choice === NO_STAY ? null : choice }),
      });
      if (response.ok) {
        const [one, more] = choice === NO_STAY ? [t.unassignedPoi, t.unassignedPois] : [t.assignedPoi, t.assignedPois];
        // A function, so a name like "$&" is not read as a pattern.
        const message = (poiIds.length === 1 ? one : more).replace("{count}", String(poiIds.length)).replace("{stay}", () => names[choice]!);
        setSending(false);
        return startRefresh(() => {
          router.refresh();
          onAssigned(message);
        });
      }
      failure = (await response.json()) as ApiError;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    const gone = failure.code === "validation_failed" && failure.reason === "invalid" ? (t.invalid as Record<string, string | undefined>)[failure.field ?? ""] : undefined;
    const why = gone ?? (failure.reason === "too_many" ? t.tooMany : (messages.errors as Record<string, string>)[failure.code]);
    setFailed(`${t.assignFailed} ${why ?? messages.errors.unknown}`);
    setSending(false);
    // The page has a POI or a stay that is no longer there: with its new data the next try can work.
    if (gone) startRefresh(() => router.refresh());
  }

  return (
    // On a wide screen the panel that scrolls has room around its cards (TripWorkspace), which would show a row under the bar.
    <Flex position="sticky" bottom={{ base: "0", lg: "-1" }} zIndex="1" alignSelf="stretch" wrap="wrap" align="center" gap="2" mx="-4" px="4" py="3" bg="bg.card" borderTopWidth="1px" data-assign-bar="">
      {failed && (
        <Text role="alert" color="fg.error" w="full">
          {failed}
        </Text>
      )}
      <SelectField labelHidden label={t.assignTo} value={choice} options={["", ...stays.map(({ id }) => id), NO_STAY]} names={names} disabled={busy} onChange={setChosen} />
      <Text textStyle="sm" fontWeight="bold" me="auto">
        {t.selected.replace("{count}", String(poiIds.length))}
      </Text>
      <Button loading={busy} disabled={poiIds.length === 0 || choice === ""} onClick={assign}>
        {t.assign}
      </Button>
      <Button variant="outline" disabled={busy} onClick={onCancel}>
        {t.cancel}
      </Button>
    </Flex>
  );
}
