import { Text } from "@chakra-ui/react";
import type { ListedTrip } from "@holiday-planner/shared";
import NextLink from "next/link";
import { Button } from "../components/button.tsx";
import { PageStack, PageTitle } from "../components/layout.tsx";
import { TripList } from "../components/trip-list.tsx";
import { Unavailable } from "../components/unavailable.tsx";
import { actionIcons } from "../icons.ts";
import { messagesFor } from "../messages.ts";
import { chosenTheme } from "../chosen-theme.ts";
import { requestFromApi } from "../request-api.ts";
import { requestLocale, requestUser } from "../request-locale.ts";

// The trip list: the trips the visitor owns or is a member of, as the API gives them, each with the visitor's role.
// An admin can switch to all trips with `?all=true`; the API refuses that list to anyone else.
export default async function TripsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = await requestLocale();
  const messages = messagesFor(locale);
  const t = messages.trips;
  const user = await requestUser();
  // No trips for a visitor nobody could vouch for, as on the stay page.
  if (user === "unavailable") return <Unavailable messages={messages.unavailable} />;
  const isAdmin = user?.isAdmin ?? false;
  const allTrips = isAdmin && (await searchParams).all === "true";
  const answer = await requestFromApi<ListedTrip[]>(allTrips ? "/trips?all=true" : "/trips");
  // Not through Refused: for any other error the list keeps its title above the message.
  if ("error" in answer && answer.error === "unavailable") return <Unavailable messages={messages.unavailable} />;
  const trips = "data" in answer ? answer.data : null;
  return (
    <PageStack>
      <PageTitle>{t.title}</PageTitle>
      {!trips ? (
        <Text role="alert" color="fg.error">
          {messages.errors.unknown}
        </Text>
      ) : (
        <TripList trips={trips} allTrips={isAdmin ? allTrips : null} theme={chosenTheme(user?.theme)} locale={locale} messages={messages}>
          <Button asChild>
            <NextLink href="/trips/new"><actionIcons.add />{trips.length === 0 ? t.createFirst : t.newTrip}</NextLink>
          </Button>
        </TripList>
      )}
    </PageStack>
  );
}
