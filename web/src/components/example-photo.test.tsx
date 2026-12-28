import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ExamplePhotoState, PhotoSearch, PlaceDetails } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { ExamplePhoto } from "./example-photo.tsx";
import { PlaceDetailsCard } from "./place-details-card.tsx";
import { Provider } from "./provider.tsx";

const refresh = vi.fn();
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const path = "/api/trips/7/pois/9/example-photo";
const anna = { photographer: "Anna de Vries", page: "https://pixabay.com/photos/example-1001/" };
const found: PhotoSearch = {
  words: "museum Amsterdam",
  photos: [
    { id: 1001, photographer: "Anna de Vries", preview: "data:image/jpeg;base64,AA==" },
    { id: 1002, photographer: "<b>Bram</b>", preview: "data:image/jpeg;base64,AA==" },
  ],
};

type Answers = { state?: ExamplePhotoState; search?: () => Response; choose?: () => Response; remove?: () => Response };

/** The API as the test tells it to answer: the state, a search, a choice and a removal. */
function api({
  state: given = { available: true, photo: null },
  search = () => Response.json(found),
  choose = () => Response.json(anna),
  remove = () => new Response(null, { status: 204 }),
}: Answers = {}) {
  state = given;
  const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
    const method = init?.method ?? "GET";
    if (url === `${path}/search` && method === "POST") return search();
    if (url === path && method === "PUT") return choose();
    if (url === path && method === "DELETE") return remove();
    return Response.json({ code: "not_found" }, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
let state: ExamplePhotoState = { available: true, photo: null };
const show = ({ canEdit = true, messages = en, locale = "en" as "en" | "nl" } = {}) =>
  render(
    <Provider>
      <ExamplePhoto path={path} state={state} name="Rijksmuseum" locale={locale} canEdit={canEdit} messages={messages} />
    </Provider>,
  );
const bodies = (fetchMock: ReturnType<typeof api>, method: string) =>
  fetchMock.mock.calls.filter(([, init]) => (init?.method ?? "GET") === method).map(([url, init]) => [url, init?.body]);

/** Opens the chooser, and waits for the default words' results. */
async function openChooser(label = en.examplePhoto.find) {
  fireEvent.click(await screen.findByRole("button", { name: label }));
  return screen.findByRole("dialog", { name: en.examplePhoto.chooserTitle });
}

test("a reader sees the photo, labelled as an example with its photographer and a link to its page on Pixabay, and no buttons", async () => {
  api({ state: { available: true, photo: anna } });
  show({ canEdit: false });
  const section = await screen.findByRole("region", { name: "Example photo" });
  expect(within(section).getByRole("img", { name: "Example photo for Rijksmuseum" }).getAttribute("src")).toBe(`${path}/file`);
  expect(section.textContent).toContain("Example photo: Anna de Vries / Pixabay");
  const link = within(section).getByRole("link", { name: "Pixabay" });
  expect(link.getAttribute("href")).toBe(anna.page);
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  expect(within(section).queryByRole("button")).toBeNull();
});

test("a page that is not on Pixabay is no link; the photographer is text", async () => {
  api({ state: { available: true, photo: { photographer: "<b>Bram</b>", page: "javascript:alert(1)" } } });
  show({ canEdit: false });
  const section = await screen.findByRole("region", { name: "Example photo" });
  expect(section.textContent).toContain("Example photo: <b>Bram</b> / Pixabay");
  expect(within(section).queryByRole("link")).toBeNull();
});

test("without a photo a reader sees nothing, and so does an editor when photos cannot be searched; nothing is asked", async () => {
  const fetchMock = api();
  show({ canEdit: false });
  await act(async () => {});
  expect(screen.queryByRole("region")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  cleanup();
  api({ state: { available: false, photo: null } });
  show();
  await act(async () => {});
  expect(screen.queryByRole("region")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

test("opening the chooser shows the results for the default words, each a button named after its photographer, and says where they are from", async () => {
  const fetchMock = api();
  show();
  const dialog = await openChooser();
  expect(await within(dialog).findByRole("button", { name: "Photo by Anna de Vries" })).toBeTruthy();
  expect(within(dialog).getByRole("button", { name: "Photo by <b>Bram</b>" })).toBeTruthy();
  expect(within(dialog).getByRole("status").textContent).toBe("2 photos found. Choose one.");
  expect((within(dialog).getByLabelText("Search words") as HTMLInputElement).value).toBe("museum Amsterdam");
  expect(within(dialog).getByRole("link", { name: "Photos from Pixabay" }).getAttribute("href")).toBe("https://pixabay.com/");
  expect(bodies(fetchMock, "POST")).toEqual([[`${path}/search`, "{}"]]);
});

test("other words are searched for in the UI's language", async () => {
  const fetchMock = api();
  show({ messages: nl, locale: "nl" });
  fireEvent.click(await screen.findByRole("button", { name: nl.examplePhoto.find }));
  const dialog = await screen.findByRole("dialog", { name: nl.examplePhoto.chooserTitle });
  await within(dialog).findByRole("button", { name: "Foto van Anna de Vries" });
  fireEvent.change(within(dialog).getByLabelText("Zoekwoorden"), { target: { value: "  molen " } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Zoeken" }));
  await waitFor(() => expect(bodies(fetchMock, "POST")).toHaveLength(2));
  expect(JSON.parse(bodies(fetchMock, "POST")[1]![1] as string)).toEqual({ words: "molen", language: "nl" });
});

test.each([
  ["no result", () => Response.json({ words: "museum Amsterdam", photos: [] }), "No photos found. Try other words."],
  ["a time-out", () => Response.json({ code: "example_photos_timeout" }, { status: 504 }), en.errors.example_photos_timeout],
  ["too many requests", () => Response.json({ code: "example_photos_busy" }, { status: 429 }), en.errors.example_photos_busy],
  ["switched off", () => Response.json({ code: "example_photos_off" }, { status: 503 }), en.errors.example_photos_off],
  ["a failing Pixabay", () => Response.json({ code: "example_photos_failed" }, { status: 502 }), en.errors.example_photos_failed],
  [
    "no answer",
    () => {
      throw new TypeError("network");
    },
    en.errors.unknown,
  ],
])("%s is one line in the chooser", async (_what, search, line) => {
  api({ search });
  show();
  const dialog = await openChooser();
  await waitFor(() => expect(within(dialog).getByText(line)).toBeTruthy());
  expect(within(dialog).queryByRole("button", { name: /^Photo by/ })).toBeNull();
});

test("choosing a photo sends only its id, closes the chooser, shows the photo with its label, and gives focus back", async () => {
  const fetchMock = api();
  show();
  const dialog = await openChooser();
  fireEvent.click(await within(dialog).findByRole("button", { name: "Photo by Anna de Vries" }));
  // Closed: jsdom runs no closing animation, so it may still be in the page, closed.
  await waitFor(() => expect(screen.queryByRole("dialog")?.getAttribute("data-state") ?? "closed").toBe("closed"));
  expect(bodies(fetchMock, "PUT")).toEqual([[path, JSON.stringify({ id: 1001 })]]);
  const section = screen.getByRole("region", { name: "Example photo" });
  expect(section.textContent).toContain("Example photo: Anna de Vries / Pixabay");
  // A new photo under a new address, so the browser does not show the old one.
  expect(within(section).getByRole("img").getAttribute("src")).toBe(`${path}/file?v=1`);
  const another = within(section).getByRole("button", { name: "Choose another example photo" });
  await waitFor(() => expect(document.activeElement).toBe(another));
});

test("a choice that fails says so in the chooser, which stays open; an answered refusal reads nothing", async () => {
  const fetchMock = api({ choose: () => Response.json({ code: "example_photo_unknown" }, { status: 409 }) });
  show();
  const dialog = await openChooser();
  fireEvent.click(await within(dialog).findByRole("button", { name: "Photo by Anna de Vries" }));
  expect((await within(dialog).findByRole("alert")).textContent).toBe(`The photo was not chosen. ${en.errors.example_photo_unknown}`);
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(reads(fetchMock)).toBe(0);
});

test("an example photo can be replaced by another and removed", async () => {
  const fetchMock = api({ state: { available: true, photo: anna }, choose: () => Response.json({ photographer: "Bram", page: null }) });
  show();
  const dialog = await openChooser("Choose another example photo");
  fireEvent.click(await within(dialog).findByRole("button", { name: "Photo by <b>Bram</b>" }));
  await waitFor(() => expect(screen.getByRole("region", { name: "Example photo" }).textContent).toContain("Example photo: Bram / Pixabay"));
  fireEvent.click(screen.getByRole("button", { name: "Remove example photo" }));
  await waitFor(() => expect(screen.queryByRole("img")).toBeNull());
  expect(bodies(fetchMock, "DELETE")).toEqual([[path, "{}"]]);
  expect(screen.getByRole("button", { name: "Find an example photo" })).toBeTruthy();
});

test("a removal that fails says so and keeps the photo", async () => {
  api({ state: { available: true, photo: anna }, remove: () => Response.json({ code: "forbidden" }, { status: 403 }) });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Remove example photo" }));
  expect((await screen.findByRole("alert")).textContent).toBe(`The example photo was not removed. ${en.errors.forbidden}`);
  expect(screen.getByRole("img")).toBeTruthy();
});

test("with the feature switched off an existing photo is still shown and can be removed, but not replaced", async () => {
  api({ state: { available: false, photo: anna } });
  show();
  expect(await screen.findByRole("button", { name: "Remove example photo" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Choose another example photo" })).toBeNull();
});

// On the place card: a real picture comes first.
const rijksmuseum = { name: "Rijksmuseum", lat: 52.36, lon: 4.8852, osm: { type: "W" as const, id: 29989787 }, address: null, mapsQuery: null };
function card(details: PlaceDetails, place = rijksmuseum as typeof rijksmuseum | (Omit<typeof rijksmuseum, "osm"> & { osm: null })) {
  const fetchMock = api({ state: { available: true, photo: anna } });
  const examples = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url, init) => (String(url).includes("/details") ? Response.json(details) : examples(url, init)));
  render(
    <Provider>
      <PlaceDetailsCard tripId="7" of={{ pois: "9" }} place={place} canEdit locale="en" examplePhoto={state} messages={en} />
    </Provider>,
  );
  return fetchMock;
}
const none: PlaceDetails = { description: null, website: null, openingHours: null, picture: null };

test("on the place card a real picture comes first: no example photo is shown or offered next to it", async () => {
  const fetchMock = card({ ...none, picture: { author: "Jan", licence: "CC BY-SA 4.0", licenceUrl: null, page: null } });
  await screen.findByRole("region", { name: "About this place" });
  await act(async () => {});
  expect(screen.queryByRole("region", { name: "Example photo" })).toBeNull();
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/trips/7/pois/9/details?lang=en"]);
});

test("on the place card a place without a picture shows its example photo under its details, or on its own", async () => {
  card({ ...none, description: "national museum" });
  expect(await screen.findByRole("region", { name: "Example photo" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "About this place" })).toBeTruthy();
  cleanup();
  card(none);
  expect(await screen.findByRole("region", { name: "Example photo" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "About this place" })).toBeNull();
  cleanup();
  // A place made by a click has no details, but can have an example photo: shown at once, nothing asked.
  const fetchMock = card(none, { ...rijksmuseum, osm: null });
  expect(screen.getByRole("region", { name: "Example photo" })).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("on the place card, without the example photo's state there is none", async () => {
  const fetchMock = api();
  render(
    <Provider>
      <PlaceDetailsCard tripId="7" of={{ pois: "9" }} place={{ ...rijksmuseum, osm: null }} canEdit locale="en" messages={en} />
    </Provider>,
  );
  await act(async () => {});
  expect(screen.queryByRole("region")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("one result is told in the singular, and the status line is there before any result", async () => {
  api({ search: () => Response.json({ words: "museum Amsterdam", photos: [found.photos[0]] }) });
  show();
  fireEvent.click(await screen.findByRole("button", { name: en.examplePhoto.find }));
  const dialog = await screen.findByRole("dialog", { name: en.examplePhoto.chooserTitle });
  const status = within(dialog).getByRole("status");
  await waitFor(() => expect(status.textContent).toBe("1 photo found. Choose it."));
  // The same element: only its text changed.
  expect(within(dialog).getByRole("status")).toBe(status);
});

test("an older search that answers late does not replace the answer to a newer one", async () => {
  let answerFirst: (response: Response) => void = () => {};
  const first = new Promise<Response>((resolve) => (answerFirst = resolve));
  let count = 0;
  api({ search: () => (++count === 1 ? (first as unknown as Response) : Response.json({ words: "molen", photos: [found.photos[1]] })) });
  show();
  const dialog = await openChooser();
  fireEvent.change(within(dialog).getByLabelText("Search words"), { target: { value: "molen" } });
  fireEvent.submit(within(dialog).getByLabelText("Search words").closest("form")!);
  expect(await within(dialog).findByRole("button", { name: "Photo by <b>Bram</b>" })).toBeTruthy();
  await act(async () => answerFirst(Response.json(found)));
  expect(within(dialog).queryByRole("button", { name: "Photo by Anna de Vries" })).toBeNull();
  expect((within(dialog).getByLabelText("Search words") as HTMLInputElement).value).toBe("molen");
});

test("while a chosen photo is stored nothing else can be chosen and the chooser cannot be closed", async () => {
  let store: (response: Response) => void = () => {};
  const stored = new Promise<Response>((resolve) => (store = resolve));
  const fetchMock = api({ choose: () => stored as unknown as Response });
  show();
  const dialog = await openChooser();
  fireEvent.click(await within(dialog).findByRole("button", { name: "Photo by Anna de Vries" }));
  const bram = within(dialog).getByRole("button", { name: "Photo by <b>Bram</b>" });
  await waitFor(() => expect(bram.getAttribute("aria-disabled")).toBe("true"));
  fireEvent.click(bram);
  expect((within(dialog).getByRole("button", { name: en.examplePhoto.close }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(screen.getByRole("dialog").getAttribute("data-state")).toBe("open");
  expect(bodies(fetchMock, "PUT")).toHaveLength(1);
  await act(async () => store(Response.json(anna)));
  await waitFor(() => expect(screen.queryByRole("dialog")?.getAttribute("data-state") ?? "closed").toBe("closed"));
  expect(screen.getByRole("region", { name: "Example photo" }).textContent).toContain("Example photo: Anna de Vries / Pixabay");
});

test("a photo that cannot be loaded is left out: a reader sees nothing, an editor is told so and still has the buttons, until another is chosen", async () => {
  api({ state: { available: true, photo: anna } });
  show({ canEdit: false });
  fireEvent.error(await screen.findByRole("img"));
  await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
  cleanup();
  api({ state: { available: true, photo: anna } });
  show();
  fireEvent.error(await screen.findByRole("img"));
  await waitFor(() => expect(screen.queryByRole("img")).toBeNull());
  expect(screen.getByRole("status").textContent).toBe(en.examplePhoto.broken);
  expect(screen.getByRole("button", { name: "Remove example photo" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Choose another example photo" }));
  fireEvent.click(await screen.findByRole("button", { name: "Photo by Anna de Vries" }));
  expect(await screen.findByRole("img", { name: "Example photo for Rijksmuseum" })).toBeTruthy();
  expect(screen.queryByText(en.examplePhoto.broken)).toBeNull();
});

test("a photo that already failed before the page was ready is left out as well", async () => {
  // jsdom gives every picture a naturalWidth of 0: complete then means it failed.
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
  api({ state: { available: true, photo: anna } });
  show({ canEdit: false });
  await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
});

test("on the place card a photo just chosen stays when a refresh leaves the card without details", async () => {
  const fetchMock = card({ ...none, description: "national museum" });
  fetchMock.mockImplementation(async (url, init) => {
    const method = init?.method ?? "GET";
    if (String(url).includes("/details/refresh")) return Response.json(none);
    if (String(url).includes("/details")) return Response.json({ ...none, description: "national museum" });
    if (url === `${path}/search`) return Response.json(found);
    if (url === path && method === "PUT") return Response.json({ photographer: "Bram", page: null });
    return Response.json({ code: "not_found" }, { status: 404 });
  });
  const dialog = await openChooser("Choose another example photo");
  fireEvent.click(await within(dialog).findByRole("button", { name: "Photo by <b>Bram</b>" }));
  await waitFor(() => expect(screen.getByRole("region", { name: "Example photo" }).textContent).toContain("Example photo: Bram / Pixabay"));
  fireEvent.click(screen.getByRole("button", { name: en.placeDetails.refresh }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "About this place" })).toBeNull());
  expect(screen.getByRole("region", { name: "Example photo" }).textContent).toContain("Example photo: Bram / Pixabay");
});

test("the pressed thumbnail keeps the focus while its photo is stored", async () => {
  let store: (response: Response) => void = () => {};
  api({ choose: () => new Promise<Response>((resolve) => (store = resolve)) as unknown as Response });
  show();
  const dialog = await openChooser();
  const anna = await within(dialog).findByRole("button", { name: "Photo by Anna de Vries" });
  anna.focus();
  fireEvent.click(anna);
  await waitFor(() => expect(anna.getAttribute("aria-disabled")).toBe("true"));
  expect((anna as HTMLButtonElement).disabled).toBe(false);
  expect(document.activeElement).toBe(anna);
  await act(async () => store(Response.json({ photographer: "Anna de Vries", page: null })));
});

test("storing a choice that stalls is given up after 20 seconds: the chooser says so and can be closed, and the card shows the photo the app has", async () => {
  const limit = new AbortController();
  // Only the store's time limit is the test's; the read's is a real one.
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(limit.signal);
  const fetchMock = api();
  const answers = fetchMock.getMockImplementation()!;
  // The store never answers: only the time limit ends it. The app stored the photo all the same.
  fetchMock.mockImplementation(async (url, init) => {
    if (init?.method === "PUT")
      return new Promise<Response>((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("timeout", "TimeoutError"))));
    if (url === path && !init?.method) return Response.json({ available: true, photo: anna });
    return answers(url, init);
  });
  show();
  const dialog = await openChooser();
  fireEvent.click(await within(dialog).findByRole("button", { name: "Photo by Anna de Vries" }));
  expect(timeout).toHaveBeenCalledWith(20_000);
  const close = within(dialog).getByRole("button", { name: en.examplePhoto.close }) as HTMLButtonElement;
  await waitFor(() => expect(close.disabled).toBe(true));
  await act(async () => limit.abort());
  expect((await within(dialog).findByRole("alert")).textContent).toBe(`The photo was not chosen. ${en.errors.unknown}`);
  await waitFor(() => expect(close.disabled).toBe(false));
  expect(timeout).toHaveBeenCalledWith(5_000);
  await closeChooser(dialog);
  expect(screen.getByRole("region", { name: "Example photo" }).textContent).toContain("Example photo: Anna de Vries / Pixabay");
});

/** The reads of the photo the app has: GETs of the path itself. */
const reads = (fetchMock: ReturnType<typeof api>) => fetchMock.mock.calls.filter(([url, init]) => url === path && !init?.method).length;

/** Closes the chooser once it can be closed. */
async function closeChooser(dialog: HTMLElement) {
  const close = within(dialog).getByRole("button", { name: en.examplePhoto.close }) as HTMLButtonElement;
  await waitFor(() => expect(close.disabled).toBe(false));
  fireEvent.click(close);
  await waitFor(() => expect(screen.queryByRole("dialog")?.getAttribute("data-state") ?? "closed").toBe("closed"));
}

test("a store whose answer got lost reads the photo once: when the app has one, the card shows it", async () => {
  const fetchMock = api();
  const answers = fetchMock.getMockImplementation()!;
  // The photo is stored, but its answer never arrives.
  fetchMock.mockImplementation(async (url, init) => {
    if (init?.method === "PUT") throw new TypeError("network error");
    if (url === path && !init?.method) return Response.json({ available: true, photo: anna });
    return answers(url, init);
  });
  show();
  const dialog = await openChooser();
  fireEvent.click(await within(dialog).findByRole("button", { name: "Photo by Anna de Vries" }));
  expect((await within(dialog).findByRole("alert")).textContent).toBe(`The photo was not chosen. ${en.errors.unknown}`);
  await closeChooser(dialog);
  const section = screen.getByRole("region", { name: "Example photo" });
  await waitFor(() => expect(section.textContent).toContain("Example photo: Anna de Vries / Pixabay"));
  expect(within(section).getByRole("img").getAttribute("src")).toBe(`${path}/file?v=1`);
  expect(reads(fetchMock)).toBe(1);
});

test("a store whose answer got lost, with no photo stored, leaves the card as it was", async () => {
  const fetchMock = api();
  const answers = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url, init) => {
    if (init?.method === "PUT") throw new TypeError("network error");
    if (url === path && !init?.method) return Response.json({ available: true, photo: null });
    return answers(url, init);
  });
  show();
  const dialog = await openChooser();
  fireEvent.click(await within(dialog).findByRole("button", { name: "Photo by Anna de Vries" }));
  await within(dialog).findByRole("alert");
  await waitFor(() => expect(reads(fetchMock)).toBe(1));
  await closeChooser(dialog);
  const section = screen.getByRole("region", { name: "Example photo" });
  expect(within(section).queryByRole("img")).toBeNull();
  expect(within(section).getByRole("button", { name: en.examplePhoto.find })).toBeTruthy();
});

test("while the photo the app has is read after a lost answer, the chooser is still busy: nothing can be chosen or closed, and the card changes only with the read's answer", async () => {
  let answer: (response: Response) => void = () => {};
  const fetchMock = api();
  const answers = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url, init) => {
    if (init?.method === "PUT") throw new TypeError("network error");
    if (url === path && !init?.method) return new Promise<Response>((resolve) => (answer = resolve));
    return answers(url, init);
  });
  show();
  const dialog = await openChooser();
  fireEvent.click(await within(dialog).findByRole("button", { name: "Photo by Anna de Vries" }));
  await waitFor(() => expect(reads(fetchMock)).toBe(1));
  const close = within(dialog).getByRole("button", { name: en.examplePhoto.close }) as HTMLButtonElement;
  expect(close.disabled).toBe(true);
  const other = within(dialog).getByRole("button", { name: "Photo by <b>Bram</b>" });
  expect(other.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(other);
  expect(bodies(fetchMock, "PUT")).toHaveLength(1);
  // The card behind the open dialog is hidden from the accessibility tree.
  expect(screen.getByRole("region", { name: "Example photo", hidden: true }).textContent).not.toContain("Anna de Vries");
  await act(async () => answer(Response.json({ available: true, photo: anna })));
  await closeChooser(dialog);
  expect(screen.getByRole("region", { name: "Example photo" }).textContent).toContain("Example photo: Anna de Vries / Pixabay");
});

test.each(["fails", "takes too long"])("a read after a lost answer that %s leaves the card as it was, and frees the chooser", async (ending) => {
  const limit = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => (ms === 5_000 ? limit.signal : new AbortController().signal));
  const fetchMock = api();
  const answers = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url, init) => {
    if (init?.method === "PUT") throw new TypeError("network error");
    if (url === path && !init?.method) {
      if (ending === "fails") throw new TypeError("network error");
      return new Promise<Response>((_resolve, reject) => init!.signal?.addEventListener("abort", () => reject(new DOMException("timeout", "TimeoutError"))));
    }
    return answers(url, init);
  });
  show();
  const dialog = await openChooser();
  fireEvent.click(await within(dialog).findByRole("button", { name: "Photo by Anna de Vries" }));
  await waitFor(() => expect(reads(fetchMock)).toBe(1));
  if (ending === "takes too long") {
    // Still busy: the read waits on its own time limit.
    expect((within(dialog).getByRole("button", { name: en.examplePhoto.close }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => limit.abort());
  }
  await within(dialog).findByRole("alert");
  await closeChooser(dialog);
  const section = screen.getByRole("region", { name: "Example photo" });
  expect(within(section).queryByRole("img")).toBeNull();
  expect(within(section).getByRole("button", { name: en.examplePhoto.find })).toBeTruthy();
});

test("the example photo is a section card", async () => {
  api({ state: { available: true, photo: anna } });
  show({ canEdit: false });
  expect((await screen.findByRole("region", { name: "Example photo" })).dataset.block).toBe("section-card");
});

test("the photo of a stay is chosen and removed for the option its card was shown for, after which the page is brought up to date", async () => {
  const address = "/api/trips/7/stays/3/example-photo";
  const fetchMock = vi.fn<typeof fetch>(async (url, init) =>
    url === `${address}/search` ? Response.json(found) : init?.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({ photographer: "Bram", page: null }),
  );
  vi.stubGlobal("fetch", fetchMock);
  refresh.mockClear();
  render(
    <Provider>
      <PlaceDetailsCard tripId="7" of={{ stays: "3", optionId: "21", url: null }} place={{ ...rijksmuseum, osm: null }} canEdit locale="en" examplePhoto={{ available: true, photo: anna }} messages={en} />
    </Provider>,
  );
  // All options of the stay have this address: their photos are asked for apart.
  expect(screen.getByRole("img").getAttribute("src")).toBe(`${address}/file?v=21.0`);
  const dialog = await openChooser("Choose another example photo");
  fireEvent.click(await within(dialog).findByRole("button", { name: "Photo by <b>Bram</b>" }));
  await waitFor(() => expect(screen.getByRole("img").getAttribute("src")).toBe(`${address}/file?v=21.1`));
  expect(bodies(fetchMock, "PUT")).toEqual([[address, JSON.stringify({ id: 1002, optionId: "21" })]]);
  expect(refresh).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Remove example photo" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(bodies(fetchMock, "DELETE")).toEqual([[address, JSON.stringify({ optionId: "21" })]]);
});
