import { nights, type Crossing } from "@holiday-planner/shared";
import { formatDate } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { Chip } from "./layout.tsx";

/** A date of a crossing, with its time when that is known. */
export const moment = (date: string, time: string | null, locale: Locale) => `${formatDate(new Date(date), locale)}${time ? ` ${time}` : ""}`;

/** A crossing's dates, with its times when known, and its nights on board when it has any, as chips: in the trip's list, on its card on the timeline and on its own page. */
export function CrossingFacts({ crossing, locale, messages: t }: { crossing: Crossing; locale: Locale; messages: Messages["crossings"] }) {
  const aboard = nights(crossing.departureDate, crossing.arrivalDate);
  return (
    <>
      <Chip>
        {moment(crossing.departureDate, crossing.departureTime, locale)} – {moment(crossing.arrivalDate, crossing.arrivalTime, locale)}
      </Chip>
      {aboard > 0 && <Chip>{aboard === 1 ? t.night : t.nights.replace("{count}", String(aboard))}</Chip>}
    </>
  );
}
