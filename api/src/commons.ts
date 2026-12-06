import { isCommonsPage, isWebUrl, MAX_URL_LENGTH, type PlacePicture } from "@holiday-planner/shared";
import { fetchHeld, under, Unusable } from "./held-download.ts";
import { pictureType, type PictureType } from "./pictures.ts";

// The calls to Wikimedia Commons: the credit of a file from its API and the picture's bytes from
// its media hosts. Only to the hosts in the settings, by hand from one redirect to the next.

/** A picture from Commons: its bytes, the type judged from them, and its credit. */
export type CommonsPicture = { bytes: Buffer; type: PictureType; credit: PlacePicture };

/**
 * The settings. COMMONS_URL is the Commons API's address; COMMONS_MEDIA_URLS the addresses
 * (comma-separated) the picture's bytes may come from, also after a redirect: an address counts
 * when it is under one of them (same scheme, host and port, and within its path). The public ones
 * when not set: the API answers scaled thumbnails on thumb.wikimedia.org, and files too small to
 * be scaled on upload.wikimedia.org.
 */
export function commonsSettings(env: Record<string, string | undefined> = process.env) {
  return {
    commonsUrl: env.COMMONS_URL || "https://commons.wikimedia.org",
    mediaUrls: (env.COMMONS_MEDIA_URLS || "https://upload.wikimedia.org,https://thumb.wikimedia.org").split(",").map((url) => url.trim()),
  };
}

// A standard thumbnail width of Wikimedia's: other widths are rounded up to one or refused.
export const PICTURE_WIDTH = 960;
// The most bytes of a picture: a 960 pixel wide thumbnail is some hundreds of kilobytes.
export const PICTURE_MAX_BYTES = 4_000_000;
const ANSWER_MAX_BYTES = 1_000_000;
const MAX_AUTHOR_LENGTH = 200;
const MAX_LICENCE_LENGTH = 100;
// Where a licence's text may be linked to: the licences Commons uses are on these.
const LICENCE_HOSTS = ["creativecommons.org", "www.creativecommons.org", "gnu.org", "www.gnu.org", "commons.wikimedia.org"];

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (_match: string, entity: string) => {
  const lower = entity.toLowerCase();
  if (!lower.startsWith("#")) return ENTITIES[lower] ?? "";
  const code = lower.startsWith("#x") ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
};

/**
 * A text from Commons as plain text: Commons writes an author as HTML (a link to their user
 * page). Tags dropped, entities decoded, control characters and runs of space made one space,
 * cut to `max`. Null when nothing is left.
 */
export function plainText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>?/g, " ")
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, decode)
    .replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ")
    .trim();
  const cut = [...text].slice(0, max).join("").trim();
  return cut === "" ? null : cut;
}

const webUrl = (value: unknown) =>
  typeof value === "string" && value.length <= MAX_URL_LENGTH && !/[\u0000-\u001f\u007f\s]/.test(value) && isWebUrl(value) ? value : null;

/**
 * The licence's address as a link: whoever edits the file's page chooses it, so only on a known
 * licence host at its default port, without a user name or password, and over https (Commons
 * often writes http:). Else null.
 */
const licenceLink = (value: unknown) => {
  const url = webUrl(value);
  if (!url) return null;
  const parsed = new URL(url);
  if (!LICENCE_HOSTS.includes(parsed.host) || parsed.username || parsed.password) return null;
  parsed.protocol = "https:";
  return parsed.href;
};


/**
 * The picture of the Commons file `file` (a name as Wikidata gives it, without "File:"), with its
 * credit: null when Commons has no picture of it to use (no such file, no author or licence to
 * read, not a JPEG, PNG or WebP, too large, or from another host). Throws when Commons fails or
 * `signal` ends it. `userAgent` names the app, as Wikimedia asks.
 */
export async function fetchCommonsPicture(
  file: string,
  { commonsUrl, mediaUrls, userAgent }: ReturnType<typeof commonsSettings> & { userAgent: string },
  signal: AbortSignal,
): Promise<CommonsPicture | null> {
  const headers = { "user-agent": userAgent };
  try {
    const api = new URL(commonsUrl);
    api.pathname = `${api.pathname.replace(/\/$/, "")}/w/api.php`;
    api.search = new URLSearchParams({
      action: "query",
      prop: "imageinfo",
      iiprop: "url|extmetadata",
      iiurlwidth: String(PICTURE_WIDTH),
      iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl",
      titles: `File:${file}`,
      format: "json",
      formatversion: "2",
    }).toString();
    const body = await fetchHeld(api, [`${api.origin}/`], { ...headers, accept: "application/json" }, signal, ANSWER_MAX_BYTES);
    type Info = { url?: unknown; thumburl?: unknown; descriptionurl?: unknown; extmetadata?: Record<string, { value?: unknown } | undefined> };
    const answer = JSON.parse(body.toString()) as { query?: { pages?: { missing?: unknown; invalid?: unknown; imageinfo?: Info[] }[] } } | null;
    const page = answer?.query?.pages?.[0];
    if (!page) throw new Error("a Commons answer without the file");
    const info = page.imageinfo?.[0];
    if (page.missing !== undefined || page.invalid !== undefined || !info) throw new Unusable("no such file");
    const author = plainText(info.extmetadata?.Artist?.value, MAX_AUTHOR_LENGTH);
    const licence = plainText(info.extmetadata?.LicenseShortName?.value, MAX_LICENCE_LENGTH);
    // Without them the picture may not be shown: it is not stored.
    if (!author || !licence) throw new Unusable("a file without an author or licence to read");
    const description = webUrl(info.descriptionurl);
    const credit: PlacePicture = { author, licence, licenceUrl: licenceLink(info.extmetadata?.LicenseUrl?.value), page: isCommonsPage(description) ? description : null };
    const source = webUrl(info.thumburl) ?? webUrl(info.url);
    if (!source) throw new Unusable("a file without an address");
    const allowed = mediaUrls.map(under).filter((url) => url !== null);
    const bytes = await fetchHeld(new URL(source), allowed, { ...headers, accept: "image/jpeg, image/png, image/webp" }, signal, PICTURE_MAX_BYTES);
    const type = pictureType(bytes);
    if (!type) throw new Unusable("a file that is no JPEG, PNG or WebP");
    return { bytes, type, credit };
  } catch (error) {
    if (!(error instanceof Unusable)) throw error;
    console.error(`place picture: none from Commons for ${JSON.stringify(file)}: ${error.message}`);
    return null;
  }
}
