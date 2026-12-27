"use client";

import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

/** What can be shown on the trip's map: ids are per kind, so a stay and a crossing can have the same one. */
export type ShownKind = "stay" | "crossing";

/**
 * The one stay or crossing chosen to show on the trip's map, counted, so choosing it again shows it again; `open`
 * when it was chosen outside the Timeline tab (the strip, FR-83), which then opens at it.
 */
export type ShownPlace = { kind: ShownKind; id: string; count: number; open: boolean };

const Shown = createContext<[ShownPlace | null, Dispatch<SetStateAction<ShownPlace | null>>] | null>(null);

/** Around the parts of the trip page that choose a stay or crossing to show (the strip in the header) and the map that shows it (`TripLegs`). */
export function TripSelection({ children }: { children: ReactNode }) {
  return <Shown.Provider value={useState<ShownPlace | null>(null)}>{children}</Shown.Provider>;
}

/** The stay or crossing shown on the map, and `show` to choose one: the page's (`TripSelection`), or without it one of this component's own. */
export function useShownPlace() {
  const own = useState<ShownPlace | null>(null);
  const [shown, setShown] = useContext(Shown) ?? own;
  const show = (kind: ShownKind, id: string, open: boolean) => setShown((last) => ({ kind, id, open, count: (last?.count ?? 0) + 1 }));
  return { shown, show };
}
