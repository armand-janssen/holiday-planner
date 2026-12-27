import { Text } from "@chakra-ui/react";
import { nights, type Crossing } from "@holiday-planner/shared";
import NextLink from "next/link";
import { formatDate } from "../format.ts";
import { actionIcons, rowIcons, sectionIcons } from "../icons.ts";
import type { Locale, Messages } from "../messages.ts";
import { Button } from "./button.tsx";
import { legName } from "./leg-facts.tsx";
import { Chip, CompactList, EmptyState, ListRow, RowFacts, SectionCard } from "./layout.tsx";

/**
 * The crossings of a trip, under the stays on the Stays tab: in the order the API gives them (the
 * journey's), each with its harbours, dates, known times and nights on board; and, unless
 * `readOnly`, the way to add one. A reader of a trip without crossings sees nothing.
 */
export function TripCrossings({
  tripId,
  crossings,
  readOnly,
  locale,
  messages,
}: {
  tripId: string;
  crossings: Crossing[];
  readOnly: boolean;
  locale: Locale;
  messages: Pick<Messages, "crossings" | "legs">;
}) {
  if (readOnly && crossings.length === 0) return null;
  const t = messages.crossings;
  /** A date, with its time when that is known. */
  const moment = (date: string, time: string | null) => `${formatDate(new Date(date), locale)}${time ? ` ${time}` : ""}`;
  return (
    <SectionCard title={t.title} icon={sectionIcons.crossings} alignItems="start">
      {crossings.length === 0 ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <CompactList ordered aria-label={t.title}>
          {crossings.map((crossing) => {
            const aboard = nights(crossing.departureDate, crossing.arrivalDate);
            return (
              <ListRow key={crossing.id} icon={rowIcons.crossing}>
                <RowFacts align="center">
                  <Text as="span" fontWeight="bold" minW="0" overflowWrap="anywhere">
                    {legName(crossing, messages.legs)}
                  </Text>
                  <Chip>
                    {moment(crossing.departureDate, crossing.departureTime)} – {moment(crossing.arrivalDate, crossing.arrivalTime)}
                  </Chip>
                  {aboard > 0 && <Chip>{aboard === 1 ? t.night : t.nights.replace("{count}", String(aboard))}</Chip>}
                </RowFacts>
              </ListRow>
            );
          })}
        </CompactList>
      )}
      {!readOnly && (
        <Button asChild>
          <NextLink href={`/trips/${tripId}/crossings/new`}>
            <actionIcons.add />
            {t.add}
          </NextLink>
        </Button>
      )}
    </SectionCard>
  );
}
