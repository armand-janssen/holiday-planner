"use client";

import { Flex, Text } from "@chakra-ui/react";
import type { ExamplePhotoState } from "@holiday-planner/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Locale, Messages } from "../messages.ts";
import { actionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { CardPicture, PictureCard } from "./layout.tsx";
import { PhotoChooser } from "./photo-chooser.tsx";
import { PhotoCredit, pictureVersion, usePhotoChoice } from "./photo-choice.tsx";

type Props = {
  /** The API address of the example photo, under /api. */
  path: string;
  /** The option of a stay it is the photo of: a choice and a removal are for that one, whichever is chosen by then. */
  optionId?: string;
  /** What the API answered about it when the page was made: so the page does not move when it is there. */
  state: ExamplePhotoState;
  /** The name of what the photo is an example for, for its alt text. */
  name: string;
  locale: Locale;
  /** May edit the trip: may find, replace and remove the example photo. */
  canEdit: boolean;
  messages: Pick<Messages, "examplePhoto" | "errors">;
};

/**
 * A place's example photo from Pixabay (FR-19), for a place without a picture of its own: the photo
 * the app stored, labelled "Example photo: {photographer} / Pixabay" with a link to its page on
 * Pixabay; for someone who may edit, buttons to choose another or remove it, or, without a photo,
 * to find one when photos can be searched. Shows nothing when there is nothing to show; a photo
 * that cannot be loaded is left out, and someone who may edit is told so.
 */
export function ExamplePhoto({ path, optionId, state, name, locale, canEdit, messages }: Props) {
  const t = messages.examplePhoto;
  const router = useRouter();
  // Someone may have chosen another option of the stay meanwhile: then the page brings that one, with its own photo.
  const refresh = optionId ? () => router.refresh() : undefined;
  const { photo, version, chosen, remove, busy, failed } = usePhotoChoice(path, state.photo, t.removeFailed, messages.errors, optionId, refresh);
  const [broken, setBroken] = useState(false);
  const shown = photo && !broken ? photo : null;
  if (!shown && !(canEdit && (photo || state.available))) return null;

  return (
    // Without a title: its label under the photo says what it is.
    <PictureCard aria-label={t.title}>
      {shown && (
        <CardPicture
          src={`${path}/file${pictureVersion(version, optionId)}`}
          alt={t.alt.replace("{name}", () => name)}
          onError={() => setBroken(true)}
          credit={<PhotoCredit label={t.label} photo={shown} source={t.source} />}
        />
      )}
      {photo && broken && <Text role="status">{t.broken}</Text>}
      {canEdit && (
        <Flex wrap="wrap" gap="2">
          {state.available && (
            <PhotoChooser
              path={path}
              optionId={optionId}
              locale={locale}
              label={photo ? t.another : t.find}
              title={t.chooserTitle}
              onChosen={(next) => {
                chosen(next);
                setBroken(false);
              }}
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
      {failed && (
        <Text role="alert" color="fg.error">
          {failed}
        </Text>
      )}
    </PictureCard>
  );
}
