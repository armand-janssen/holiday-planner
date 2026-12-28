import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import changelog from "../../changelog.json";

const entries: { date?: string; hash?: string; nl: string; en: string }[] = changelog;

test("every entry of the changelog has a text in both languages, and a date with a hash or neither", () => {
  for (const { nl, en, date, hash, ...rest } of entries) {
    expect(nl.trim(), en).not.toBe("");
    expect(en.trim(), nl).not.toBe("");
    expect(rest, en).toEqual({});
    if (date === undefined && hash === undefined) continue;
    expect(date, en).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(hash, en).toMatch(/^[0-9a-f]{7}$/);
  }
});

test("the entries are newest first, those without a date on top", () => {
  const dates = entries.map(({ date }) => date ?? "without a date");
  expect(dates).toEqual(dates.toSorted().reverse());
});

test("no text is in the list twice", () => {
  for (const locale of ["nl", "en"] as const) expect(new Set(entries.map((entry) => entry[locale])).size).toBe(entries.length);
});

test("no text refers to a ticket, a pull request or a requirement", () => {
  const reference = /#\s*\d|\b(tickets?|issues?|pull requests?|PR|N?FR-\d+)\b|github|https?:/i;
  expect(entries.flatMap(({ nl, en }) => [nl, en]).filter((text) => reference.test(text))).toEqual([]);
});

// scripts/fill-changelog.sh asks git which commit added the line.
test("every entry is on a line of its own", () => {
  const lines = readFileSync(join(import.meta.dirname, "../../changelog.json"), "utf8").trimEnd().split("\n");
  expect(lines.slice(1, -1).map((line) => JSON.parse(line.replace(/,$/, "")))).toEqual(entries);
});
