import { expect, test } from "vitest";
import en from "../../locales/en.json";
import nl from "../../locales/nl.json";

function keys(value: object, prefix = ""): string[] {
  return Object.entries(value).flatMap(([key, child]) =>
    typeof child === "object" ? keys(child, `${prefix}${key}.`) : [`${prefix}${key}`],
  );
}

test("the Dutch and English translation files have the same keys", () => {
  expect(keys(nl).sort()).toEqual(keys(en).sort());
});
