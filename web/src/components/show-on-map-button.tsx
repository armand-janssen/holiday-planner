"use client";

import { actionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { useShownPlace, type ShownKind } from "./trip-selection.tsx";

/**
 * The "show on map" action of a stay or POI in a list beside the trip's map (inside `TripSelection`): an icon alone, before the
 * row's link to Google Maps. The tab that is open stays open. `text` is the same in every row; the name also holds the place's.
 */
export function ShowOnMapButton({ kind, id, name, text }: { kind: ShownKind; id: string; name: string; text: string }) {
  const { show } = useShownPlace();
  return (
    <ActionButton inList icon={actionIcons.showOnMap} aria-label={`${text}: ${name}`} onClick={() => show(kind, id, false)}>
      {text}
    </ActionButton>
  );
}
