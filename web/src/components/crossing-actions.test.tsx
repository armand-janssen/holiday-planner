import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Crossing } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { loadPage } from "../navigate.ts";
import { CrossingActions } from "./crossing-actions.tsx";
import type { PlaceMap } from "./place-map.tsx";
import { Provider } from "./provider.tsx";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));
// The real map needs a browser that draws. This one shows its markers as text.
vi.mock("./place-map.tsx", () => ({
  PlaceMap: ({ markers, crossings }: Parameters<typeof PlaceMap>[0]) => (
    <ul>
      {markers.map(({ kind, place, href, details, onMove }, index) => (
        <li key={index}>{`${onMove ? "draggable " : ""}${kind} marker “${place.name}” at ${place.lat}, ${place.lon}${href ? ` to ${href}` : ""}${details ? ` ${details.label}` : ""}`}</li>
      ))}
      {crossings?.map((points, index) => <li key={`line ${index}`}>{`dashed line ${points.map(({ lat, lon }) => `${lat},${lon}`).join(" > ")}`}</li>)}
    </ul>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// `$&` would be replaced by a careless text substitution.
const boat: Crossing = {
  id: "3",
  from: { name: "Kiel $& <b>", lat: 54.3233, lon: 10.1394, osm: null, address: null, mapsQuery: null },
  to: { name: "Göteborg", lat: 57.7089, lon: 11.9746, osm: null, address: null, mapsQuery: null },
  departureDate: "2026-07-04", arrivalDate: "2026-07-05", departureTime: "18:45", arrivalTime: null,
};

function open({ answer = async () => new Response(null, { status: 204 }), messages = en, readOnly = false }: { answer?: () => Promise<Response>; messages?: typeof en; readOnly?: boolean } = {}) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <CrossingActions tripId="7" trip={{ startDate: "2026-07-04", endDate: "2026-07-18" }} crossing={boat} locale="en" tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={messages} readOnly={readOnly} />
    </Provider>,
  );
  return fetchMock;
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

test("both harbours are on the map with their own marker, date and known time, without a link to the page they are on, and the line between them; a reader has the map without a button", () => {
  open({ readOnly: true });
  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "departure marker “Kiel $& <b>” at 54.3233, 10.1394 Jul 4, 2026 18:45",
    "arrival marker “Göteborg” at 57.7089, 11.9746 Jul 5, 2026",
    "dashed line 54.3233,10.1394 > 57.7089,11.9746",
  ]);
  expect(screen.queryByRole("button")).toBeNull();
});

test("editing puts the crossing in the form, with the map of the place picker as the only map, and cancelling brings the crossing back", () => {
  const fetchMock = open();
  click("Edit");
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Kiel $& <b>");
  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["place marker “Kiel $& <b>” at 54.3233, 10.1394"]);
  expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  click("Next");
  // The date fields offer the trip's days.
  const departure = screen.getByLabelText("Departure date") as HTMLInputElement;
  expect([departure.value, departure.min, departure.max]).toEqual(["2026-07-04", "2026-07-04", "2026-07-18"]);
  click("Cancel");
  expect(screen.queryByLabelText("Departure date")).toBeNull();
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(loadPage).not.toHaveBeenCalled();
  cleanup();
  open({ messages: nl });
  expect(screen.getByRole("button", { name: "Bewerken" })).toBeTruthy();
});

test("removing asks first, naming both harbours exactly as entered, in both languages; cancelling removes nothing", () => {
  const fetchMock = open();
  click("Remove");
  expect(screen.getByText(/^Remove the crossing/).textContent).toBe("Remove the crossing “Kiel $& <b> → Göteborg”? This cannot be undone.");
  click("Cancel");
  expect(screen.queryByText(/^Remove the crossing/)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(loadPage).not.toHaveBeenCalled();
  cleanup();
  open({ messages: nl });
  click("Verwijderen");
  expect(screen.getByText(/^De overtocht/).textContent).toBe("De overtocht “Kiel $& <b> → Göteborg” verwijderen? Dit kan niet ongedaan worden gemaakt.");
  expect(screen.getByRole("button", { name: "Overtocht verwijderen" })).toBeTruthy();
});

test.each([
  ["removed", async () => new Response(null, { status: 204 })],
  ["already removed elsewhere", async () => Response.json({ code: "not_found" }, { status: 404 })],
])("a crossing that is %s after the confirmation opens the Stays tab", async (_, answer) => {
  const fetchMock = open({ answer });
  click("Remove");
  click("Remove crossing");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7?tab=stays"));
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe("/api/trips/7/crossings/3");
  expect(init?.method).toBe("DELETE");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  expect(screen.queryByRole("alert")).toBeNull();
});

test.each([
  ["forbidden", async () => Response.json({ code: "forbidden" }, { status: 403 }), en.errors.forbidden],
  ["an unknown code", async () => Response.json({ code: "internal_error" }, { status: 500 }), en.errors.unknown],
  ["something that is not JSON", async () => new Response("<html>", { status: 502 }), en.errors.unknown],
])("a removal answered with %s shows the message for it, keeps the question and can be tried again", async (_, answer, message) => {
  open({ answer });
  click("Remove");
  click("Remove crossing");
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(screen.getByText(/^Remove the crossing/)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Remove crossing" }) as HTMLButtonElement).disabled).toBe(false);
  expect(loadPage).not.toHaveBeenCalled();
});
