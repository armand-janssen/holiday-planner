"use client";

import { Flex, Text } from "@chakra-ui/react";
import type { ExamplePhotoState } from "@holiday-planner/shared";
import { useState, type ReactNode } from "react";
import type { Theme } from "../chosen-theme.ts";
import type { Locale, Messages } from "../messages.ts";
import { headerImage } from "../theme-photos.ts";
import { actionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { HeaderImage } from "./header-image.tsx";
import { creditBandPlacement, headerStrip, SectionCard } from "./layout.tsx";
import { PhotoChooser } from "./photo-chooser.tsx";
import { PhotoCredit, usePhotoChoice } from "./photo-choice.tsx";
import { useTripEditing } from "./trip-editing.tsx";

/** The opaque band the credit of a trip's own photo is on, over the photo: tokens whose contrast themes.test.ts checks. */
export const creditBand = { bg: "bg", color: "fg.muted" } as const;

type Props = {
  tripId: string;
  tripName: string;
  /** What the API answered about the trip's own header photo when the page was made; undefined without an answer. */
  state: ExamplePhotoState | undefined;
  /** The viewer's theme, whose photo shows when the trip has none of its own. */
  theme: Theme;
  /** May edit the trip: may choose, replace and remove its header photo, in edit mode (`TripEditing`). */
  canEdit: boolean;
  locale: Locale;
  messages: Pick<Messages, "headerPhoto" | "examplePhoto" | "errors">;
  /** The trip's name, dates and actions: under the photo, on the page itself. */
  children: ReactNode;
  /** Under the name and the rest of `children`: the trip's timeline strip (FR-83). */
  strip?: ReactNode;
};

/**
 * The top of the trip page (FR-82): the header photo as a low strip, the trip's own (with its credit
 * "Header photo: {photographer} / Pixabay") or else the viewer's theme's, or none for the default
 * theme; under it the trip's name and the rest of `children`, with, for someone who may edit, in edit mode buttons
 * to choose a photo from Pixabay (the search starting with the trip's name) and to remove it;
 * under them `strip`. When the trip's own photo cannot be loaded, someone who may edit is told so.
 */
export function TripHeader({ tripId, tripName, state, theme, canEdit, locale, messages, children, strip }: Props) {
  const t = messages.headerPhoto;
  const [editing] = useTripEditing();
  const path = `/api/trips/${encodeURIComponent(tripId)}/header-photo`;
  const { photo, version, chosen, remove, busy, failed } = usePhotoChoice(path, state?.photo ?? null, t.removeFailed, messages.errors);
  const image = headerImage(tripId, !!photo, theme);
  const src = image && photo && version ? `${image.src}?v=${version}` : image?.src;
  const [broken, setBroken] = useState<string | null>(null);

  return (
    // A card without a title: the trip's name in it is the page's.
    <SectionCard>
      {image && src && (
        <HeaderImage key={src} src={src} position={image.position} onBroken={() => setBroken(src)} {...headerStrip} data-testid="header-image">
          {photo && (
            <Text position="absolute" truncate {...creditBandPlacement} {...creditBand} data-testid="photo-credit">
              <PhotoCredit label={t.label} photo={photo} source={messages.examplePhoto.source} />
            </Text>
          )}
        </HeaderImage>
      )}
      <Flex wrap="wrap" align="center" columnGap="4" rowGap="1">
        {children}
        {canEdit && editing && (
          <Flex wrap="wrap" gap="2">
            {state?.available && (
              <PhotoChooser
                path={path}
                locale={locale}
                label={photo ? t.another : t.find}
                title={t.chooserTitle}
                words={tripName}
                onChosen={chosen}
                messages={messages}
              />
            )}
            {photo && (
              <ActionButton row icon={actionIcons.remove} variant="outline" loading={busy} onClick={remove}>
                {t.remove}
              </ActionButton>
            )}
          </Flex>
        )}
      </Flex>
      {canEdit && photo && broken === src && <Text role="status">{t.broken}</Text>}
      {strip}
      {failed && (
        <Text role="alert" color="fg.error">
          {failed}
        </Text>
      )}
    </SectionCard>
  );
}
