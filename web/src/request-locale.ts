import { headers } from "next/headers";
import { cache } from "react";
import { fetchCurrentUser } from "./current-user.ts";
import { pickLocale } from "./locale.ts";
import type { Locale } from "./messages.ts";

/** The logged-in user of the request being rendered, asked from the API once per request (see `fetchCurrentUser`). */
export const requestUser = cache(async () => fetchCurrentUser((await headers()).get("cookie")));

/** The UI language of the request being rendered: the user's choice, otherwise the browser's Accept-Language. */
export async function requestLocale(): Promise<Locale> {
  const user = await requestUser();
  return pickLocale((await headers()).get("accept-language"), user === "unavailable" ? null : user?.language);
}
