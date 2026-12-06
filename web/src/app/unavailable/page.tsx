import { Unavailable } from "../../components/unavailable.tsx";
import { messagesFor } from "../../messages.ts";
import { requestLocale } from "../../request-locale.ts";

// Shown by the proxy at the address asked for, when the API could not say who the visitor is.
export default async function UnavailablePage() {
  return <Unavailable messages={messagesFor(await requestLocale()).unavailable} />;
}
