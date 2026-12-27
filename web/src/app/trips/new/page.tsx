import { BackLink } from "../../../components/back-link.tsx";
import { PageStack, PageTitle } from "../../../components/layout.tsx";
import { TripForm } from "../../../components/trip-form.tsx";
import { messagesFor } from "../../../messages.ts";
import { requestLocale } from "../../../request-locale.ts";

export default async function NewTripPage() {
  const messages = messagesFor(await requestLocale());
  return (
    <PageStack>
      <BackLink href="/">{messages.trips.title}</BackLink>
      <PageTitle>{messages.trips.newTrip}</PageTitle>
      <TripForm messages={messages.trips} errors={messages.errors} />
    </PageStack>
  );
}
