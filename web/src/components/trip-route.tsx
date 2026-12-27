"use client";

import { Flex, Stack, Text } from "@chakra-ui/react";
import { TRAVEL_PROFILES, type ApiError, type Coordinates, type LegRoute, type Place, type TravelProfile } from "@holiday-planner/shared";
import { useState, type FormEvent } from "react";
import { formatDistance, formatDuration } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { Button } from "./button.tsx";
import { sectionIcons } from "../icons.ts";
import { Chip, EmptyState, FormRow, SectionCard } from "./layout.tsx";
import { SelectField } from "./select-field.tsx";

/**
 * The route between two of `places` (the trip's home, stays, harbours and POIs) for a mode: by car, by
 * bike or on foot. The user chooses and asks; the answer is the route's distance and travel time
 * here, and its line through `onRoute`, which gets null when there is no route to show any more:
 * after another choice, a refusal or a failure. The API's refusal (no route, routes unavailable)
 * is shown in words. The route lives in this page only: nothing keeps it. The answer has its
 * place from the start, so nothing below moves when it arrives: under the button its box is two lines high; beside
 * it the row of the mode's label and select holds the room, where an error's three close lines fit. From and to share
 * a line, and the mode, the button and the answer the next one where the width allows.
 */
export function TripRoute({
  places,
  messages,
  locale,
  onRoute,
  readOnly = false,
}: {
  places: Place[];
  messages: Pick<Messages, "route" | "travelTimes" | "errors">;
  locale: Locale;
  onRoute: (line: Coordinates[] | null) => void;
  /** A reader cannot add places: the empty state does not ask them to. */
  readOnly?: boolean;
}) {
  const t = messages.route;
  // The places by their position in the list: two places may have the same name.
  const [choice, setChoice] = useState<{ from: string; to: string; profile: TravelProfile }>({ from: "0", to: "1", profile: TRAVEL_PROFILES[0] });
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<LegRoute | string | null>(null);
  const numbers = places.map((_, index) => String(index));
  const names = Object.fromEntries(places.map((place, index) => [index, place.name]));
  const choose = <F extends keyof typeof choice>(field: F) => (value: (typeof choice)[F]) => {
    setChoice({ ...choice, [field]: value });
    // What is shown is the route of what is chosen.
    setAnswer(null);
    onRoute(null);
  };

  async function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // A form can be submitted without its button.
    if (busy || choice.from === choice.to) return;
    setBusy(true);
    let route: LegRoute | null = null;
    let code = "unknown";
    try {
      const point = ({ lat, lon }: Place) => ({ lat, lon });
      const response = await fetch("/api/routes/directions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from: point(places[Number(choice.from)]!), to: point(places[Number(choice.to)]!), profile: choice.profile }),
      });
      if (response.ok) route = (await response.json()) as LegRoute;
      else code = ((await response.json()) as ApiError).code;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setAnswer(route ?? (messages.errors as Record<string, string>)[code] ?? messages.errors.unknown);
    onRoute(route?.geometry ?? null);
    setBusy(false);
  }

  return (
    // In the Route tab, which names it.
    <SectionCard>
      {places.length < 2 ? (
        <EmptyState icon={sectionIcons.route}>{readOnly ? t.emptyReadOnly : t.empty}</EmptyState>
      ) : (
        <form method="post" onSubmit={calculate}>
          <Stack gap="2">
            <FormRow>
              <SelectField label={t.from} value={choice.from} options={numbers} names={names} onChange={choose("from")} disabled={busy} />
              <SelectField label={t.to} value={choice.to} options={numbers} names={names} onChange={choose("to")} disabled={busy} />
            </FormRow>
            <Flex wrap="wrap" gap="2" align="end">
              <SelectField label={t.mode} value={choice.profile} options={TRAVEL_PROFILES} names={messages.travelTimes.modes} onChange={choose("profile")} disabled={busy} />
              {/* From a place to itself there is nothing to calculate. */}
              <Button type="submit" loading={busy} disabled={choice.from === choice.to}>
                {t.calculate}
              </Button>
              {/* Next to the button where there is room for both chips, else under it: by width, not by what it shows, so it never jumps. */}
              <Flex minH="12" flex="1" minW="12rem" align="center">
                {answer === null ? (
                  <Text color="fg.muted">{t.none}</Text>
                ) : typeof answer === "string" ? (
                  // Close lines: beside the button a Dutch "routes unavailable" takes three, which then fit in the row's height (#137).
                  <Text role="alert" color="fg.error" lineHeight="shorter">
                    {answer}
                  </Text>
                ) : (
                  <Flex role="status" columnGap="2">
                    <Chip>{formatDistance(answer.distanceMeters, locale)}</Chip>
                    <Chip>{formatDuration(answer.durationSeconds, locale)}</Chip>
                  </Flex>
                )}
              </Flex>
            </Flex>
          </Stack>
        </form>
      )}
    </SectionCard>
  );
}
