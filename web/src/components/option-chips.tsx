import { chosenIsFull, chosenOption, formatPrice, otherIsBooked, hasDates, pricePerNight, type NoStayDates, type Stay, type StayDates, type StayOption } from "@holiday-planner/shared";
import { noticeIcon } from "../icons.ts";
import type { Locale, Messages } from "../messages.ts";
import { Chip, Notice } from "./layout.tsx";

/** The availability of an option of a stay, and its price with the price per night of the stay's `dates` when it has them: each a chip, only when filled in. */
export function OptionChips({ option: { availability, priceCents }, dates, messages: t, locale }: { option: StayOption; dates: StayDates | NoStayDates; messages: Messages["stays"]; locale: Locale }) {
  return (
    <>
      {availability && <Chip>{t.availabilities[availability]}</Chip>}
      {priceCents !== null && (
        <Chip>
          {hasDates(dates)
            ? t.priceWithNight.replace("{price}", formatPrice(priceCents, locale)).replace("{perNight}", formatPrice(pricePerNight(priceCents, dates), locale))
            : formatPrice(priceCents, locale)}
        </Chip>
      )}
    </>
  );
}

/** Where a stay is one of many (the timeline, the Stays tab): the availability of its chosen option, a warning when that is full, and how many options it has when there are more. */
export function StayChips({ stay, messages: t }: { stay: Stay; messages: Messages["stays"] }) {
  const { availability } = chosenOption(stay);
  return (
    <>
      {availability && <Chip icon={chosenIsFull(stay) ? noticeIcon : undefined}>{t.availabilities[availability]}</Chip>}
      {stay.options.length > 1 && <Chip>{t.optionCount.replace("{count}", String(stay.options.length))}</Chip>}
    </>
  );
}

/** Under those chips: that another option than the chosen one is booked. That the chosen one is full its chip says. */
export function StayNotice({ stay, messages: t }: { stay: Stay; messages: Messages["stays"] }) {
  return otherIsBooked(stay) && <Notice textStyle="sm">{t.otherBookedShort}</Notice>;
}
