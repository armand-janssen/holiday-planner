import { LANGUAGES } from "@holiday-planner/shared";
import type { Locale } from "./messages.ts";

/**
 * The UI language: the one the user chose, and without a choice the one for the browser's
 * Accept-Language header: of Dutch and English the one the browser prefers most, and English
 * when it asks for neither.
 */
export function pickLocale(acceptLanguage: string | null, chosen?: string | null): Locale {
  const stored = LANGUAGES.find((code) => code === chosen);
  if (stored) return stored;
  const preferred = (acceptLanguage ?? "")
    .split(",")
    .map((part) => {
      const [tag, ...params] = part.trim().toLowerCase().split(/\s*;\s*/);
      const q = params.find((param) => param.startsWith("q="));
      return { language: tag.split("-")[0], q: q ? Number(q.slice(2)) : 1 };
    })
    .filter(({ q }) => q > 0)
    // The sort is stable: equally preferred languages keep the browser's order.
    .sort((a, b) => b.q - a.q);
  for (const { language } of preferred) {
    if (language === "nl" || language === "en") return language;
  }
  return "en";
}
