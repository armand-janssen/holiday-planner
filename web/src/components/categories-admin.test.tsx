import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { POI_ICONS, type ManagedPoiCategory } from "@holiday-planner/shared";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import type { Locale } from "../messages.ts";
import { CategoriesAdmin } from "./categories-admin.tsx";
import { Provider } from "./provider.tsx";

beforeEach(() => {
  // jsdom has none.
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const museum: ManagedPoiCategory = { code: "museum", names: { nl: "Museum", en: "Museum" }, icon: "museum", disabled: false, photoWords: "art museum", pois: 12 };
const beach: ManagedPoiCategory = { code: "beach", names: { nl: "Strand", en: "Beach" }, icon: "beach", disabled: true, photoWords: "", pois: 1 };
const pool: ManagedPoiCategory = { code: "5f0c", names: { nl: "Zwembad", en: "Pool $&" }, icon: "swimming", disabled: false, photoWords: "", pois: 0 };
const other: ManagedPoiCategory = { code: "other", names: { nl: "Anders", en: "Other" }, icon: "other", disabled: false, photoWords: "", pois: 0 };
const all = [museum, beach, pool, other];

function open(answer: ManagedPoiCategory[] | { code: string; field?: string; reason?: string } = all, locale: Locale = "en") {
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json(answer, { status: "code" in answer ? 409 : 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const messages = locale === "nl" ? nl : en;
  render(
    <Provider>
      <CategoriesAdmin categories={all} locale={locale} messages={messages.categories} errors={messages.errors} />
    </Provider>,
  );
  return fetchMock;
}
const rows = () => screen.getAllByRole("listitem");
const buttons = (row: HTMLElement) => within(row).queryAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const press = (name: string) => fireEvent.click(button(name));
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const fill = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const sent = (fetchMock: ReturnType<typeof open>) =>
  fetchMock.mock.calls.map(([url, init]) => [init?.method, url, init?.body === undefined ? undefined : JSON.parse(String(init.body))]);

test("each category shows both names, how many POIs have it, whether it is disabled, and what can be done with it", () => {
  open();
  expect(rows().map((row) => row.querySelector("svg")?.getAttribute("class"))).toEqual(["landmark", "umbrella", "waves-ladder", "circle"].map((icon) => expect.stringContaining(`lucide-${icon}`)));
  expect(rows()[0]!.textContent).toContain("MuseumMuseum12 POIs");
  expect(rows()[1]!.textContent).toContain("BeachStrand1 POIDisabled");
  expect(within(rows()[1]!).getByText("Strand").lang).toBe("nl");
  // Delete only without POIs; "other" is only edited.
  expect(rows().map(buttons)).toEqual([
    ["Edit “Museum”", "Move “Museum” up", "Move “Museum” down", "Disable “Museum”"],
    ["Edit “Beach”", "Move “Beach” up", "Move “Beach” down", "Enable “Beach”"],
    ["Edit “Pool $&”", "Move “Pool $&” up", "Move “Pool $&” down", "Disable “Pool $&”", "Delete “Pool $&”"],
    ["Edit “Other”"],
  ]);
  expect([button("Move “Museum” up").disabled, button("Move “Museum” down").disabled]).toEqual([true, false]);
  expect([button("Move “Pool $&” up").disabled, button("Move “Pool $&” down").disabled]).toEqual([false, true]);
});

test("in Dutch the Dutch name is first", () => {
  open(all, "nl");
  expect(rows()[1]!.textContent).toContain("StrandBeach1 POIUitgeschakeld");
  expect(buttons(rows()[3]!)).toEqual(["“Anders” bewerken"]);
});

test("a new category is sent with its names, icon and search words; the list then has it, with the focus on it", async () => {
  const added = { ...pool, code: "77aa", names: { nl: "Theater", en: "Theatre" } };
  const fetchMock = open([museum, beach, pool, added, other]);
  press("New category");
  await waitFor(() => expect(document.activeElement).toBe(field("Name in Dutch")));
  // The rest waits.
  expect(button("Edit “Museum”").disabled).toBe(true);
  // Every icon has a name, and none is chosen yet.
  const icons = within(screen.getByRole("radiogroup", { name: "Icon" })).getAllByRole<HTMLInputElement>("radio");
  expect(icons.map(({ value }) => value)).toEqual([...POI_ICONS]);
  for (const icon of icons) expect(screen.getByRole("radio", { name: en.categories.icons[icon.value as "museum"] })).toBe(icon);
  expect(icons.some(({ checked }) => checked)).toBe(false);
  fill("Name in Dutch", "Theater");
  fill("Name in English", "Theatre");
  fireEvent.click(screen.getByRole("radio", { name: "Theatre masks" }));
  fill("Search words for the example photo", "stage");
  press("Save");
  await waitFor(() => expect(document.activeElement).toBe(button("Edit “Theatre”")));
  expect(sent(fetchMock)).toEqual([["POST", "/api/poi-categories", { names: { nl: "Theater", en: "Theatre" }, icon: "theatre", photoWords: "stage" }]]);
  expect(rows()).toHaveLength(5);
  expect(screen.queryByLabelText("Name in Dutch")).toBeNull();
});

test("a category is edited from what it is; 'other' has no search words", async () => {
  const fetchMock = open([{ ...museum, names: { nl: "Musea", en: "Museums" } }, beach, pool, other]);
  press("Edit “Museum”");
  expect(["Name in Dutch", "Name in English", "Search words for the example photo"].map((label) => field(label).value)).toEqual(["Museum", "Museum", "art museum"]);
  expect(screen.getByRole<HTMLInputElement>("radio", { name: "Museum" }).checked).toBe(true);
  fill("Name in Dutch", "Musea");
  press("Save");
  await waitFor(() => expect(document.activeElement).toBe(button("Edit “Museums”")));
  expect(sent(fetchMock)).toEqual([["PUT", "/api/poi-categories/museum", { names: { nl: "Musea", en: "Museum" }, icon: "museum", photoWords: "art museum" }]]);

  press("Edit “Other”");
  expect(screen.queryByLabelText("Search words for the example photo")).toBeNull();
  press("Cancel");
  await waitFor(() => expect(document.activeElement).toBe(button("Edit “Other”")));
  expect(fetchMock).toHaveBeenCalledOnce();
});

test.each([
  [{ code: "validation_failed", field: "names.nl", reason: "required" }, "Name in Dutch", en.categories.invalid.names.required],
  [{ code: "validation_failed", field: "names.en", reason: "too_long" }, "Name in English", en.categories.invalid.names.too_long],
  [{ code: "validation_failed", field: "names.en", reason: "invalid_characters" }, "Name in English", en.categories.invalid.names.invalid_characters],
  [{ code: "name_taken", field: "names.nl" }, "Name in Dutch", en.categories.invalid.names.taken],
  [{ code: "validation_failed", field: "photoWords", reason: "too_long" }, "Search words for the example photo", en.categories.invalid.photoWords],
])("a refusal %o shows at its field, which gets the focus, and what was typed stays", async (answer, label, message) => {
  open(answer);
  press("New category");
  fill(label, "typed");
  press("Save");
  // First the message, then the focus: the first field has it from the start.
  await waitFor(() => expect(field(label).getAttribute("aria-invalid")).toBe("true"));
  await waitFor(() => expect(document.activeElement).toBe(field(label)));
  // The field gets its description one render after the message is there.
  const described = () => (field(label).getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent);
  await waitFor(() => expect(described()).toContain(message));
  expect(field(label).value).toBe("typed");
});

test("without an icon the refusal shows at the icons", async () => {
  open({ code: "validation_failed", field: "icon", reason: "required" });
  press("New category");
  press("Save");
  expect((await screen.findByRole("alert")).textContent).toBe("Choose an icon.");
  expect(screen.getByRole("radiogroup").getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
});

test("a move shows the order the API answers, says the new place and keeps the focus on the category", async () => {
  const fetchMock = open([beach, museum, pool, other]);
  press("Move “Beach” up");
  // It is the first now: only down is left.
  await waitFor(() => expect(document.activeElement).toBe(button("Move “Beach” down")));
  expect(sent(fetchMock)).toEqual([["POST", "/api/poi-categories/beach/move", { direction: "up" }]]);
  expect(rows()[0]!.textContent).toContain("Strand");
  expect(screen.getByRole("status").textContent).toBe("“Beach” is now number 1 of 4.");
});

test("a category is disabled and enabled at once, and a refusal shows at its row", async () => {
  const fetchMock = open([{ ...museum, disabled: true }, beach, pool, other]);
  press("Disable “Museum”");
  await waitFor(() => expect(document.activeElement).toBe(button("Enable “Museum”")));
  fetchMock.mockResolvedValue(Response.json({ code: "not_found" }, { status: 404 }));
  press("Enable “Beach”");
  expect((await within(rows()[1]!).findByRole("alert")).textContent).toBe(en.categories.refused.not_found);
  expect(sent(fetchMock)).toEqual([
    ["PUT", "/api/poi-categories/museum", { disabled: true }],
    ["PUT", "/api/poi-categories/beach", { disabled: false }],
  ]);
});

test("a delete is asked first; cancelled nothing happens, and refused the question stays with the reason", async () => {
  const fetchMock = open({ code: "category_in_use" });
  press("Delete “Pool $&”");
  expect(rows()[2]!.textContent).toContain("Delete the category “Pool $&”? This cannot be undone.");
  await waitFor(() => expect(document.activeElement).toBe(button("Cancel")));
  press("Cancel");
  await waitFor(() => expect(document.activeElement).toBe(button("Delete “Pool $&”")));
  expect(fetchMock).not.toHaveBeenCalled();

  press("Delete “Pool $&”");
  press("Delete category");
  expect((await screen.findByRole("alert")).textContent).toBe(en.categories.refused.category_in_use);
  await waitFor(() => expect(document.activeElement).toBe(button("Cancel")));
  fetchMock.mockResolvedValue(Response.json([museum, beach, other]));
  press("Delete category");
  // On to what is in its place.
  await waitFor(() => expect(document.activeElement).toBe(button("Edit “Other”")));
  expect(sent(fetchMock).at(-1)).toEqual(["DELETE", "/api/poi-categories/5f0c", undefined]);
  expect(rows()).toHaveLength(3);
});
