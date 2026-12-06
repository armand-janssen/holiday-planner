import { Text } from "@chakra-ui/react";
import type { Messages } from "../messages.ts";
import type { RequestError } from "../request-api.ts";
import { Unavailable } from "./unavailable.tsx";

/** Why a page's data is not there: what `requestFromApi` says, or a refusal the page decides itself. */
export type RefusedError = RequestError | "forbidden";

/**
 * Instead of a page whose data the API did not give (see `requestFromApi`): busy or down gets the
 * unavailable message with a way to try again, a refusal says why.
 */
export function Refused({ error, messages }: { error: RefusedError; messages: Pick<Messages, "errors" | "unavailable"> }) {
  if (error === "unavailable") return <Unavailable messages={messages.unavailable} />;
  return (
    <Text role="alert" color="fg.error">
      {messages.errors[error]}
    </Text>
  );
}
