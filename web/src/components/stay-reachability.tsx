"use client";

import { Box, Flex, Stack, Text } from "@chakra-ui/react";
import { TRAVEL_PROFILES, type ApiError, type Coordinates, type Me, type TravelProfile } from "@holiday-planner/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Messages } from "../messages.ts";
import { Button } from "./button.tsx";
import { sectionIcons } from "../icons.ts";
import { SectionCard } from "./layout.tsx";
import { SelectField } from "./select-field.tsx";

/** The minutes a mode offers: 5 up to its most, in steps of 5, as the codes of a select. */
const minuteOptions = (most: number) => Array.from({ length: Math.floor(most / 5) }, (_, index) => String((index + 1) * 5));

/**
 * The area reachable from a stay within some minutes by car, by bike or on foot (FR-26). The user
 * chooses and asks; the area goes to the map through `onArea`, which gets null when there is no
 * area to show any more: after hiding it, another choice, a refusal or a failure. The API's
 * refusal is shown in words. The answer line has its place from the start, so nothing below
 * moves when it arrives.
 */
export function StayReachability({
  place,
  maxMinutes,
  messages,
  onArea,
}: {
  place: Coordinates;
  maxMinutes: Me["isochroneMaxMinutes"];
  messages: Pick<Messages, "reachability" | "travelTimes" | "errors">;
  onArea: (area: Coordinates[][] | null) => void;
}) {
  const t = messages.reachability;
  const [profile, setProfile] = useState<TravelProfile>(TRAVEL_PROFILES[0]);
  const [minutes, setMinutes] = useState(String(Math.min(15, maxMinutes[profile])));
  const [busy, setBusy] = useState(false);
  // Aborted when the tool goes (the stay is edited): a late answer must not reach the map.
  const gone = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    gone.current = controller;
    return () => controller.abort();
  }, []);
  // What is shown: the choice the area is of, or the message of why there is none.
  const [answer, setAnswer] = useState<{ profile: TravelProfile; minutes: string } | string | null>(null);
  const options = minuteOptions(maxMinutes[profile]);
  const names = Object.fromEntries(options.map((each) => [each, t.minutesOption.replace("{minutes}", each)]));

  const clear = () => {
    setAnswer(null);
    onArea(null);
  };
  const chooseProfile = (next: TravelProfile) => {
    setProfile(next);
    // A mode with a lower most takes the minutes down to it.
    setMinutes(String(Math.min(Number(minutes), maxMinutes[next])));
    clear();
  };
  const chooseMinutes = (next: string) => {
    setMinutes(next);
    clear();
  };

  async function show(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // A form can be submitted without its button.
    if (busy) return;
    setBusy(true);
    // Made when the tool appeared, before anything can be submitted.
    const { signal } = gone.current!;
    let area: Coordinates[][] | null = null;
    let code = "unknown";
    try {
      const response = await fetch("/api/routes/isochrone", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location: { lat: place.lat, lon: place.lon }, profile, minutes: Number(minutes) }),
        signal,
      });
      if (response.ok) area = ((await response.json()) as { area: Coordinates[][] }).area;
      else code = ((await response.json()) as ApiError).code;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    if (signal.aborted) return;
    const refused = code === "no_route" ? t.noRoute : ((messages.errors as Record<string, string>)[code] ?? messages.errors.unknown);
    setAnswer(area ? { profile, minutes } : refused);
    onArea(area);
    setBusy(false);
  }

  return (
    <SectionCard title={t.title} icon={sectionIcons.reachability}>
      <form method="post" onSubmit={show}>
        <Stack gap="3">
          <Flex wrap="wrap" gap="3">
            <SelectField label={t.mode} value={profile} options={TRAVEL_PROFILES} names={messages.travelTimes.modes} onChange={chooseProfile} disabled={busy} />
            <SelectField label={t.minutes} value={minutes} options={options} names={names} onChange={chooseMinutes} disabled={busy} />
          </Flex>
          <Flex wrap="wrap" gap="2">
            <Button type="submit" loading={busy}>
              {t.show}
            </Button>
            <Button variant="outline" disabled={busy || answer === null || typeof answer === "string"} onClick={clear}>
              {t.hide}
            </Button>
          </Flex>
          <Box minH="12">
            {answer === null ? (
              <Text color="fg.muted">{t.none}</Text>
            ) : typeof answer === "string" ? (
              <Text role="alert" color="fg.error">
                {answer}
              </Text>
            ) : (
              <Text role="status" fontWeight="bold">
                {t.shown.replace("{mode}", messages.travelTimes.modes[answer.profile]).replace("{minutes}", answer.minutes)}
              </Text>
            )}
          </Box>
        </Stack>
      </form>
    </SectionCard>
  );
}
