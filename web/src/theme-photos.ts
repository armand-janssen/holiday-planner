import type { Theme } from "./chosen-theme.ts";

// The header photos of the themes (FR-82): picked once on Pixabay and kept in web/public/themes,
// so the browser loads them from the app itself. Each 1280 × 640 px, cut from Pixabay's 1280 px size.

/** The licence of every theme photo. */
export const THEME_PHOTO_LICENCE = "https://pixabay.com/service/license-summary/";

/**
 * Each theme's photo: its id on Pixabay, its photographer and its page there, and `position`: how
 * far down (0 the top, 100 the bottom) the low header strip shows it, chosen so the strip shows
 * what the theme is (the tents, the sun, the peaks for mountains and the water for river).
 * The default theme has none, and neither have the themes of #105: they show no theme image.
 */
export const THEME_PHOTOS: Partial<Record<Exclude<Theme, "default">, { pixabayId: number; photographer: string; page: string; position: number }>> = {
  beach: { pixabayId: 418742, photographer: "moorpheus", page: "https://pixabay.com/photos/beach-cliff-bay-sea-ocean-418742/", position: 62 },
  forest: { pixabayId: 1258845, photographer: "cocoparisienne", page: "https://pixabay.com/photos/forest-trees-fog-moss-forest-floor-1258845/", position: 55 },
  mountains: { pixabayId: 2297204, photographer: "jameswheeler", page: "https://pixabay.com/photos/alberta-canada-lake-mountains-2297204/", position: 8 },
  sunset: { pixabayId: 10573999, photographer: "Wolfgang_Hasselmann", page: "https://pixabay.com/photos/sunset-orange-sky-grass-silhouette-10573999/", position: 94 },
  camping: { pixabayId: 3893587, photographer: "Fabricio_Macedo_Photo", page: "https://pixabay.com/photos/camping-campsite-tents-adventure-3893587/", position: 76 },
  river: { pixabayId: 6888321, photographer: "GPoulsen", page: "https://pixabay.com/photos/bow-river-banff-nature-river-6888321/", position: 58 },
  desert: { pixabayId: 1654439, photographer: "Falkenpost", page: "https://pixabay.com/photos/desert-sand-dunes-landscape-1654439/", position: 50 },
};

/** The header image of a trip and where the strip shows it: its own photo when it has one, else the photo of the viewer's theme, else none. */
export function headerImage(tripId: string, hasOwn: boolean, theme: Theme): { src: string; position: string } | null {
  if (hasOwn) return { src: `/api/trips/${encodeURIComponent(tripId)}/header-photo/file`, position: "50% 50%" };
  const photo = theme === "default" ? undefined : THEME_PHOTOS[theme];
  return photo ? { src: `/themes/${theme}.jpg`, position: `50% ${photo.position}%` } : null;
}
