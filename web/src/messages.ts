import en from "../../locales/en.json";
import nl from "../../locales/nl.json";

const all = { en, nl };

/** The languages of the UI. */
export type Locale = keyof typeof all;

/** All UI text in one language. */
export type Messages = typeof en;

export function messagesFor(locale: Locale): Messages {
  return all[locale];
}
