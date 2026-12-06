/** The tabs of the trip's page, in their order. The first is shown when the address names none. */
export const TRIP_TABS = ["timeline", "route", "stays", "pois", "sharing"] as const;
export type TripTab = (typeof TRIP_TABS)[number];

/**
 * The tab that the address's `tab` parameter asks for, out of the tabs this visitor gets.
 * Anything else (none, an unknown one, one the visitor does not get, the parameter twice) is the first.
 */
export function tabFromAddress(asked: string | string[] | undefined, available: readonly TripTab[]): TripTab {
  return available.find((tab) => tab === asked) ?? available[0] ?? TRIP_TABS[0];
}

/** The address of a tab of the trip `tripId`: the first tab is the trip's own address. */
export function tabAddress(tripId: string, tab: TripTab): string {
  return tab === TRIP_TABS[0] ? `/trips/${tripId}` : `/trips/${tripId}?tab=${tab}`;
}
