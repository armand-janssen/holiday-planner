import { expect, test } from "vitest";
import { pickLocale } from "./locale.ts";

test("picks Dutch for a Dutch browser", () => {
  expect(pickLocale("nl-NL,nl;q=0.9,en;q=0.8")).toBe("nl");
});

test("picks English for an English browser", () => {
  expect(pickLocale("en-GB,en;q=0.9,nl;q=0.8")).toBe("en");
});

test("falls back to English for any other language", () => {
  expect(pickLocale("fr-FR,fr;q=0.9")).toBe("en");
});

test("falls back to English when the browser sends no language", () => {
  expect(pickLocale(null)).toBe("en");
  expect(pickLocale("")).toBe("en");
});

test("picks the supported language the browser prefers most, whatever the order", () => {
  expect(pickLocale("en;q=0.5, de, NL;q=0.8")).toBe("nl");
});

test("does not pick a language the browser refuses", () => {
  expect(pickLocale("nl;q=0, de")).toBe("en");
});

test("a language the user chose wins from the browser's language", () => {
  expect(pickLocale("nl-NL,nl;q=0.9", "en")).toBe("en");
  expect(pickLocale("fr-FR", "nl")).toBe("nl");
});

test("without a choice, or with one that is not a language of the UI, the browser's language counts", () => {
  expect(pickLocale("nl-NL", null)).toBe("nl");
  expect(pickLocale("nl-NL", "fr")).toBe("nl");
});
