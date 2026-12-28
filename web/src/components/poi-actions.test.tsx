import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Poi } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { loadPage } from "../navigate.ts";
import type { PlaceMap } from "./place-map.tsx";
import { PoiActions } from "./poi-actions.tsx";
import { Provider } from "../test/poi-categories.tsx";

// The browser's own navigation and the app's router do not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn() }) }));
// The real map needs a browser that draws. This one shows its markers as text.
vi.mock("./place-map.tsx", () => ({
  PlaceMap: ({ markers }: Parameters<typeof PlaceMap>[0]) => (
    <ul>
      {markers.map(({ kind, place, onMove }, index) => (
        <li key={index}>{`${onMove ? "draggable " : ""}${kind} marker “${place.name}” at ${place.lat}, ${place.lon}`}</li>
      ))}
    </ul>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// `$&` would be replaced by a careless text substitution.
const name = `<b>Rijks & "zo"</b> $& 🖼`;
const museum: Poi = { id: "9", place: { name, lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null }, category: "museum", url: null, notes: null, source: "search", stayId: null, day: null, dayOrder: null };

function open(answer: () => Promise<Response> = async () => new Response(null, { status: 204 }), messages = en) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <PoiActions tripId="7" stays={[]} poi={museum} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={messages} locale="en" />
    </Provider>,
  );
  return fetchMock;
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const markers = () => screen.queryAllByRole("listitem").map((item) => item.textContent);

test("the POI is on the map with the marker of its category, which can be dragged", () => {
  open();
  expect(markers()).toEqual([`draggable poi-museum marker “${name}” at 52.36, 4.8852`]);
});

test("deleting asks first, naming the POI exactly as it was entered, in both languages", () => {
  const fetchMock = open();
  click("Delete");
  expect(screen.getByText(/^Delete the POI/).textContent).toBe(`Delete the POI “${name}”? This cannot be undone.`);
  expect(fetchMock).not.toHaveBeenCalled();
  cleanup();
  open(undefined, nl);
  click("Verwijderen");
  expect(screen.getByText(/^De POI/).textContent).toBe(`De POI “${name}” verwijderen? Dit kan niet ongedaan worden gemaakt.`);
});

test("after the confirmation the POI is deleted and the trip opens", async () => {
  const fetchMock = open();
  click("Delete");
  click("Delete POI");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7?tab=pois"));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/trips/7/pois/9");
  expect(init?.method).toBe("DELETE");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
});

test("cancelling deletes nothing and takes the question away", () => {
  const fetchMock = open();
  click("Delete");
  click("Cancel");
  expect(screen.queryByText(/^Delete the POI/)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  ["an unknown code", async () => Response.json({ code: "internal_error" }, { status: 500 }), en.errors.unknown],
  ["forbidden", async () => Response.json({ code: "forbidden" }, { status: 403 }), en.errors.forbidden],
  ["something that is not JSON", async () => new Response("<html>", { status: 502 }), en.errors.unknown],
])("a deletion answered with %s shows the message for it and stays on the page", async (_, answer, message) => {
  open(answer);
  click("Delete");
  click("Delete POI");
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(loadPage).not.toHaveBeenCalled();
});

test("a POI that was already deleted elsewhere counts as deleted: the trip opens", async () => {
  open(async () => Response.json({ code: "not_found" }, { status: 404 }));
  click("Delete");
  click("Delete POI");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7?tab=pois"));
});

test("editing puts the POI in the form, with the map of the place picker as the only map, and cancelling brings the POI back", () => {
  open();
  expect(screen.queryByLabelText("Category")).toBeNull();
  click("Edit");
  expect((screen.getByLabelText("Category") as HTMLSelectElement).value).toBe("museum");
  expect(screen.getAllByRole("list")).toHaveLength(1);
  expect(markers()).toEqual([`place marker “${name}” at 52.36, 4.8852`]);
  click("Cancel");
  expect(screen.queryByLabelText("Category")).toBeNull();
  expect(markers()).toEqual([`draggable poi-museum marker “${name}” at 52.36, 4.8852`]);
});

test("a reader sees the POI on the map, with nothing to change and a marker that cannot be dragged", () => {
  render(
    <Provider>
      <PoiActions tripId="7" stays={[]} poi={museum} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" readOnly />
    </Provider>,
  );
  // As for the owner, without "draggable".
  expect(markers()).toEqual([`poi-museum marker “${name}” at 52.36, 4.8852`]);
  expect(screen.queryAllByRole("button")).toEqual([]);
});

test("the question before deleting, with why it failed, is the shared confirm box", async () => {
  open(async () => Response.json({ code: "forbidden" }, { status: 403 }));
  click("Delete");
  const box = screen.getByText(/^Delete the POI/).closest("[data-block]")!;
  expect(box.getAttribute("data-block")).toBe("confirm");
  click(en.pois.deleteConfirmed);
  expect((await screen.findByRole("alert")).closest("[data-block]")).toBe(box);
});
