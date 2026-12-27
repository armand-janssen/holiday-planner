import { Link, Text } from "@chakra-ui/react";
import { isWebUrl, tripAccess, type ExamplePhotoState, type Poi, type PoiCategory, type Stay, type TripWithRole } from "@holiday-planner/shared";
import NextLink from "next/link";
import { BackLink } from "../../../../../components/back-link.tsx";
import { GoogleMapsLink } from "../../../../../components/google-maps-link.tsx";
import { Chip, PageStack, PageTitle, RowFacts, SectionCard } from "../../../../../components/layout.tsx";
import { PoiCategories } from "../../../../../components/poi-categories.tsx";
import { Refused, type RefusedError } from "../../../../../components/refused.tsx";
import { PlaceAddress } from "../../../../../components/place-address.tsx";
import { PlaceDetailsCard } from "../../../../../components/place-details-card.tsx";
import { PoiActions } from "../../../../../components/poi-actions.tsx";
import { poiIcons } from "../../../../../icons.ts";
import { categoryOf, shownCategories } from "../../../../../poi-categories.ts";
import { messagesFor } from "../../../../../messages.ts";
import { requestFromApi } from "../../../../../request-api.ts";
import { requestLocale } from "../../../../../request-locale.ts";
import { tileUrl } from "../../../../../tile-url.ts";
import { tabAddress } from "../../../../../trip-tabs.ts";

// A POI's own page: its name, category, stay, notes and url, what OpenStreetMap and Wikidata know
// about its place, on a map zoomed to it.
export default async function PoiPage({ params }: { params: Promise<{ id: string; poiId: string }> }) {
  const locale = await requestLocale();
  const messages = messagesFor(locale);
  const t = messages.pois;
  const { id, poiId } = await params;
  // Encoded, so an address cannot ask the API for something else.
  const path = `/trips/${encodeURIComponent(id)}`;
  const [answer, staysAnswer, poisAnswer, categoriesAnswer, photoAnswer] = await Promise.all([
    requestFromApi<TripWithRole>(path),
    requestFromApi<Stay[]>(`${path}/stays`),
    requestFromApi<Poi[]>(`${path}/pois`),
    requestFromApi<PoiCategory[]>("/poi-categories"),
    // With the page, so it does not move when the photo is there. Without an answer, no example photo.
    requestFromApi<ExamplePhotoState>(`${path}/pois/${encodeURIComponent(poiId)}/example-photo`),
  ]);
  const refused = (error: RefusedError) => <Refused error={error} messages={messages} />;
  if ("error" in answer) return refused(answer.error);
  if ("error" in staysAnswer) return refused(staysAnswer.error);
  if ("error" in poisAnswer) return refused(poisAnswer.error);
  if ("error" in categoriesAnswer) return refused(categoriesAnswer.error);
  // As for a stay: the one asked for is taken from the trip's list, and a POI that is not in
  // this trip looks like a trip that does not exist.
  const poi = poisAnswer.data.find((each) => each.id === poiId);
  if (!poi) return refused("not_found");
  const categories = shownCategories(categoriesAnswer.data, locale);
  const category = categoryOf(categories, poi.category);
  const trip = answer.data;
  const stays = staysAnswer.data;
  const stay = stays.find((each) => each.id === poi.stayId);
  return (
    <PageStack>
      <BackLink href={tabAddress(trip.id, "pois")}>{trip.name}</BackLink>
      {/* A card without a title: the POI's name in it is the page's. */}
      <SectionCard alignItems="start">
        <PageTitle>{poi.place.name}</PageTitle>
        <RowFacts align="center" rowGap="1">
          <Chip icon={poiIcons[category.icon]}>{category.name}</Chip>
          {stay ? (
            <Text overflowWrap="anywhere" minW="0">
              {t.stay}:{" "}
              <Link asChild>
                <NextLink href={`/trips/${trip.id}/stays/${stay.id}`}>{stay.place.name}</NextLink>
              </Link>
            </Text>
          ) : (
            <Chip>{t.unassigned}</Chip>
          )}
          <GoogleMapsLink place={poi.place} messages={messages.map} />
        </RowFacts>
        <PlaceAddress address={poi.place.address} messages={messages.places} />
        {/* Text, with its line breaks: never HTML. */}
        {poi.notes && (
          <Text whiteSpace="pre-wrap" overflowWrap="anywhere">
            {poi.notes}
          </Text>
        )}
        {/* Only an address the API would accept becomes a link, whatever is stored. */}
        {poi.url && isWebUrl(poi.url) && (
          <Link href={poi.url} target="_blank" rel="noopener noreferrer" overflowWrap="anywhere">
            {poi.url}
          </Link>
        )}
      </SectionCard>
      <PoiCategories categories={categories}>
        <PoiActions
          tripId={trip.id}
          stays={stays}
          poi={poi}
          tileUrl={tileUrl()}
          locale={locale}
          readOnly={tripAccess(trip.role, "edit") !== "allowed"}
          // Only the texts the map and the form show go to the browser.
          messages={{ pois: t, travelTimes: messages.travelTimes, places: messages.places, map: messages.map, errors: messages.errors }}
        />
      </PoiCategories>
      {/* Fetched by the browser: the page does not wait for OpenStreetMap and Wikidata. Last, so nothing below it moves when its details arrive. */}
      <PlaceDetailsCard
        tripId={trip.id}
        of={{ pois: poi.id }}
        place={poi.place}
        poi={poi}
        canEdit={tripAccess(trip.role, "edit") === "allowed"}
        locale={locale}
        examplePhoto={"data" in photoAnswer ? photoAnswer.data : undefined}
        messages={{ placeDetails: messages.placeDetails, examplePhoto: messages.examplePhoto, errors: messages.errors }}
      />
    </PageStack>
  );
}
