import { chosenIsFull, chosenOption, hasDates, journey, otherIsBooked, placesAround, tripAccess, type Crossing, type ExamplePhotoState, type Poi, type PoiCategory, type Stay, type TripWithRole } from "@holiday-planner/shared";
import { BackLink } from "../../../../../components/back-link.tsx";
import { GoogleMapsLink } from "../../../../../components/google-maps-link.tsx";
import { Chip, Notice, PageStack, PageTitle, RowFacts, SectionCard } from "../../../../../components/layout.tsx";
import { NotesAndUrl } from "../../../../../components/notes-and-url.tsx";
import { OptionChips } from "../../../../../components/option-chips.tsx";
import { PoiCategories } from "../../../../../components/poi-categories.tsx";
import { Refused, type RefusedError } from "../../../../../components/refused.tsx";
import { PlaceAddress } from "../../../../../components/place-address.tsx";
import { PlaceDetailsCard } from "../../../../../components/place-details-card.tsx";
import { StayActions } from "../../../../../components/stay-actions.tsx";
import { StayDays } from "../../../../../components/stay-days.tsx";
import { StayPois } from "../../../../../components/stay-travel-times.tsx";
import { Unavailable } from "../../../../../components/unavailable.tsx";
import { formatStayDates } from "../../../../../format.ts";
import { stayTypeIcons } from "../../../../../icons.ts";
import { shownCategories } from "../../../../../poi-categories.ts";
import { messagesFor } from "../../../../../messages.ts";
import { requestFromApi } from "../../../../../request-api.ts";
import { requestLocale, requestUser } from "../../../../../request-locale.ts";
import { tileUrl } from "../../../../../tile-url.ts";
import { tabAddress } from "../../../../../trip-tabs.ts";

// A stay's own page: what it is, where and when, what was written down about it, on a map with the POIs assigned to it, and those
// POIs as a list with their travel times from the stay, and under it the day planning of those POIs; without dates the list is plain and there is no planning.
export default async function StayPage({ params }: { params: Promise<{ id: string; stayId: string }> }) {
  const locale = await requestLocale();
  const messages = messagesFor(locale);
  const { id, stayId } = await params;
  // Encoded, so an address cannot ask the API for something else.
  const path = `/trips/${encodeURIComponent(id)}`;
  const [user, answer, staysAnswer, crossingsAnswer, poisAnswer, categoriesAnswer, photoAnswer] = await Promise.all([
    requestUser(),
    requestFromApi<TripWithRole>(path),
    requestFromApi<Stay[]>(`${path}/stays`),
    requestFromApi<Crossing[]>(`${path}/crossings`),
    requestFromApi<Poi[]>(`${path}/pois`),
    requestFromApi<PoiCategory[]>("/poi-categories"),
    // With the page, so it does not move when the photo is there. Without an answer, no example photo.
    requestFromApi<ExamplePhotoState>(`${path}/stays/${encodeURIComponent(stayId)}/example-photo`),
  ]);
  const refused = (error: RefusedError) => <Refused error={error} messages={messages} />;
  // No trip data for a visitor nobody could vouch for.
  if (user === "unavailable") return <Unavailable messages={messages.unavailable} />;
  if ("error" in answer) return refused(answer.error);
  if ("error" in staysAnswer) return refused(staysAnswer.error);
  if ("error" in crossingsAnswer) return refused(crossingsAnswer.error);
  if ("error" in poisAnswer) return refused(poisAnswer.error);
  if ("error" in categoriesAnswer) return refused(categoriesAnswer.error);
  // The stays of a trip are few: the one asked for is taken from the list. A stay that is not
  // in this trip looks like a trip that does not exist.
  const stay = staysAnswer.data.find((each) => each.id === stayId);
  if (!stay) return refused("not_found");
  // Only a logged-in user gets this far: without the answer the API is not there.
  if (!user) return refused("unknown");
  const trip = answer.data;
  const t = messages.stays;
  const option = chosenOption(stay);
  // With several options what was written down about the chosen one is in its row of their list, not here too.
  const alone = stay.options.length === 1;
  const readOnly = tripAccess(trip.role, "edit") !== "allowed";
  const pois = poisAnswer.data.filter((poi) => poi.stayId === stay.id);
  return (
    <PageStack>
      <BackLink href={tabAddress(trip.id, "stays")}>{trip.name}</BackLink>
      {/* A card without a title: the stay's name in it is the page's. */}
      <SectionCard alignItems="start">
        <PageTitle>{stay.place.name}</PageTitle>
        <RowFacts align="center" rowGap="1">
          <Chip icon={stayTypeIcons[stay.type]}>{t.types[stay.type]}</Chip>
          <Chip>{formatStayDates(stay, locale, t.withoutDates)}</Chip>
          {alone && <OptionChips option={option} dates={stay} messages={t} locale={locale} />}
          <GoogleMapsLink place={stay.place} messages={messages.map} />
        </RowFacts>
        {chosenIsFull(stay) && <Notice>{hasDates(stay) ? t.chosenFull : t.chosenFullWithoutDates}</Notice>}
        {otherIsBooked(stay) && <Notice>{t.otherBooked}</Notice>}
        <PlaceAddress address={stay.place.address} messages={messages.places} />
        {alone && <NotesAndUrl notes={option.notes} url={option.url} />}
      </SectionCard>
      <PoiCategories categories={shownCategories(categoriesAnswer.data, locale)}>
        <StayActions
          tripId={trip.id}
          trip={{ startDate: trip.startDate, endDate: trip.endDate }}
          stays={staysAnswer.data.filter(hasDates).map(({ arrivalDate, departureDate }) => ({ arrivalDate, departureDate }))}
          crossings={crossingsAnswer.data.map(({ departureDate, arrivalDate }) => ({ departureDate, arrivalDate }))}
          stay={stay}
          around={placesAround(trip.home, journey(staysAnswer.data.filter(hasDates), crossingsAnswer.data), stay.id)}
          travelMode={trip.travelMode}
          pois={pois}
          tileUrl={tileUrl()}
          locale={locale}
          isochroneMaxMinutes={user.isochroneMaxMinutes}
          readOnly={readOnly}
          // Only the texts the map and the forms show go to the browser.
          messages={{ stays: messages.stays, legs: messages.legs, pois: messages.pois, travelTimes: messages.travelTimes, reachability: messages.reachability, places: messages.places, map: messages.map, errors: messages.errors }}
        />
        {/* The travel times are fetched by the browser: a matrix that is not cached yet can take seconds, and the page does not wait for it. */}
        <StayPois
          tripId={trip.id}
          stay={stay}
          pois={pois}
          readOnly={readOnly}
          locale={locale}
          messages={{ travelTimes: messages.travelTimes, pois: messages.pois, map: messages.map, errors: messages.errors }}
        />
        {hasDates(stay) && <StayDays tripId={trip.id} stay={stay} pois={pois} locale={locale} readOnly={readOnly} messages={{ days: messages.days, errors: messages.errors }} />}
      </PoiCategories>
      {/* Fetched by the browser: the page does not wait for OpenStreetMap and Wikidata. Last, so nothing below it moves when its details arrive. */}
      <PlaceDetailsCard
        // Another option is another place: nothing the card shows or keeps of the one before is left.
        key={option.id}
        tripId={trip.id}
        of={{ stays: stay.id, optionId: option.id, url: option.url }}
        place={stay.place}
        canEdit={!readOnly}
        locale={locale}
        examplePhoto={"data" in photoAnswer ? photoAnswer.data : undefined}
        messages={{ placeDetails: messages.placeDetails, examplePhoto: messages.examplePhoto, errors: messages.errors }}
      />
    </PageStack>
  );
}
