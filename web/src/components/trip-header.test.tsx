import { Box } from "@chakra-ui/react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ExamplePhotoState } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import type { Theme } from "../chosen-theme.ts";
import { looks } from "../themes.ts";
import { HeaderImage, loadingFill } from "./header-image.tsx";
import { Provider } from "./provider.tsx";
import { TripEditing, useTripEditing } from "./trip-editing.tsx";
import { TripHeader } from "./trip-header.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const path = "/api/trips/7/header-photo";
const anna = { photographer: "Anna de Vries", page: "https://pixabay.com/photos/example-1001/" };

/** The API: a search finds Anna's photo, a choice stores it, a removal removes it. */
function api() {
  const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
    const method = init?.method ?? "GET";
    if (url === `${path}/search` && method === "POST") return Response.json({ words: "Zomer in Zeeland", photos: [{ id: 1001, ...anna, preview: "data:image/jpeg;base64,AA==" }] });
    if (url === path && method === "PUT") return Response.json(anna);
    if (url === path && method === "DELETE") return new Response(null, { status: 204 });
    return Response.json({ code: "not_found" }, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Stands in for the trip's Edit button: turns edit mode on and off. */
function EditMode() {
  const [editing, setEditing] = useTripEditing();
  return (
    <button type="button" onClick={() => setEditing(!editing)}>
      edit mode
    </button>
  );
}
const editMode = () => fireEvent.click(screen.getByRole("button", { name: "edit mode" }));

type Options = { state?: ExamplePhotoState; theme?: Theme; canEdit?: boolean; messages?: typeof en; locale?: "en" | "nl" };
/** The header of trip 7; `state` left out is an answer without a photo, undefined no answer. */
function show(options: Options = {}) {
  const { theme = "beach", canEdit = true, messages = en, locale = "en" } = options;
  const state = "state" in options ? options.state : { available: true, photo: null };
  render(
    <Provider>
      <TripEditing>
        <TripHeader tripId="7" tripName="Zomer in Zeeland" state={state} theme={theme} canEdit={canEdit} locale={locale} messages={messages}>
          <h1>Zomer in Zeeland</h1>
        </TripHeader>
        <EditMode />
      </TripEditing>
    </Provider>,
  );
}
/** The names of the header's own buttons. */
const photoButtons = () => within(document.querySelector("section")!).queryAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);
const image = () => document.querySelector("img")?.getAttribute("src") ?? null;

test.each(["beach", "forest", "mountains", "sunset", "camping", "river", "desert", "default"] as const)(
  "a trip without a photo of its own shows the %s theme's photo, without a credit (the credits page has it)",
  (theme) => {
    show({ theme });
    expect(image()).toBe(theme === "default" ? null : `/themes/${theme}.jpg`);
    expect(document.body.textContent).not.toContain("Header photo:");
    expect(screen.getByRole("heading", { name: "Zomer in Zeeland" })).toBeTruthy();
  },
);

test.each(["coast", "vineyard", "safari", "city", "winter", "night", "roadtrip", "aurora"] as const)(
  "the %s theme has no photo: a trip without one of its own shows no image, and the trip's own photo still shows",
  (theme) => {
    show({ theme });
    expect(image()).toBeNull();
    expect(screen.getByRole("heading", { name: "Zomer in Zeeland" })).toBeTruthy();
    cleanup();
    show({ state: { available: true, photo: anna }, theme });
    expect(image()).toBe(`${path}/file`);
  },
);

test("a reader sees the trip's own photo with its credit and a link to its page on Pixabay, and no buttons", () => {
  show({ state: { available: true, photo: anna }, theme: "default", canEdit: false });
  expect(image()).toBe(`${path}/file`);
  expect(document.body.textContent).toContain("Header photo: Anna de Vries / Pixabay");
  expect(screen.getByRole("link", { name: "Pixabay" }).getAttribute("href")).toBe(anna.page);
  editMode();
  expect(photoButtons()).toEqual([]);
});

test("the photo's buttons show in edit mode only: to choose one, or with one of the trip's own to choose another and to remove it", () => {
  show();
  expect(photoButtons()).toEqual([]);
  editMode();
  expect(photoButtons()).toEqual([en.headerPhoto.find]);
  editMode();
  expect(photoButtons()).toEqual([]);
  cleanup();
  show({ state: { available: true, photo: anna } });
  expect(photoButtons()).toEqual([]);
  editMode();
  expect(photoButtons()).toEqual([en.headerPhoto.another, en.headerPhoto.remove]);
});

test("without an answer about the photo, or with photos off, the theme's photo shows and nothing can be chosen; a photo chosen before can still be removed", () => {
  show({ state: undefined, theme: "forest" });
  editMode();
  expect(image()).toBe("/themes/forest.jpg");
  expect(photoButtons()).toEqual([]);
  cleanup();
  show({ state: { available: false, photo: anna } });
  editMode();
  expect(image()).toBe(`${path}/file`);
  expect(screen.queryByRole("button", { name: en.headerPhoto.another })).toBeNull();
  expect(screen.getByRole("button", { name: en.headerPhoto.remove })).toBeTruthy();
});

test("an editor's chooser starts with the trip's name, in the UI language; the photo chosen shows at once, and removing it brings the theme's back", async () => {
  const fetchMock = api();
  show({ messages: nl, locale: "nl" });
  editMode();
  fireEvent.click(await screen.findByRole("button", { name: nl.headerPhoto.find }));
  const dialog = await screen.findByRole("dialog", { name: nl.headerPhoto.chooserTitle });
  expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toEqual({ words: "Zomer in Zeeland", language: "nl" });
  await waitFor(() => expect((within(dialog).getByLabelText(nl.examplePhoto.words) as HTMLInputElement).value).toBe("Zomer in Zeeland"));
  fireEvent.click(within(dialog).getByRole("button", { name: "Foto van Anna de Vries" }));
  await waitFor(() => expect(image()).toBe(`${path}/file?v=1`));
  expect(document.body.textContent).toContain("Omslagfoto: Anna de Vries / Pixabay");
  // Found once the closing dialog has given the page back.
  fireEvent.click(await screen.findByRole("button", { name: nl.headerPhoto.remove }));
  await waitFor(() => expect(image()).toBe("/themes/beach.jpg"));
  expect(screen.getByRole("button", { name: nl.headerPhoto.find })).toBeTruthy();
});

test("a photo that cannot be loaded leaves the header without a picture, and the name stays", () => {
  show({ state: { available: true, photo: anna } });
  fireEvent.error(document.querySelector("img")!);
  expect(image()).toBeNull();
  expect(screen.getByRole("heading", { name: "Zomer in Zeeland" })).toBeTruthy();
});

test.each([
  ["later", false],
  ["before the page was ready", true],
] as const)("an editor is told that the trip's own photo cannot be loaded (failed %s), until it is removed; a reader is not", async (_when, early) => {
  if (early) vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
  const fail = () => early || fireEvent.error(document.querySelector("img")!);
  api();
  const state = { available: true, photo: anna };
  show({ state, theme: "default", canEdit: false });
  fail();
  expect(screen.queryByText(en.headerPhoto.broken)).toBeNull();
  cleanup();
  show({ state, theme: "default" });
  fail();
  expect(screen.getByRole("status").textContent).toBe(en.headerPhoto.broken);
  editMode();
  fireEvent.click(screen.getByRole("button", { name: en.headerPhoto.remove }));
  await waitFor(() => expect(screen.queryByText(en.headerPhoto.broken)).toBeNull());
});

test("the message that the trip's own photo cannot be loaded goes when another is chosen", async () => {
  api();
  show({ state: { available: true, photo: anna } });
  fireEvent.error(document.querySelector("img")!);
  expect(screen.getByText(en.headerPhoto.broken)).toBeTruthy();
  editMode();
  fireEvent.click(screen.getByRole("button", { name: en.headerPhoto.another }));
  fireEvent.click(await screen.findByRole("button", { name: "Photo by Anna de Vries" }));
  await waitFor(() => expect(image()).toBe(`${path}/file?v=1`));
  expect(screen.queryByText(en.headerPhoto.broken)).toBeNull();
});

test("a theme photo that cannot be loaded is no message: there is nothing to replace", () => {
  show({ theme: "beach" });
  fireEvent.error(document.querySelector("img")!);
  expect(image()).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
});

test("a photo that already failed before the page was ready also leaves the header without a picture", () => {
  // jsdom gives every picture a naturalWidth of 0: complete then means it failed.
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
  show({ state: { available: true, photo: anna } });
  expect(image()).toBeNull();
  expect(screen.getByRole("heading", { name: "Zomer in Zeeland" })).toBeTruthy();
});

test("what keeps the name readable: it is never on the photo, and the credit over the photo is on an opaque band", () => {
  show({ state: { available: true, photo: anna } });
  const strip = screen.getByTestId("header-image");
  expect(strip.contains(screen.getByRole("heading", { name: "Zomer in Zeeland" }))).toBe(false);
  expect(strip.compareDocumentPosition(screen.getByRole("heading")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const credit = getComputedStyle(screen.getByTestId("photo-credit"));
  // A colour without transparency (rgb, not rgba): the page's background.
  expect(credit.backgroundColor).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  expect(credit.opacity === "" || credit.opacity === "1").toBe(true);
});

test("a strip whose picture is still loading shows the theme's loading fill, which a caller cannot replace (#143)", () => {
  render(
    <Provider>
      <HeaderImage data-testid="strip" src="/themes/beach.jpg" position="center" bg="red.500" />
      <Box data-testid="fill" bg={loadingFill} />
      <Box data-testid="red" bg="red.500" />
    </Provider>,
  );
  const background = (id: string) => getComputedStyle(screen.getByTestId(id)).background;
  expect(background("strip")).toBe(background("fill"));
  expect(background("strip")).not.toBe(background("red"));
});

test("the strip shows a theme photo at the theme's own height, and the trip's own photo centred", () => {
  show({ theme: "sunset" });
  expect(getComputedStyle(document.querySelector("img")!).objectPosition).toBe("50% 94%");
  cleanup();
  show({ state: { available: true, photo: anna } });
  expect(getComputedStyle(document.querySelector("img")!).objectPosition).toBe("50% 50%");
});

test("the header is a section card without rows: the photo, the trip's name and its actions all in it", () => {
  show({ state: { available: true, photo: anna } });
  editMode();
  const card = screen.getByRole("heading", { name: "Zomer in Zeeland" }).closest("section")!;
  expect(card.dataset.block).toBe("section-card");
  expect(card.contains(screen.getByTestId("header-image"))).toBe(true);
  expect(card.contains(screen.getByRole("button", { name: "Remove header photo" }))).toBe(true);
  expect(card.querySelectorAll('[data-block="row"]')).toHaveLength(0);
});

test.each([
  ["sm", "4px"],
  ["lg", "8px"],
] as const)("the credit band takes the small corners of the theme's look (%s)", (l1, radius) => {
  render(
    <Provider look={{ ...looks.default, radii: { ...looks.default.radii, l1 } }}>
      <TripHeader tripId="7" tripName="Zomer" state={{ available: true, photo: anna }} theme="default" canEdit={false} locale="en" messages={en}>
        <h1>Zomer</h1>
      </TripHeader>
    </Provider>,
  );
  expect(getComputedStyle(screen.getByTestId("photo-credit")).borderRadius).toBe(radius);
});
