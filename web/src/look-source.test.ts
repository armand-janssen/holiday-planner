import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "vitest";

// A theme decides the corners and shadows (themes.ts, FR-74). Only the theme and the shared
// components set them; a screen that sets its own does not change with the theme.
const shared = [
  "themes.ts",
  "components/layout.tsx",
  "components/button.tsx",
  "components/tabs.tsx",
  "components/place-map.tsx",
  "components/leaflet-map.tsx",
];

// The files that set their own today: none, since #103 rebuilt the last of them from the shared blocks.
const allowed: string[] = [];

// As a prop or an object key (rounded, roundedTop, shadow, boxShadow, borderRadius, borderTopLeftRadius ...).
const own = /\brounded\w*\s*[=:]|\b(box)?[sS]hadow\s*[=:]|border\w*Radius/;
const root = import.meta.dirname;
const files = (readdirSync(root, { recursive: true }) as string[])
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
  .map((file) => relative(root, join(root, file)));

test("only the theme and the shared components set corners and shadows; a screen takes them from those", () => {
  const setting = files.filter((file) => own.test(readFileSync(join(root, file), "utf8")));
  expect(setting.filter((file) => !shared.includes(file) && !allowed.includes(file))).toEqual([]);
  // A file that no longer sets its own leaves the list, so it cannot start again unnoticed.
  expect(allowed.filter((file) => !setting.includes(file))).toEqual([]);
});
