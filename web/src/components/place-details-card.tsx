"use client";

import { Flex, Link, Text } from "@chakra-ui/react";
import { isCommonsPage, isWebUrl, type ApiError, type ExamplePhotoState, type MappedPlace, type PlaceDetails, type Poi } from "@holiday-planner/shared";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { Locale, Messages } from "../messages.ts";
import { useFetched } from "../use-fetched.ts";
import { actionIcons, sectionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { ExamplePhoto } from "./example-photo.tsx";
import { pictureVersion } from "./photo-choice.tsx";
import { CardPicture, PictureCard } from "./layout.tsx";

type Props = {
  tripId: string;
  /** The stay, with its chosen option when the page was made, or the POI whose place this is. */
  of: { stays: string; optionId: string } | { pois: string };
  place: MappedPlace;
  locale: Locale;
  /** May edit the trip: may refresh the details and, for a POI, use the website. */
  canEdit: boolean;
  /** The POI whose url "use this website" fills; a stay has no url. */
  poi?: Poi;
  /**
   * The place's example photo as the API gave it when the page was made (FR-19): shown or offered
   * when the place has no picture of its own. Without it, none.
   */
  examplePhoto?: ExamplePhotoState;
  messages: Pick<Messages, "placeDetails" | "examplePhoto" | "errors">;
};

/** The website from the details, only when it is an http or https address: anything else is never a link nor saved. */
export const safeWebsite = (details: PlaceDetails) => (details.website && isWebUrl(details.website) ? details.website : null);

/** Whether "use this website" is offered: to someone who may edit, for a POI whose url is not that website already. */
export const offersWebsite = (details: PlaceDetails, poi: Poi | undefined, canEdit: boolean) => {
  const website = safeWebsite(details);
  return canEdit && !!poi && !!website && website !== poi.url;
};

/** The picture's page on Commons, only when it is one: anything else is never a link. */
export const commonsPage = (details: PlaceDetails) => (isCommonsPage(details.picture?.page) ? details.picture.page : null);

/**
 * What OpenStreetMap, Wikidata and Wikimedia Commons know about a place chosen from the search: its
 * picture with its credit, its description, its website and its opening hours as OpenStreetMap
 * writes them, with where they come from. Fetched by the browser once the page is there, so the
 * page never waits for it; the picture comes from the app, never from Commons. A place without an
 * OpenStreetMap object, without details, or whose details cannot be had shows nothing at all; a
 * picture that cannot be loaded is left out. The texts are shown as text, never as HTML.
 * Under it, or on its own, the place's example photo when it has no picture of its own: a real
 * picture comes first, so the example photo is neither shown nor offered next to one.
 */
export function PlaceDetailsCard(props: Props) {
  const { tripId, of, place, locale, canEdit, messages } = props;
  const example = props.examplePhoto && (
    <ExamplePhoto
      state={props.examplePhoto}
      path={`/api/trips/${tripId}/${"stays" in of ? `stays/${of.stays}` : `pois/${of.pois}`}/example-photo`}
      optionId={"stays" in of ? of.optionId : undefined}
      name={place.name}
      locale={locale}
      canEdit={canEdit}
      messages={{ examplePhoto: messages.examplePhoto, errors: messages.errors }}
    />
  );
  // Made by a click or typed coordinates: no details to ask.
  return props.place.osm ? <FetchedDetails {...props} example={example} /> : example || null;
}

function FetchedDetails({ tripId, of, place, locale, canEdit, poi, messages, example }: Props & { example: ReactNode }) {
  const t = messages.placeDetails;
  const router = useRouter();
  const path = `/api/trips/${tripId}/${"stays" in of ? `stays/${of.stays}` : `pois/${of.pois}`}/details`;
  const fetched = useFetched<PlaceDetails>(`${path}?lang=${locale}`, JSON.stringify(place.osm));
  const [refreshed, setRefreshed] = useState<PlaceDetails | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Counts the refreshes, so a new picture is asked for under a new address; and whether the picture failed to load.
  const [version, setVersion] = useState(0);
  const [pictureFailed, setPictureFailed] = useState(false);
  const details = refreshed ?? (fetched && fetched !== "failed" && !("code" in fetched) ? fetched : null);
  // Until it is known whether the place has a picture, no example photo either.
  if (!fetched && !refreshed) return null;
  // The example photo always in the same place, as the second of two: so a photo just chosen stays
  // when a refresh changes what the card shows.
  const exampleAlone = (
    <>
      {null}
      {example}
    </>
  );
  if (!details) return exampleAlone;
  const website = safeWebsite(details);
  const picture = pictureFailed ? null : details.picture;
  if (!details.description && !website && !details.openingHours && !picture) return exampleAlone;
  const page = commonsPage(details);

  /** Says why `action` failed, with the API's own reason when it gave one. */
  const fail = (action: string, failure: ApiError) =>
    setFailed(`${action} ${(messages.errors as Record<string, string>)[failure.code] ?? messages.errors.unknown}`);

  async function refresh() {
    setBusy(true);
    setFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(`${path}/refresh?lang=${locale}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      if (response.ok) {
        setRefreshed((await response.json()) as PlaceDetails);
        setVersion((count) => count + 1);
        setPictureFailed(false);
        return setBusy(false);
      }
      failure = (await response.json()) as ApiError;
    } catch {
      // The general message. The details shown stay as they were.
    }
    fail(t.refreshFailed, failure);
    setBusy(false);
  }

  /** Saves the website as the POI's url through the POI's own update, with everything else as it is. */
  async function takeWebsite() {
    if (!poi || !website) return;
    setBusy(true);
    setFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const { place, category, notes, source, stayId } = poi;
      const response = await fetch(`/api/trips/${tripId}/pois/${poi.id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ place, category, url: website, notes, source, stayId }),
      });
      if (response.ok) {
        router.refresh();
        return setBusy(false);
      }
      failure = (await response.json()) as ApiError;
    } catch {
      // The general message.
    }
    fail(t.useWebsiteFailed, failure);
    setBusy(false);
  }

  const card = (
    <PictureCard title={t.title} icon={sectionIcons.placeDetails}>
      {picture && (
        <CardPicture
          src={`${path.replace(/\/details$/, "/picture")}${pictureVersion(version, "stays" in of ? of.optionId : undefined)}`}
          alt={t.pictureAlt.replace("{name}", () => place.name)}
          onError={() => setPictureFailed(true)}
          credit={
            <>
              {t.picture}: {picture.author} ·{" "}
              {picture.licenceUrl && isWebUrl(picture.licenceUrl) ? (
                <Link href={picture.licenceUrl} target="_blank" rel="noopener noreferrer">
                  {picture.licence}
                </Link>
              ) : (
                picture.licence
              )}
              {page && (
                <>
                  {" · "}
                  <Link href={page} target="_blank" rel="noopener noreferrer">
                    {t.pictureSource}
                  </Link>
                </>
              )}
            </>
          }
        />
      )}
      {details.description && <Text overflowWrap="anywhere">{details.description}</Text>}
      {website && (
        <Text overflowWrap="anywhere">
          {t.website}:{" "}
          <Link href={website} target="_blank" rel="noopener noreferrer">
            {website}
          </Link>
        </Text>
      )}
      {details.openingHours && (
        <Text overflowWrap="anywhere">
          {t.openingHours}: {details.openingHours}
        </Text>
      )}
      <Text textStyle="sm" color="fg.muted">
        {t.source}
      </Text>
      {canEdit && (
        <Flex wrap="wrap" gap="2">
          {offersWebsite(details, poi, canEdit) && (
            <Button loading={busy} onClick={takeWebsite}>
              {t.useWebsite}
            </Button>
          )}
          <ActionButton row icon={actionIcons.refresh} variant="outline" loading={busy} onClick={refresh}>
            {t.refresh}
          </ActionButton>
        </Flex>
      )}
      {failed && (
        <Text role="alert" color="fg.error">
          {failed}
        </Text>
      )}
    </PictureCard>
  );
  return (
    <>
      {card}
      {!picture && example}
    </>
  );
}
