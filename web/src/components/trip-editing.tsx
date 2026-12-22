"use client";

import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

type Editing = [boolean, Dispatch<SetStateAction<boolean>>];

const Shared = createContext<Editing | null>(null);

/** Around the parts of the trip page that show more in edit mode: its actions with the form, its header photo and its home. */
export function TripEditing({ children }: { children: ReactNode }) {
  return <Shared.Provider value={useState(false)}>{children}</Shared.Provider>;
}

/** Whether the trip page is in edit mode, and its setter: the page's (`TripEditing`), or without it one of this component's own. */
export function useTripEditing(): Editing {
  const own = useState(false);
  return useContext(Shared) ?? own;
}
