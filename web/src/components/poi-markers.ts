"use client";

import { hasDates, type ApiError, type Coordinates, type Poi, type Stay } from "@holiday-planner/shared";
import { useRouter } from "next/navigation";
import { createElement, useState } from "react";
import type { Locale, Messages } from "../messages.ts";
import { categoryOf } from "../poi-categories.ts";
import { usePoiCategories } from "./poi-categories.tsx";
import type { PlaceMapProps } from "./place-map.tsx";
import { PopupTravelTimes } from "./travel-times.tsx";

/**
 * The markers of these POIs of the trip `tripId`: each with the icon of its category, its details
 * for the popup, with the travel times from its stay when it is assigned to one of `stays` that has dates (fetched when the
 * popup opens), a link to its page, and, when `editable`, draggable. A dragged POI is saved at the spot it was
 * dropped at, after which the page's data is fetched again (its distances changed); when that
 * fails the marker goes back and `moveFailed` is the message to show. `chosen` says which one is chosen on the map.
 */
export function usePoiMarkers(
  tripId: string,
  pois: Poi[],
  stays: Stay[],
  messages: Pick<Messages, "pois" | "travelTimes" | "errors">,
  locale: Locale,
  editable: boolean,
  chosen?: (id: string) => number | undefined,
) {
  const router = useRouter();
  const categories = usePoiCategories();
  const [moveFailed, setMoveFailed] = useState<string | null>(null);

  async function move({ id, ...poi }: Poi, spot: Coordinates) {
    setMoveFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(`/api/trips/${tripId}/pois/${id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        // The source says how the location was last chosen: dropped on the map is chosen on the map, as a click there is.
        // Moved, the place is no longer the OpenStreetMap object it was found as, nor at its old address.
        body: JSON.stringify({ ...poi, place: { ...poi.place, ...spot, osm: null, address: null, mapsQuery: null }, source: "map-click" }),
      });
      if (response.ok) {
        router.refresh();
        return true;
      }
      failure = (await response.json()) as ApiError;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setMoveFailed(`${messages.pois.moveFailed} ${(messages.errors as Record<string, string>)[failure.code] ?? messages.errors.unknown}`);
    return false;
  }

  const planned = new Set(stays.filter(hasDates).map(({ id }) => id));
  const markers: PlaceMapProps["markers"] = pois.map((poi) => ({
    kind: `poi-${categoryOf(categories, poi.category).icon}`,
    place: poi.place,
    href: `/trips/${tripId}/pois/${poi.id}`,
    details: { label: categoryOf(categories, poi.category).name, notes: poi.notes, url: poi.url },
    travelTimes: poi.stayId && planned.has(poi.stayId) ? createElement(PopupTravelTimes, { tripId, stayId: poi.stayId, poiId: poi.id, messages, locale }) : undefined,
    // A reader cannot move a POI: without `onMove` the marker stays where it is.
    onMove: editable ? (spot: Coordinates) => move(poi, spot) : undefined,
    selected: chosen?.(poi.id),
  }));
  return { markers, moveFailed };
}
