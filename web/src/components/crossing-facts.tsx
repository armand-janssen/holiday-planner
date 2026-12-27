import { nights, type Crossing } from "@holiday-planner/shared";
import { formatDate } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { Chip } from "./layout.tsx";

/** A crossing's dates, with its times when known, and its nights on board when it has any, as chips: in the trip's list, on its card on the timeline and on its own page. */
export function CrossingFacts({ crossing, locale, messages: t }: { crossing: Crossing; locale: Locale; messages: Messages["crossings"] }) {
  /** A date, with its time when that is known. */
  const moment = (date: string, time: string | null) => `${formatDate(new Date(date), locale)}${time ? ` ${time}` : ""}`;
  const aboard = nights(crossing.departureDate, crossing.arrivalDate);
  return (
    <>
      <Chip>
        {moment(crossing.departureDate, crossing.departureTime)} – {moment(crossing.arrivalDate, crossing.arrivalTime)}
      </Chip>
      {aboard > 0 && <Chip>{aboard === 1 ? t.night : t.nights.replace("{count}", String(aboard))}</Chip>}
    </>
  );
}
