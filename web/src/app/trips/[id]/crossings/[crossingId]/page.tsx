import { Link, SimpleGrid, Text } from "@chakra-ui/react";
import { tripAccess, type Crossing, type TripWithRole } from "@holiday-planner/shared";
import NextLink from "next/link";
import { CrossingActions } from "../../../../../components/crossing-actions.tsx";
import { CrossingFacts } from "../../../../../components/crossing-facts.tsx";
import { GoogleMapsLink } from "../../../../../components/google-maps-link.tsx";
import { PageStack, PageTitle, RowFacts, SectionCard } from "../../../../../components/layout.tsx";
import { legName } from "../../../../../components/leg-facts.tsx";
import { PlaceAddress } from "../../../../../components/place-address.tsx";
import { Refused, type RefusedError } from "../../../../../components/refused.tsx";
import { Unavailable } from "../../../../../components/unavailable.tsx";
import { messagesFor } from "../../../../../messages.ts";
import { requestFromApi } from "../../../../../request-api.ts";
import { requestLocale, requestUser } from "../../../../../request-locale.ts";
import { tileUrl } from "../../../../../tile-url.ts";
import { tabAddress } from "../../../../../trip-tabs.ts";

// A crossing's own page: its harbours, each with its address and its link to Google Maps, when it
// sails, and both harbours on a map.
export default async function CrossingPage({ params }: { params: Promise<{ id: string; crossingId: string }> }) {
  const locale = await requestLocale();
  const messages = messagesFor(locale);
  const { id, crossingId } = await params;
  // Encoded, so an address cannot ask the API for something else.
  const path = `/trips/${encodeURIComponent(id)}`;
  const [user, answer, crossingsAnswer] = await Promise.all([requestUser(), requestFromApi<TripWithRole>(path), requestFromApi<Crossing[]>(`${path}/crossings`)]);
  const refused = (error: RefusedError) => <Refused error={error} messages={messages} />;
  // No trip data for a visitor nobody could vouch for.
  if (user === "unavailable") return <Unavailable messages={messages.unavailable} />;
  if ("error" in answer) return refused(answer.error);
  if ("error" in crossingsAnswer) return refused(crossingsAnswer.error);
  // As for a stay: the one asked for is taken from the trip's list, and a crossing that is not in
  // this trip looks like a trip that does not exist.
  const crossing = crossingsAnswer.data.find((each) => each.id === crossingId);
  if (!crossing) return refused("not_found");
  // Only a logged-in user gets this far: without the answer the API is not there.
  if (!user) return refused("unknown");
  const trip = answer.data;
  return (
    <PageStack>
      {/* A card without a title: the crossing's name in it is the page's. */}
      <SectionCard alignItems="start">
        <Link asChild overflowWrap="anywhere">
          <NextLink href={tabAddress(trip.id, "stays")}>{trip.name}</NextLink>
        </Link>
        <PageTitle>{legName(crossing, messages.legs)}</PageTitle>
        <RowFacts align="center" rowGap="1">
          <CrossingFacts crossing={crossing} locale={locale} messages={messages.crossings} />
        </RowFacts>
      </SectionCard>
      <SimpleGrid columns={{ base: 1, md: 2 }} gap="3">
        {(["from", "to"] as const).map((side) => (
          // Named by its side, so a screen reader can tell the two "Copy address" buttons apart.
          <SectionCard key={side} title={messages.crossings[side]} alignItems="start">
            <RowFacts align="center" rowGap="1">
              <Text fontWeight="bold" minW="0" overflowWrap="anywhere">
                {crossing[side].name}
              </Text>
              <GoogleMapsLink place={crossing[side]} messages={messages.map} />
            </RowFacts>
            <PlaceAddress address={crossing[side].address} messages={messages.places} />
          </SectionCard>
        ))}
      </SimpleGrid>
      <CrossingActions
        tripId={trip.id}
        trip={{ startDate: trip.startDate, endDate: trip.endDate }}
        crossing={crossing}
        tileUrl={tileUrl()}
        locale={locale}
        readOnly={tripAccess(trip.role, "edit") !== "allowed"}
        // Only the texts the map, the form and the removal show go to the browser.
        messages={{ crossings: messages.crossings, legs: messages.legs, places: messages.places, map: messages.map, errors: messages.errors }}
      />
    </PageStack>
  );
}
