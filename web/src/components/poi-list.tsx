"use client";

import { Flex, Link } from "@chakra-ui/react";
import { distanceKm, type Poi, type Stay } from "@holiday-planner/shared";
import NextLink from "next/link";
import type { ReactNode } from "react";
import { formatDate, formatNumber } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { GoogleMapsLink } from "./google-maps-link.tsx";
import { poiIcons } from "../icons.ts";
import { categoryOf } from "../poi-categories.ts";
import { Checkbox } from "./checkbox.tsx";
import { Chip, CompactList, ListRow, RowFacts, selectedFill } from "./layout.tsx";
import { usePoiCategories } from "./poi-categories.tsx";
import { ShowOnMapButton } from "./show-on-map-button.tsx";

/**
 * A list of POIs of the trip `tripId`: each with its name, as a link to its page, and its
 * category, and at the right edge, with `showOnMap`, the button that shows it on the trip's map, then the link that opens it in Google Maps. With `stays`, each also shows its straight-line distance to every one of them, in
 * km with one decimal: computed here, without any routing. With `showDay`, each planned on a day also shows that day. With `details`, each shows what that
 * gives for it under its name. With `selection`, each has a checkbox, and a tap on its row, but not on a link or button in it, selects it too.
 */
export function PoiList({
  tripId,
  pois,
  stays = [],
  showDay,
  label,
  busy,
  details,
  selection,
  showOnMap,
  mapMessages,
  messages: t,
  locale,
}: {
  tripId: string;
  pois: Poi[];
  stays?: Stay[];
  showDay?: boolean;
  /** The name of the list. */
  label: string;
  /** Whether what `details` shows is still on its way. */
  busy?: boolean;
  details?: (poi: Poi) => ReactNode;
  /** The ids of the POIs that are selected, and what selects or clears one. */
  selection?: { selected: ReadonlySet<string>; toggle: (id: string) => void };
  /** The text of each POI's button that shows it on the trip's map; none on a page without that map. */
  showOnMap?: string;
  /** The texts of each POI's link to Google Maps. */
  mapMessages: Pick<Messages["map"], "openInGoogleMaps" | "openPlaceInGoogleMaps">;
  messages: Messages["pois"];
  locale: Locale;
}) {
  const categories = usePoiCategories();
  return (
    <CompactList aria-label={label} aria-busy={busy}>
      {pois.map((poi) => (
        <ListRow
          key={poi.id}
          icon={poiIcons[categoryOf(categories, poi.category).icon]}
          actions={
            <>
              {showOnMap && <ShowOnMapButton kind="poi" id={poi.id} name={poi.place.name} text={showOnMap} />}
              <GoogleMapsLink inList place={poi.place} messages={mapMessages} />
            </>
          }
          {...(selection && {
            checkbox: <Checkbox label={poi.place.name} checked={selection.selected.has(poi.id)} onChange={() => selection.toggle(poi.id)} />,
            cursor: "pointer",
            bg: selection.selected.has(poi.id) ? selectedFill : undefined,
            // The label is the checkbox's own, which already does it.
            onClick: ({ target }) => (target as Element).closest("a, button, label") || selection.toggle(poi.id),
          })}
        >
          <RowFacts>
            <Link asChild fontWeight="bold" minW="0" overflowWrap="anywhere">
              <NextLink href={`/trips/${tripId}/pois/${poi.id}`}>{poi.place.name}</NextLink>
            </Link>
            <Chip>{categoryOf(categories, poi.category).name}</Chip>
            {showDay && poi.day && <Chip>{formatDate(new Date(poi.day), locale)}</Chip>}
          </RowFacts>
          {details?.(poi)}
          {stays.length > 0 && (
            // On one line where the width allows.
            <Flex as="ul" wrap="wrap" gap="1" listStyleType="none">
              {stays.map((stay) => (
                <Chip as="li" key={stay.id} overflowWrap="anywhere">
                  {/* Functions, so a name like "$&" is not read as a pattern. */}
                  {t.distance
                    .replace("{km}", () => formatNumber(distanceKm(stay.place, poi.place), locale, 1))
                    .replace("{stay}", () => stay.place.name)}
                </Chip>
              ))}
            </Flex>
          )}
        </ListRow>
      ))}
    </CompactList>
  );
}
