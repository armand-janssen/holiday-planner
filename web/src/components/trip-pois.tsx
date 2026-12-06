import type { Poi, Stay } from "@holiday-planner/shared";
import NextLink from "next/link";
import { actionIcons, sectionIcons } from "../icons.ts";
import type { Locale, Messages } from "../messages.ts";
import { Button } from "./button.tsx";
import { EmptyState, SectionCard } from "./layout.tsx";
import { PoiList } from "./poi-list.tsx";

/**
 * The POIs tab of a trip. The POIs of a stay are on that stay's page; here those that have no stay
 * yet, with how far each is from every stay; and, unless `readOnly`, the way to add one.
 */
export function TripPois({
  tripId,
  pois,
  stays,
  readOnly,
  locale,
  messages,
}: {
  tripId: string;
  pois: Poi[];
  stays: Stay[];
  readOnly: boolean;
  locale: Locale;
  messages: Pick<Messages, "pois" | "map">;
}) {
  const t = messages.pois;
  const unassigned = pois.filter((poi) => poi.stayId === null);
  return (
    // Its tab names the POIs; with POIs, the card is titled by its list: those without a stay.
    <SectionCard title={pois.length > 0 ? t.unassigned : undefined} icon={sectionIcons.pois} alignItems="start">
      {pois.length === 0 ? (
        <EmptyState icon={sectionIcons.pois}>{t.empty}</EmptyState>
      ) : unassigned.length === 0 ? (
        <EmptyState icon={sectionIcons.pois}>{t.emptyUnassigned}</EmptyState>
      ) : (
        <PoiList tripId={tripId} pois={unassigned} stays={stays} label={t.unassigned} mapMessages={messages.map} messages={t} locale={locale} />
      )}
      {!readOnly && (
        <Button asChild>
          <NextLink href={`/trips/${tripId}/pois/new`}>
            <actionIcons.add />
            {pois.length === 0 ? t.addFirst : t.add}
          </NextLink>
        </Button>
      )}
    </SectionCard>
  );
}
