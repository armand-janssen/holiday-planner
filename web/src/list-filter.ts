import { chosenOption, type Stay, type StayOption } from "@holiday-planner/shared";

/** From how many POIs or stays the trip's page offers to search and filter them: a shorter list stays calm. */
export const FILTER_FROM = 6;

/** The choice of POIs without a stay; "" is every stay. */
export const NO_STAY = "none";

/** What a list of POIs or stays is searched and filtered by: `kinds` are categories or types of stay. */
export type Filters = { search: string; kinds: string[]; stay: string };

export const noFilters: Filters = { search: "", kinds: [], stay: "" };

/**
 * The filters that count for a list of `total` items, which has these kinds and stays: a choice that
 * is gone from the trip no longer filters, and neither does anything while the filters are not shown.
 */
export function filtersInUse({ search, kinds, stay }: Filters, total: number, inList: string[], stays: string[] = []): Filters {
  if (total < FILTER_FROM) return noFilters;
  const known = stays.includes(stay) || (stay === NO_STAY && stays.length > 0);
  return { search, kinds: kinds.filter((kind) => inList.includes(kind)), stay: known ? stay : "" };
}

// Letters that Unicode does not take apart into a plain letter and an accent; and the quotes a phone types for an apostrophe.
const plain: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i", "’": "'", "‘": "'" };
const notPlain = new RegExp(`[${Object.keys(plain).join("")}]`, "g");

/** A text without capitals and accents. */
const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(notPlain, (letter) => plain[letter]!);

/** Whether an item matches all the filters: each word of the search is somewhere in its name, address or notes. */
export function matches(
  { search, kinds, stay }: Filters,
  item: { place: { name: string; address: string | null }; notes?: string | null; kind: string; stayId?: string | null },
): boolean {
  if (kinds.length > 0 && !kinds.includes(item.kind)) return false;
  if (stay !== "" && (item.stayId ?? NO_STAY) !== stay) return false;
  const text = fold([item.place.name, item.place.address ?? "", item.notes ?? ""].join("\n"));
  return fold(search).split(/\s+/).every((word) => text.includes(word));
}

/**
 * The option by which a stay matches all the filters, undefined when it does not: the chosen one when that has every word of the
 * search, else the first one added that has them all. A filter on type is about the chosen one, which gives the stay its type.
 */
export const foundOption = (filters: Filters, stay: Pick<Stay, "type" | "options">): StayOption | undefined =>
  [chosenOption(stay), ...stay.options].find(({ place, notes }) => matches(filters, { place, notes, kind: stay.type }));
