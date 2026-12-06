import { PageStack, PageTitle } from "../../../components/layout.tsx";
import { TripForm } from "../../../components/trip-form.tsx";
import { messagesFor } from "../../../messages.ts";
import { requestLocale } from "../../../request-locale.ts";

export default async function NewTripPage() {
  const messages = messagesFor(await requestLocale());
  return (
    <PageStack>
      <PageTitle>{messages.trips.newTrip}</PageTitle>
      <TripForm messages={messages.trips} errors={messages.errors} />
    </PageStack>
  );
}
