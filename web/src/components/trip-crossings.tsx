import { Link } from "@chakra-ui/react";
import type { Crossing } from "@holiday-planner/shared";
import NextLink from "next/link";
import { actionIcons, rowIcons, sectionIcons } from "../icons.ts";
import type { Locale, Messages } from "../messages.ts";
import { Button } from "./button.tsx";
import { CrossingFacts } from "./crossing-facts.tsx";
import { legName } from "./leg-facts.tsx";
import { CompactList, EmptyState, ListRow, RowFacts, SectionCard } from "./layout.tsx";

/**
 * The crossings of a trip, under the stays on the Stays tab: in the order the API gives them (the
 * journey's), each with its harbours as a link to its page, its dates, known times and nights on board; and, unless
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
  return (
    <SectionCard title={t.title} icon={sectionIcons.crossings} alignItems="start">
      {crossings.length === 0 ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <CompactList ordered aria-label={t.title}>
          {crossings.map((crossing) => (
            <ListRow key={crossing.id} icon={rowIcons.crossing}>
              <RowFacts align="center">
                <Link asChild fontWeight="bold" minW="0" overflowWrap="anywhere">
                  <NextLink href={`/trips/${tripId}/crossings/${crossing.id}`}>{legName(crossing, messages.legs)}</NextLink>
                </Link>
                <CrossingFacts crossing={crossing} locale={locale} messages={t} />
              </RowFacts>
            </ListRow>
          ))}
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
