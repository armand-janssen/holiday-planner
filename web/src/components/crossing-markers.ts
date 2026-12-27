import type { Crossing } from "@holiday-planner/shared";
import type { Locale } from "../messages.ts";
import { moment } from "./crossing-facts.tsx";
import type { PlaceMapProps } from "./place-map.tsx";

/**
 * The markers of a crossing's two harbours, each with its date and known time for the popup; with
 * `href`, the popup links to the crossing's page. `selected` chooses the crossing on the map.
 */
export const crossingMarkers = (crossing: Crossing, locale: Locale, href?: string, selected?: number): PlaceMapProps["markers"] => [
  { kind: "departure", place: crossing.from, href, details: { label: moment(crossing.departureDate, crossing.departureTime, locale), notes: null, url: null }, selected },
  { kind: "arrival", place: crossing.to, href, details: { label: moment(crossing.arrivalDate, crossing.arrivalTime, locale), notes: null, url: null }, selected },
];
