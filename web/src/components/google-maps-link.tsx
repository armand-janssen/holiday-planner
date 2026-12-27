"use client";

import type { ButtonProps } from "@chakra-ui/react";
import { googleMapsUrl, type MappedPlace, type Place } from "@holiday-planner/shared";
import { actionIcons } from "../icons.ts";
import type { Messages } from "../messages.ts";
import { ActionLink } from "./action-button.tsx";

/**
 * The "Open in Google Maps" action of a place: a link that shows the place in Google Maps, in a
 * new tab or in its app: a place chosen from the search by its found name and address, any other at its coordinates. A row action: its icon alone or with its text, as
 * the theme says (FR-74), or with `inList` a quiet icon alone in every theme. Its text is the same for every place; its accessible name starts with
 * that text and ends with the place's name, so the links of a list can be told apart.
 */
export function GoogleMapsLink({
  place,
  messages,
  ...props
}: { place: Place & Partial<MappedPlace>; messages: Pick<Messages["map"], "openInGoogleMaps" | "openPlaceInGoogleMaps">; inList?: boolean } & Omit<ButtonProps, "children" | "asChild" | "variant">) {
  return (
    <ActionLink
      icon={actionIcons.openInGoogleMaps}
      href={googleMapsUrl(place)}
      target="_blank"
      rel="noopener noreferrer"
      // A function, so a name like "$&" is not read as a pattern.
      aria-label={messages.openPlaceInGoogleMaps.replace("{name}", () => place.name)}
      {...props}
    >
      {messages.openInGoogleMaps}
    </ActionLink>
  );
}
