"use client";

import { Stack, Text } from "@chakra-ui/react";
import { poisOfDay, stayDays, type ApiError, type Poi, type Stay, type WithDates } from "@holiday-planner/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { formatDate } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { categoryOf } from "../poi-categories.ts";
import { poiIcons, sectionIcons } from "../icons.ts";
import { Button } from "./button.tsx";
import { CompactList, EmptyState, ListRow, RowFacts, SectionCard, SubHeading } from "./layout.tsx";
import { usePoiCategories } from "./poi-categories.tsx";
import { SelectField } from "./select-field.tsx";

/**
 * The day planning of a stay (FR-50 to FR-52): each of its days, from the arrival day up to and
 * including the departure day, with the POIs planned on it in order, and apart from them the
 * stay's POIs without a day. Each POI's day is chosen here, and within a day a POI moves up or
 * down. A change is saved at once, after which the page's data is fetched again. With
 * `readOnly` (a reader) the plan is only shown.
 */
export function StayDays({
  tripId,
  stay,
  pois,
  messages,
  locale,
  readOnly = false,
}: {
  tripId: string;
  stay: WithDates<Stay>;
  /** The POIs assigned to the stay. */
  pois: Poi[];
  messages: Pick<Messages, "days" | "errors">;
  locale: Locale;
  readOnly?: boolean;
}) {
  const t = messages.days;
  const categories = usePoiCategories();
  const router = useRouter();
  const [sending, setSending] = useState(false);
  // Until the page's new data is there, its old order must not be sent.
  const [refreshing, startRefresh] = useTransition();
  const [failed, setFailed] = useState<string | null>(null);
  const days = stayDays(stay);
  // "" is no day.
  const choices = ["", ...days];
  const dayNames = Object.fromEntries([["", t.noDay], ...days.map((day) => [day, formatDate(new Date(day), locale)])]);
  // A function, so a name like "$&" is not read as a pattern.
  const named = (text: string, poi: Poi) => text.replace("{name}", () => poi.place.name);

  async function send(path: string, body: unknown) {
    // One change at a time: the controls are disabled, and this holds for any event that comes anyway.
    if (sending || refreshing) return;
    setSending(true);
    setFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(`/api/trips/${tripId}${path}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        setSending(false);
        return startRefresh(() => router.refresh());
      }
      failure = (await response.json()) as ApiError;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    // A refused list or day is one the page no longer had right: the general message too.
    const why = failure.code === "validation_failed" ? undefined : (messages.errors as Record<string, string>)[failure.code];
    setFailed(`${t.failed} ${why ?? messages.errors.unknown}`);
    setSending(false);
  }

  const item = (poi: Poi, day?: { day: string; order: Poi[]; index: number }) => {
    const move = (by: number) => {
      const ids = day!.order.map(({ id }) => id);
      [ids[day!.index], ids[day!.index + by]] = [ids[day!.index + by], ids[day!.index]];
      return send(`/stays/${stay.id}/days/${day!.day}`, { poiIds: ids });
    };
    return (
      <ListRow key={poi.id} icon={poiIcons[categoryOf(categories, poi.category).icon]}>
        <RowFacts align="center" columnGap="2" rowGap="1">
          <Text fontWeight="bold" overflowWrap="anywhere" minW="0" me="auto">
            {poi.place.name}
          </Text>
          {!readOnly && (
            <>
              <SelectField
                // The name is in front of it: the label is for a screen reader.
                labelHidden
                label={named(t.dayOf, poi)}
                value={poi.day ?? ""}
                options={choices}
                names={dayNames}
                disabled={sending || refreshing}
                onChange={(chosen) => send(`/pois/${poi.id}/day`, { day: chosen || null })}
              />
              {day && (
                <>
                  <Button variant="outline" aria-label={named(t.moveUp, poi)} disabled={sending || refreshing || day.index === 0} onClick={() => move(-1)}>
                    {t.up}
                  </Button>
                  <Button
                    variant="outline"
                    aria-label={named(t.moveDown, poi)}
                    disabled={sending || refreshing || day.index === day.order.length - 1}
                    onClick={() => move(1)}
                  >
                    {t.down}
                  </Button>
                </>
              )}
            </>
          )}
        </RowFacts>
      </ListRow>
    );
  };

  const withoutDay = pois.filter((poi) => poi.day === null);
  return (
    <SectionCard title={t.title} icon={sectionIcons.days}>
      {failed && (
        <Text role="alert" color="fg.error">
          {failed}
        </Text>
      )}
      {days.map((day) => {
        const order = poisOfDay(pois, day);
        return (
          <Stack key={day} gap="1">
            <SubHeading>{dayNames[day]}</SubHeading>
            {order.length === 0 ? (
              <EmptyState>{t.emptyDay}</EmptyState>
            ) : (
              <CompactList ordered aria-label={dayNames[day]}>
                {order.map((poi, index) => item(poi, { day, order, index }))}
              </CompactList>
            )}
          </Stack>
        );
      })}
      <SubHeading>{t.withoutDay}</SubHeading>
      {withoutDay.length === 0 ? (
        <EmptyState>{t.emptyWithoutDay}</EmptyState>
      ) : (
        <CompactList aria-label={t.withoutDay}>
          {withoutDay.map((poi) => item(poi))}
        </CompactList>
      )}
    </SectionCard>
  );
}
