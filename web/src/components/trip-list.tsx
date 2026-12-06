import { Link, Text } from "@chakra-ui/react";
import type { ReactNode } from "react";
import type { ListedTrip } from "@holiday-planner/shared";
import NextLink from "next/link";
import type { Theme } from "../chosen-theme.ts";
import { formatDate } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { rowIcons } from "../icons.ts";
import { headerImage } from "../theme-photos.ts";
import { HeaderImage } from "./header-image.tsx";
import { TripListStrip } from "./trip-strip.tsx";
import { Chip, CompactList, EmptyState, listStrip, PictureRow, RowFacts, SectionCard } from "./layout.tsx";

/**
 * The trips of the trip list, each with its dates and the user's role, and with its owner's name
 * when the list holds all trips, and its header image as a small strip: its own photo, else the
 * photo of the viewer's `theme` (FR-82), and on a wide screen its timeline strip at the end (FR-83). `allTrips` is null for someone who is not an admin: no switch.
 * In a section card without a title (the page's names it), with `children` (the way to add one) under the list.
 */
export function TripList({
  trips,
  allTrips,
  theme,
  locale,
  messages,
  children,
}: {
  trips: ListedTrip[];
  allTrips: boolean | null;
  theme: Theme;
  locale: Locale;
  messages: Messages;
  children?: ReactNode;
}) {
  const t = messages.trips;
  return (
    <SectionCard alignItems="start">
      {allTrips !== null && (
        <Link asChild>
          <NextLink href={allTrips ? "/" : "/?all=true"}>{allTrips ? t.showMine : t.showAll}</NextLink>
        </Link>
      )}
      {trips.length === 0 ? (
        <EmptyState icon={rowIcons.trip}>{t.empty}</EmptyState>
      ) : (
        <CompactList>
          {trips.map((trip) => {
            const image = headerImage(trip.id, trip.headerPhoto, theme);
            const owner = trip.ownerName;
            return (
              <PictureRow key={trip.id} icon={rowIcons.trip}>
                {/* Loaded only near the screen: a long list asks for no more pictures than are seen. */}
                {image && <HeaderImage src={image.src} position={image.position} lazy {...listStrip} />}
                <RowFacts flex="1">
                  <Link asChild fontWeight="bold" minW="0" overflowWrap="anywhere">
                    <NextLink href={`/trips/${trip.id}`}>{trip.name}</NextLink>
                  </Link>
                  <Chip>
                    {formatDate(new Date(trip.startDate), locale)} – {formatDate(new Date(trip.endDate), locale)}
                  </Chip>
                  {owner !== undefined && (
                    <Text minW="0" overflowWrap="anywhere">
                      {t.owner.replace("{name}", () => owner)}
                    </Text>
                  )}
                  {trip.role !== "none" && <Chip>{messages.sharing.role.replace("{role}", messages.sharing.permissions[trip.role])}</Chip>}
                </RowFacts>
                <TripListStrip trip={trip} messages={{ timeline: messages.timeline }} w="40" flexShrink="0" />
              </PictureRow>
            );
          })}
        </CompactList>
      )}
      {children}
    </SectionCard>
  );
}
