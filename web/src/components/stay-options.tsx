"use client";

import { Flex, Stack, Text } from "@chakra-ui/react";
import { chosenOption, drivesDifference, hasDates, type ApiError, type OptionDrives, type Place, type Stay, type StayOption, type TravelMode } from "@holiday-planner/shared";
import { useState, type ReactNode } from "react";
import { formatDifference, formatDistance, formatDuration } from "../format.ts";
import { actionIcons, sectionIcons, stayTypeIcons } from "../icons.ts";
import type { Locale, Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { send } from "../send.ts";
import { useRemoval } from "../use-removal.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { GoogleMapsLink } from "./google-maps-link.tsx";
import { LegFacts, LegTimesNote } from "./leg-facts.tsx";
import { Chip, CompactList, ConfirmBox, ListRow, RowFacts, SectionCard } from "./layout.tsx";
import { NotesAndUrl } from "./notes-and-url.tsx";
import { OptionChips } from "./option-chips.tsx";
import { PlaceAddress } from "./place-address.tsx";

type Props = {
  tripId: string;
  stay: Stay;
  /** The places the journey comes from to this stay and goes on to, null where it has no step. */
  around: { before: Place | null; after: Place | null };
  messages: Pick<Messages, "stays" | "legs" | "places" | "map" | "errors">;
  locale: Locale;
  /** Opens the form of an option. Without it (a reader) nothing can be changed. */
  onEdit?: (option: StayOption) => void;
};

/**
 * The options of a stay (FR-09) as a card with a row for each, in the order they were added; the chosen one says so. Whoever may
 * edit the trip changes each, and chooses and removes each but the chosen one, removing after a confirmation that names it.
 * Everyone can compare their drives (FR-28), which are asked for only then. A row has the place for them from the start, so none
 * moves when they come. For a stay without dates nothing is said about drives. `children` is under the list, after that button.
 */
export function StayOptions({ travelMode, children, ...props }: Props & { travelMode: TravelMode; children?: ReactNode }) {
  const { tripId, stay, around, messages } = props;
  const t = messages.stays;
  // What the drives are about: when it changes, the ones that were asked for are no longer the stay's.
  const key = JSON.stringify([stay, around, travelMode]);
  const [compared, setCompared] = useState<{ key: string; drives: OptionDrives[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const drives = compared?.key === key ? compared.drives : null;

  async function compare() {
    setBusy(true);
    setFailed(null);
    const answer = await send<OptionDrives[]>("GET", `/api/trips/${tripId}/stays/${stay.id}/options/drives`);
    if ("code" in answer) setFailed((messages.errors as Record<string, string>)[answer.code] ?? messages.errors.unknown);
    else setCompared({ key, drives: answer });
    setBusy(false);
  }

  const missing = drives?.some(({ before, after }) => [before, after].some((drive) => drive && "status" in drive && drive.status === "unavailable"));
  const problem = busy ? null : (failed ?? (missing ? t.someDrivesUnavailable : null));
  return (
    <SectionCard title={t.options} icon={sectionIcons.stays} alignItems="start">
      <CompactList ordered aria-label={t.options}>
        {stay.options.map((option) => (
          <OptionRow key={option.id} option={option} drives={drives} comparing={busy} {...props} />
        ))}
      </CompactList>
      {around.before || around.after ? (
        <>
          <Flex wrap="wrap" gap="2" align="center">
            <ActionButton icon={actionIcons.compareDrives} variant="outline" loading={busy} onClick={compare}>
              {t.compareDrives}
            </ActionButton>
            {children}
          </Flex>
          {/* Always there, so a screen reader hears what comes in it, and with room for a line. */}
          <Text role="status" minH="1lh" color={problem ? "fg.error" : undefined}>
            {busy ? t.calculatingDrives : (problem ?? (drives && t.drivesThere))}
          </Text>
          <LegTimesNote travelMode={travelMode} messages={messages.legs} />
        </>
      ) : (
        <>
          {hasDates(stay) && <Text color="fg.muted">{t.noDrives}</Text>}
          {children}
        </>
      )}
    </SectionCard>
  );
}

/**
 * The drives of an option in its row: from the step before, to the step after, and for another than the chosen one the
 * difference over both; a side without a step is left out. Until they are asked for, and where one is missing, a dash. Each value has a line of its own under its name on a narrow
 * screen, beside it on a wider one, as high without a value as with one.
 */
function OptionDrivesFacts({ option, stay, around, drives, comparing, messages, locale }: Props & { option: StayOption; drives: OptionDrives[] | null; comparing: boolean }) {
  const t = messages.stays;
  const own = drives?.find(({ optionId }) => optionId === option.id);
  const chosen = drives?.find(({ optionId }) => optionId === chosenOption(stay).id);
  const difference = !option.chosen && own && chosen ? drivesDifference(own, chosen) : null;
  const waiting = comparing && !drives;
  const side = (place: Place | null, name: string, drive: OptionDrives["before"] | undefined) =>
    place && { name: name.replace("{name}", () => place.name), value: <LegFacts leg={drive ?? null} error={!drive && !waiting} locale={locale} messages={messages.legs} /> };
  const lines = [
    side(around.before, t.driveFrom, own?.before),
    side(around.after, t.driveTo, own?.after),
    !option.chosen && {
      name: t.driveDifference,
      value: difference ? (
        <>
          <Chip>{formatDifference(formatDistance, difference.distanceMeters, locale)}</Chip>
          <Chip>{formatDifference(formatDuration, difference.durationSeconds, locale)}</Chip>
        </>
      ) : (
        <LegFacts leg={null} error={!waiting} locale={locale} messages={messages.legs} />
      ),
    },
  ].filter((line) => !!line);
  return (
    // A function, so a name like "$&" is not read as a pattern.
    <Stack role="group" aria-label={t.drivesOf.replace("{name}", () => option.place.name)} gap="1" textStyle="sm">
      {lines.map(({ name, value }, index) => (
        <Flex key={index} direction={{ base: "column", md: "row" }} columnGap="3" align={{ md: "center" }}>
          <Text as="span" w={{ md: "18rem" }} flexShrink="0" color="fg.muted" overflowWrap="anywhere">
            {name}
          </Text>
          <Flex as="span" minH="6" align="center" columnGap="2">
            {value}
          </Flex>
        </Flex>
      ))}
    </Stack>
  );
}

/** The button that makes an option the chosen one, after which the stay's page is loaded afresh; under it why that did not work. `size` for one in a popup. */
export function ChooseOption({ tripId, stayId, option, messages, size }: { tripId: string; stayId: string; option: StayOption; messages: Pick<Messages, "stays" | "errors">; size?: "xs" }) {
  const t = messages.stays;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  async function choose() {
    setBusy(true);
    setFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(`/api/trips/${tripId}/stays/${stayId}/options/${option.id}/choose`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      if (response.ok) return loadPage(`/trips/${tripId}/stays/${stayId}`);
      failure = (await response.json()) as ApiError;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setFailed(`${t.chooseFailed} ${(messages.errors as Record<string, string>)[failure.code] ?? messages.errors.unknown}`);
    setBusy(false);
  }

  return (
    <>
      <ActionButton icon={actionIcons.chooseOption} size={size} variant="outline" loading={busy} aria-label={t.chooseNamed.replace("{name}", () => option.place.name)} onClick={choose}>
        {t.choose}
      </ActionButton>
      {failed && (
        // Last in a row of buttons, on a line of its own.
        <Text role="alert" color="fg.error" order="1" flexBasis="full">
          {failed}
        </Text>
      )}
    </>
  );
}

function OptionRow({ drives, comparing, ...props }: Props & { option: StayOption; drives: OptionDrives[] | null; comparing: boolean }) {
  const { tripId, stay, option, around, messages, locale, onEdit } = props;
  const t = messages.stays;
  const { name } = option.place;
  const [removing, setRemoving] = useState(false);
  const page = `/trips/${tripId}/stays/${stay.id}`;
  const { busy, failed, remove, clearFailed } = useRemoval(`/api${page}/options/${option.id}`, page, messages.errors);
  return (
    <ListRow icon={stayTypeIcons[option.type]} rowGap="1">
      <RowFacts align="center" rowGap="1">
        <Text fontWeight="bold" minW="0" overflowWrap="anywhere">
          {name}
        </Text>
        {option.chosen && <Chip variant="solid" bg="colorPalette.solid">{t.chosen}</Chip>}
        <Chip>{t.types[option.type]}</Chip>
        <OptionChips option={option} dates={stay} messages={t} locale={locale} />
      </RowFacts>
      <PlaceAddress address={option.place.address} of={name} messages={messages.places} />
      <NotesAndUrl notes={option.notes} url={option.url} />
      {(around.before || around.after) && <OptionDrivesFacts {...props} drives={drives} comparing={comparing} />}
      {removing ? (
        // Functions, so a name like "$&" is not read as a pattern.
        <ConfirmBox my="1" question={t.removeOptionConfirm.replace("{name}", () => name)} error={failed}>
          <ActionButton icon={actionIcons.remove} colorPalette="red" loading={busy} onClick={remove}>
            {t.removeOptionConfirmed}
          </ActionButton>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setRemoving(false);
              clearFailed();
            }}
          >
            {t.cancel}
          </Button>
        </ConfirmBox>
      ) : (
        <Flex wrap="wrap" gap="2" py="1">
          {onEdit && !option.chosen && <ChooseOption tripId={tripId} stayId={stay.id} option={option} messages={messages} />}
          <GoogleMapsLink place={option.place} messages={messages.map} />
          {onEdit && (
            <ActionButton row icon={actionIcons.edit} variant="outline" aria-label={t.editNamed.replace("{name}", () => name)} onClick={() => onEdit(option)}>
              {t.edit}
            </ActionButton>
          )}
          {onEdit && !option.chosen && (
            <ActionButton row icon={actionIcons.remove} variant="outline" colorPalette="red" aria-label={t.removeNamed.replace("{name}", () => name)} onClick={() => setRemoving(true)}>
              {t.remove}
            </ActionButton>
          )}
        </Flex>
      )}
    </ListRow>
  );
}
