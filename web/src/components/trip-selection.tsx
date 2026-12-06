"use client";

import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

/**
 * The stay chosen to show on the trip's map, counted, so choosing it again shows it again; `open`
 * when it was chosen outside the Timeline tab (the strip, FR-83), which then opens at that stay.
 */
export type ShownStay = { id: string; count: number; open: boolean };

const Shown = createContext<[ShownStay | null, Dispatch<SetStateAction<ShownStay | null>>] | null>(null);

/** Around the parts of the trip page that choose a stay to show (the strip in the header) and the map that shows it (`TripLegs`). */
export function TripSelection({ children }: { children: ReactNode }) {
  return <Shown.Provider value={useState<ShownStay | null>(null)}>{children}</Shown.Provider>;
}

/** The stay shown on the map, and `show` to choose one: the page's (`TripSelection`), or without it one of this component's own. */
export function useShownStay() {
  const own = useState<ShownStay | null>(null);
  const [shown, setShown] = useContext(Shown) ?? own;
  const show = (id: string, open: boolean) => setShown((last) => ({ id, open, count: (last?.count ?? 0) + 1 }));
  return { shown, show };
}
