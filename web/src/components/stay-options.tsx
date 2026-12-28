"use client";

import { Flex, Text } from "@chakra-ui/react";
import type { ApiError, Stay, StayOption } from "@holiday-planner/shared";
import { useState, type ReactNode } from "react";
import { actionIcons, sectionIcons, stayTypeIcons } from "../icons.ts";
import type { Locale, Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { useRemoval } from "../use-removal.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { GoogleMapsLink } from "./google-maps-link.tsx";
import { Chip, CompactList, ConfirmBox, ListRow, RowFacts, SectionCard } from "./layout.tsx";
import { NotesAndUrl } from "./notes-and-url.tsx";
import { OptionChips } from "./option-chips.tsx";
import { PlaceAddress } from "./place-address.tsx";

type Props = {
  tripId: string;
  stay: Stay;
  messages: Pick<Messages, "stays" | "places" | "map" | "errors">;
  locale: Locale;
  /** Opens the form of an option. Without it (a reader) nothing can be changed. */
  onEdit?: (option: StayOption) => void;
};

/**
 * The options of a stay (FR-09) as a card with a row for each, in the order they were added; the chosen one says so. Whoever may
 * edit the trip changes each, and chooses and removes each but the chosen one, removing after a confirmation that names it. `children` is under the list.
 */
export function StayOptions({ children, ...props }: Props & { children?: ReactNode }) {
  const t = props.messages.stays;
  return (
    <SectionCard title={t.options} icon={sectionIcons.stays} alignItems="start">
      <CompactList ordered aria-label={t.options}>
        {props.stay.options.map((option) => (
          <OptionRow key={option.id} option={option} {...props} />
        ))}
      </CompactList>
      {children}
    </SectionCard>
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

function OptionRow({ tripId, stay, option, messages, locale, onEdit }: Props & { option: StayOption }) {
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
