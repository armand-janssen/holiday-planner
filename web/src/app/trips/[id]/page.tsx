import { tripAccess, type Crossing, type ExamplePhotoState, type Invite, type ListedStay, type Member, type Poi, type PoiCategory, type TripWithRole } from "@holiday-planner/shared";
import { BackLink } from "../../../components/back-link.tsx";
import { Chip, PageStack, PageTitle } from "../../../components/layout.tsx";
import { PoiCategories } from "../../../components/poi-categories.tsx";
import { Refused, type RefusedError } from "../../../components/refused.tsx";
import { TripActions } from "../../../components/trip-actions.tsx";
import { TripCrossings } from "../../../components/trip-crossings.tsx";
import { TripEditing } from "../../../components/trip-editing.tsx";
import { TripHeader } from "../../../components/trip-header.tsx";
import { TripLegs } from "../../../components/trip-legs.tsx";
import { TripPois } from "../../../components/trip-pois.tsx";
import { TripSharing } from "../../../components/trip-sharing.tsx";
import { TripSelection } from "../../../components/trip-selection.tsx";
import { TripStays } from "../../../components/trip-stays.tsx";
import { TripPageStrip } from "../../../components/trip-strip.tsx";
import { formatDate } from "../../../format.ts";
import { travelModeIcons } from "../../../icons.ts";
import { shownCategories } from "../../../poi-categories.ts";
import { messagesFor } from "../../../messages.ts";
import { requestFromApi } from "../../../request-api.ts";
import { chosenTheme } from "../../../chosen-theme.ts";
import { requestLocale, requestUser } from "../../../request-locale.ts";
import { tileUrl } from "../../../tile-url.ts";

export default async function TripPage({ params }: { params: Promise<{ id: string }> }) {
  const locale = await requestLocale();
  const messages = messagesFor(locale);
  const t = messages.trips;
  // Encoded, so an address like /trips/..%2Fusers cannot ask the API for something else.
  const path = `/trips/${encodeURIComponent((await params).id)}`;
  const [answer, staysAnswer, crossingsAnswer, poisAnswer, categoriesAnswer, membersAnswer, headerAnswer, user] = await Promise.all([
    requestFromApi<TripWithRole>(path),
    requestFromApi<ListedStay[]>(`${path}/stays`),
    requestFromApi<Crossing[]>(`${path}/crossings`),
    requestFromApi<Poi[]>(`${path}/pois`),
    requestFromApi<PoiCategory[]>("/poi-categories"),
    requestFromApi<Member[]>(`${path}/members`),
    // With the page, so it does not move when the photo is there. Without an answer, the theme's photo.
    requestFromApi<ExamplePhotoState>(`${path}/header-photo`),
    requestUser(),
  ]);
  // Someone else's trip and a trip that does not exist look the same, as they do in the API.
  const refused = (error: RefusedError) => <Refused error={error} messages={messages} />;
  if ("error" in answer) return refused(answer.error);
  if ("error" in staysAnswer) return refused(staysAnswer.error);
  if ("error" in crossingsAnswer) return refused(crossingsAnswer.error);
  if ("error" in poisAnswer) return refused(poisAnswer.error);
  if ("error" in categoriesAnswer) return refused(categoriesAnswer.error);
  if ("error" in membersAnswer) return refused(membersAnswer.error);
  const trip = answer.data;
  const canShare = tripAccess(trip.role, "share") === "allowed";
  // The links only for whoever may share the trip: nobody else is asked for them.
  const invitesAnswer = canShare ? await requestFromApi<Invite[]>(`${path}/invites`) : { data: [] };
  if ("error" in invitesAnswer) return refused(invitesAnswer.error);
  // The API refuses what a role may not do anyway; it is not offered either: a reader edits
  // nothing, a writer does not delete the trip or share it.
  const readOnly = tripAccess(trip.role, "edit") !== "allowed";
  const stays = staysAnswer.data;
  const pois = poisAnswer.data;
  // The tabs with stays and POIs are rendered in the browser too: only the texts they show go there.
  // Every role that sees the trip sees its members, so every role gets every tab; the one shown is the address's (TripWorkspace).
  const staysTab = (
    <>
      <TripStays tripId={trip.id} stays={stays} readOnly={readOnly} locale={locale} showOnMap={messages.timeline.showOnMap} messages={{ stays: messages.stays, map: messages.map }} />
      <TripCrossings tripId={trip.id} crossings={crossingsAnswer.data} readOnly={readOnly} locale={locale} messages={messages} />
    </>
  );
  const poisTab = <TripPois tripId={trip.id} pois={pois} stays={stays} readOnly={readOnly} locale={locale} showOnMap={messages.timeline.showOnMap} messages={{ pois: messages.pois, map: messages.map, errors: messages.errors }} />;
  const sharingTab = (
    <TripSharing
      tripId={trip.id}
      members={membersAnswer.data}
      invites={invitesAnswer.data}
      canShare={canShare}
      locale={locale}
      messages={messages.sharing}
      errors={messages.errors}
    />
  );
  return (
    // On a wide screen the page fills the window and does not scroll itself (see AppShell).
    <PageStack data-fill-screen="" flex={{ lg: "1" }} minH={{ lg: "0" }}>
      <BackLink href="/">{t.title}</BackLink>
      {/* A stay or crossing chosen on the strip in the header is shown by the timeline and the map, one chosen in the lists of stays and POIs by the map. */}
      <TripSelection>
        {/* The Edit button in the header also shows what can be done with the photo and with home. */}
        <TripEditing>
          <TripHeader
            tripId={trip.id}
            tripName={trip.name}
            state={"data" in headerAnswer ? headerAnswer.data : undefined}
            theme={chosenTheme(user === "unavailable" ? null : user?.theme)}
            canEdit={!readOnly}
            locale={locale}
            messages={{ headerPhoto: messages.headerPhoto, examplePhoto: messages.examplePhoto, errors: messages.errors }}
            strip={<TripPageStrip trip={trip} stays={stays} crossings={crossingsAnswer.data} locale={locale} messages={{ timeline: messages.timeline, legs: messages.legs }} />}
          >
            <PageTitle>{trip.name}</PageTitle>
            <Chip>
              {formatDate(new Date(trip.startDate), locale)} – {formatDate(new Date(trip.endDate), locale)}
            </Chip>
            <Chip icon={travelModeIcons[trip.travelMode]}>
              {t.travelMode}: {t.travelModes[trip.travelMode]}
            </Chip>
            {!readOnly && <TripActions trip={trip} canDelete={tripAccess(trip.role, "delete") === "allowed"} messages={t} errors={messages.errors} />}
          </TripHeader>
          {/* The legs are fetched by the browser: a route that is not cached yet can take seconds, and the page does not wait for it.
              The timeline and the route tabs are made with them, the others by the page. */}
          <PoiCategories categories={shownCategories(categoriesAnswer.data, locale)}>
            <TripLegs
              trip={trip}
              stays={stays}
              crossings={crossingsAnswer.data}
              pois={pois}
              tileUrl={tileUrl()}
              locale={locale}
              readOnly={readOnly}
              // Only the texts the map and the picker show go to the browser.
              messages={{
                home: messages.home,
                legs: messages.legs,
                route: messages.route,
                timeline: messages.timeline,
                stays: messages.stays,
                days: messages.days,
                crossings: messages.crossings,
                pois: messages.pois,
                travelTimes: messages.travelTimes,
                places: messages.places,
                map: messages.map,
                errors: messages.errors,
              }}
              tabs={[
                { value: "stays", label: messages.stays.title, content: staysTab },
                { value: "pois", label: messages.pois.title, content: poisTab },
                { value: "sharing", label: messages.sharing.title, content: sharingTab },
              ]}
              tabsLabel={t.tabs}
            />
          </PoiCategories>
        </TripEditing>
      </TripSelection>
    </PageStack>
  );
}
