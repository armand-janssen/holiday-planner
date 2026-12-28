import { formatPrice, pricePerNight, type StayDates, type StayOption } from "@holiday-planner/shared";
import type { Locale, Messages } from "../messages.ts";
import { Chip } from "./layout.tsx";

/** The availability of an option of a stay, and its price with the price per night of the stay's `dates`: each a chip, only when filled in. */
export function OptionChips({ option: { availability, priceCents }, dates, messages: t, locale }: { option: StayOption; dates: StayDates; messages: Messages["stays"]; locale: Locale }) {
  return (
    <>
      {availability && <Chip>{t.availabilities[availability]}</Chip>}
      {priceCents !== null && (
        <Chip>{t.priceWithNight.replace("{price}", formatPrice(priceCents, locale)).replace("{perNight}", formatPrice(pricePerNight(priceCents, dates), locale))}</Chip>
      )}
    </>
  );
}
