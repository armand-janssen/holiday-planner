import type { Stay, StayOption } from "@holiday-planner/shared";

/** The stay with its one option, the chosen one, as the API gives it: nothing filled in but `facts`; and with `others`, added after it. */
export const withOption = <S extends Omit<Stay, "options">>(stay: S, facts: Partial<StayOption> = {}, others: StayOption[] = []): S & Pick<Stay, "options"> => ({
  ...stay,
  options: [{ id: `1${stay.id}`, chosen: true, type: stay.type, place: stay.place, priceCents: null, notes: null, url: null, availability: null, ...facts }, ...others],
});
