import { gapDates, hasDates, tripAccess, type Crossing, type Stay, type TripWithRole } from "@holiday-planner/shared";
import { BackLink } from "../../../../../components/back-link.tsx";
import { Refused, type RefusedError } from "../../../../../components/refused.tsx";
import { PageStack, PageTitle } from "../../../../../components/layout.tsx";
import { StayForm } from "../../../../../components/stay-form.tsx";
import { messagesFor } from "../../../../../messages.ts";
import { requestFromApi } from "../../../../../request-api.ts";
import { requestLocale } from "../../../../../request-locale.ts";
import { tileUrl } from "../../../../../tile-url.ts";
import { tabAddress } from "../../../../../trip-tabs.ts";

export default async function NewStayPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = await requestLocale();
  const messages = messagesFor(locale);
  // Encoded, so an address cannot ask the API for something else.
  const path = `/trips/${encodeURIComponent((await params).id)}`;
  const [answer, staysAnswer, crossingsAnswer] = await Promise.all([
    requestFromApi<TripWithRole>(path),
    requestFromApi<Stay[]>(`${path}/stays`),
    requestFromApi<Crossing[]>(`${path}/crossings`),
  ]);
  const refused = (error: RefusedError) => <Refused error={error} messages={messages} />;
  // Someone else's trip and a trip that does not exist look the same, as they do in the API.
  if ("error" in answer) return refused(answer.error);
  const trip = answer.data;
  // A reader gets no form: the API would refuse what it sends.
  if (tripAccess(trip.role, "edit") !== "allowed") return refused("forbidden");
  // Without the stays and crossings the form would start on the wrong dates: an API that is busy or down gets trying again; after a refusal it starts as if there were none.
  if ([staysAnswer, crossingsAnswer].some((each) => "error" in each && each.error === "unavailable")) return refused("unavailable");
  // Opened from a gap of the timeline (FR-83): its dates, and back to the timeline. Anything else in the address is ignored.
  const { arrival, departure } = await searchParams;
  const gap = gapDates(arrival, departure, trip);
  return (
    <PageStack>
      <BackLink href={tabAddress(trip.id, "stays")}>{trip.name}</BackLink>
      <PageTitle>{messages.stays.newStay}</PageTitle>
      <StayForm
        tripId={trip.id}
        trip={{ startDate: trip.startDate, endDate: trip.endDate }}
        // The new stay arrives when the last of these departs, or with the boat that departs then; without them, when the trip starts.
        stays={"error" in staysAnswer ? [] : staysAnswer.data.filter(hasDates).map(({ arrivalDate, departureDate }) => ({ arrivalDate, departureDate }))}
        crossings={"error" in crossingsAnswer ? [] : crossingsAnswer.data.map(({ departureDate, arrivalDate }) => ({ departureDate, arrivalDate }))}
        dates={gap ?? undefined}
        back={tabAddress(trip.id, gap ? "timeline" : "stays")}
        tileUrl={tileUrl()}
        locale={locale}
        // Only the texts the form shows go to the browser.
        messages={{ stays: messages.stays, pois: messages.pois, places: messages.places, map: messages.map, errors: messages.errors }}
      />
    </PageStack>
  );
}
