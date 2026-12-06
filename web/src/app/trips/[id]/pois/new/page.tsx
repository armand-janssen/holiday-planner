import { Link } from "@chakra-ui/react";
import { tripAccess, type Stay, type TripWithRole } from "@holiday-planner/shared";
import NextLink from "next/link";
import { Refused, type RefusedError } from "../../../../../components/refused.tsx";
import { PageStack, PageTitle } from "../../../../../components/layout.tsx";
import { PoiForm } from "../../../../../components/poi-form.tsx";
import { messagesFor } from "../../../../../messages.ts";
import { requestFromApi } from "../../../../../request-api.ts";
import { requestLocale } from "../../../../../request-locale.ts";
import { tileUrl } from "../../../../../tile-url.ts";
import { tabAddress } from "../../../../../trip-tabs.ts";

export default async function NewPoiPage({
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
  const [answer, staysAnswer] = await Promise.all([requestFromApi<TripWithRole>(path), requestFromApi<Stay[]>(`${path}/stays`)]);
  // Someone else's trip and a trip that does not exist look the same, as they do in the API.
  const refused = (error: RefusedError) => <Refused error={error} messages={messages} />;
  if ("error" in answer) return refused(answer.error);
  if ("error" in staysAnswer) return refused(staysAnswer.error);
  const trip = answer.data;
  // A reader gets no form: the API would refuse what it sends.
  if (tripAccess(trip.role, "edit") !== "allowed") return refused("forbidden");
  // The stay the POI was added from. The form only takes it when it is a stay of this trip.
  const { stay } = await searchParams;
  return (
    <PageStack>
      <Link asChild alignSelf="start" overflowWrap="anywhere">
        <NextLink href={tabAddress(trip.id, "pois")}>{trip.name}</NextLink>
      </Link>
      <PageTitle>{messages.pois.newPoi}</PageTitle>
      <PoiForm
        tripId={trip.id}
        stays={staysAnswer.data}
        stayId={typeof stay === "string" ? stay : undefined}
        tileUrl={tileUrl()}
        locale={locale}
        // Only the texts the form shows go to the browser.
        messages={{ pois: messages.pois, places: messages.places, map: messages.map, errors: messages.errors }}
      />
    </PageStack>
  );
}
