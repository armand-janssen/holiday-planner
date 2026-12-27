import { Link } from "@chakra-ui/react";
import { gapDates, tripAccess, type Crossing, type Stay, type TripWithRole } from "@holiday-planner/shared";
import NextLink from "next/link";
import { CrossingForm } from "../../../../../components/crossing-form.tsx";
import { PageStack, PageTitle } from "../../../../../components/layout.tsx";
import { Refused, type RefusedError } from "../../../../../components/refused.tsx";
import { messagesFor } from "../../../../../messages.ts";
import { requestFromApi } from "../../../../../request-api.ts";
import { requestLocale } from "../../../../../request-locale.ts";
import { tileUrl } from "../../../../../tile-url.ts";
import { tabAddress } from "../../../../../trip-tabs.ts";

export default async function NewCrossingPage({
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
  // Without them the form would start on the wrong dates.
  if ("error" in staysAnswer) return refused(staysAnswer.error);
  if ("error" in crossingsAnswer) return refused(crossingsAnswer.error);
  // Opened from a gap of the timeline (FR-83), with the gap's dates as a new stay gets them: the crossing departs on its first
  // day, and back to the timeline. Anything else in the address is ignored.
  const { arrival, departure } = await searchParams;
  const gap = gapDates(arrival, departure, trip);
  return (
    <PageStack>
      <Link asChild alignSelf="start" overflowWrap="anywhere">
        <NextLink href={tabAddress(trip.id, "stays")}>{trip.name}</NextLink>
      </Link>
      <PageTitle>{messages.crossings.newCrossing}</PageTitle>
      <CrossingForm
        tripId={trip.id}
        trip={{ startDate: trip.startDate, endDate: trip.endDate }}
        // Only their dates: the new crossing departs when the last of these ends.
        stays={staysAnswer.data.map(({ arrivalDate, departureDate }) => ({ arrivalDate, departureDate }))}
        crossings={crossingsAnswer.data.map(({ departureDate, arrivalDate }) => ({ departureDate, arrivalDate }))}
        // A gap has a night, so the arrival the form sets, the day after, is never beyond the gap.
        departure={gap?.arrivalDate}
        back={tabAddress(trip.id, gap ? "timeline" : "stays")}
        tileUrl={tileUrl()}
        locale={locale}
        // Only the texts the form shows go to the browser.
        messages={{ crossings: messages.crossings, places: messages.places, map: messages.map, errors: messages.errors }}
      />
    </PageStack>
  );
}
