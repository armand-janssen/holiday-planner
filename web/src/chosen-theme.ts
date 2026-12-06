import { THEMES } from "@holiday-planner/shared";

// Apart from themes.ts, which only the browser's side may load: Chakra's systems do not load on the server.
export type Theme = (typeof THEMES)[number];

/** The theme the user chose; the default theme for none or a code this app does not know. */
export const chosenTheme = (stored: string | null | undefined): Theme =>
  THEMES.find((code) => code === stored) ?? "default";
