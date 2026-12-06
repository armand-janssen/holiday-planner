import { readFileSync } from "node:fs";
import { join } from "node:path";
import { THEMES } from "@holiday-planner/shared";
import { expect, test } from "vitest";
import { headerImage, THEME_PHOTO_LICENCE, THEME_PHOTOS } from "./theme-photos.ts";

// The seven holiday themes of #99 have a photo; the default theme and the themes of #105 have none.
const withPhoto = ["beach", "forest", "mountains", "sunset", "camping", "river", "desert"] as const;

test.each(THEMES)("a trip's own photo comes first, centred, else the %s theme's photo at its own height, and a theme without a photo shows none", (theme) => {
  expect(headerImage("7", true, theme)).toEqual({ src: "/api/trips/7/header-photo/file", position: "50% 50%" });
  const photo = (withPhoto as readonly string[]).includes(theme) ? THEME_PHOTOS[theme as (typeof withPhoto)[number]] : undefined;
  expect(headerImage("7", false, theme)).toEqual(photo ? { src: `/themes/${theme}.jpg`, position: `50% ${photo.position}%` } : null);
});

test("the seven holiday themes of #99 each have one photo with its photographer, its page on Pixabay and the licence; no other theme has one", () => {
  expect(Object.keys(THEME_PHOTOS).sort()).toEqual([...withPhoto].sort());
  for (const { pixabayId, photographer, page, position } of Object.values(THEME_PHOTOS)) {
    // Where the strip shows the photo: from its top (0) to its bottom (100).
    expect(Number.isInteger(position) && position >= 0 && position <= 100).toBe(true);
    expect(Number.isSafeInteger(pixabayId) && pixabayId > 0).toBe(true);
    expect(photographer.trim()).not.toBe("");
    expect(page).toMatch(new RegExp(`^https://pixabay\\.com/photos/[a-z0-9-]+-${pixabayId}/$`));
  }
  expect(THEME_PHOTO_LICENCE).toBe("https://pixabay.com/service/license-summary/");
});

/** The width and height in a JPEG's frame header (SOF0 to SOF15, not DHT, JPG or DAC). */
function jpegSize(bytes: Buffer) {
  for (let at = 2; at + 9 < bytes.length; at += 2 + bytes.readUInt16BE(at + 2)) {
    const marker = bytes[at + 1]!;
    if (bytes[at] !== 0xff) break;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
  }
  return null;
}

test.each(withPhoto)("the %s photo is a JPEG of 1280 × 640 in the app's own files, under 250 kB", (theme) => {
  const bytes = readFileSync(join(import.meta.dirname, `../public/themes/${theme}.jpg`));
  expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  expect(jpegSize(bytes)).toEqual([1280, 640]);
  expect(bytes.length).toBeLessThan(250_000);
});
