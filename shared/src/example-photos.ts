// Example photos (FR-19): a photo from Pixabay that someone who may edit chose for a place
// without a picture of its own. The browser never contacts Pixabay: thumbnails come inside the
// search answer, and the chosen photo is served by the app.

/** The credit of an example photo: the photographer as plain text and the photo's page on Pixabay (null when there is none). */
export type ExamplePhoto = { photographer: string; page: string | null };

/** What the app answers about a place's example photo: whether photos can be searched (a key is set), and the photo chosen, if any. */
export type ExamplePhotoState = { available: boolean; photo: ExamplePhoto | null };

/** One result of a search: Pixabay's id, the photographer, and the thumbnail as a `data:` URL the app fetched. */
export type PhotoChoice = { id: number; photographer: string; preview: string };

/** A search's answer: the words searched for (the default ones when none were given), and at most 9 results. */
export type PhotoSearch = { words: string; photos: PhotoChoice[] };

/** The most results a search answers. */
export const MAX_PHOTO_CHOICES = 9;

/** The most characters of search words: Pixabay's limit. */
export const MAX_PHOTO_WORDS = 100;

/** Whether `url` is a page on Pixabay over https: only such a page is an example photo's link. */
export const isPixabayPage = (url: unknown): url is string => typeof url === "string" && url.startsWith("https://pixabay.com/");
