import { Flex, Link } from "@chakra-ui/react";
import { distanceKm, type Poi, type Stay } from "@holiday-planner/shared";
import NextLink from "next/link";
import type { ReactNode } from "react";
import { formatDate, formatNumber } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { GoogleMapsLink } from "./google-maps-link.tsx";
import { poiCategoryIcons } from "../icons.ts";
import { Chip, CompactList, ListRow, RowFacts } from "./layout.tsx";

/**
 * A list of POIs of the trip `tripId`: each with its name, as a link to its page, and its
 * category, and at the right edge the link that opens it in Google Maps. With `stays`, each also shows its straight-line distance to every one of them, in
 * km with one decimal: computed here, without any routing. With `showDay`, each planned on a day also shows that day. With `details`, each shows what that
 * gives for it under its name.
 */
export function PoiList({
  tripId,
  pois,
  stays = [],
  showDay,
  label,
  busy,
  details,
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
  /** The texts of each POI's link to Google Maps. */
  mapMessages: Pick<Messages["map"], "openInGoogleMaps" | "openPlaceInGoogleMaps">;
  messages: Messages["pois"];
  locale: Locale;
}) {
  return (
    <CompactList aria-label={label} aria-busy={busy}>
      {pois.map((poi) => (
        <ListRow key={poi.id} icon={poiCategoryIcons[poi.category]} actions={<GoogleMapsLink inList place={poi.place} messages={mapMessages} />}>
          <RowFacts>
            <Link asChild fontWeight="bold" minW="0" overflowWrap="anywhere">
              <NextLink href={`/trips/${tripId}/pois/${poi.id}`}>{poi.place.name}</NextLink>
            </Link>
            <Chip>{t.categories[poi.category]}</Chip>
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
