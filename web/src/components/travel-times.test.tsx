import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { Poi, PoiTravelTimes, Stay } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { usePoiMarkers } from "./poi-markers.ts";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";
import { PopupTravelTimes } from "./travel-times.tsx";

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const answer: PoiTravelTimes[] = [
  { poiId: "11", times: { "driving-car": { distanceMeters: 2000, durationSeconds: 120 }, "cycling-regular": { status: "unavailable" }, "foot-walking": { status: "no_route" } } },
  { poiId: "12", times: { "driving-car": { distanceMeters: 171032, durationSeconds: 6841 }, "cycling-regular": { distanceMeters: 1200, durationSeconds: 300 }, "foot-walking": { distanceMeters: 9000, durationSeconds: 6840 } } },
];
const lines = () => screen.getAllByRole("listitem").map((line) => line.textContent);
function show(respond: () => Promise<Response>, poiId = "12", messages = en, locale: "en" | "nl" = "en") {
  const fetchMock = vi.fn<typeof fetch>(respond);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <PopupTravelTimes tripId="7" stayId="3" poiId={poiId} messages={messages} locale={locale} />
    </Provider>,
  );
  return fetchMock;
}

test("a POI's travel times for its popup are fetched from its stay when they are shown: by car, by bike and on foot", async () => {
  const fetchMock = show(async () => Response.json(answer));
  expect(lines()).toEqual(["By car……", "By bike……", "On foot……"]);
  await waitFor(() => expect(lines()).toEqual(["By car171.0 km1 hr 54 min", "By bike1.2 km5 min", "On foot9.0 km1 hr 54 min"]));
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/trips/7/stays/3/travel-times"]);
  // In a popup the numbers are text, not the chips of a list.
  expect(document.querySelector('[data-block="chip"]')).toBeNull();
  // None of the three is the one a list is sorted by.
  expect(screen.getAllByRole("listitem").map((line) => line.getAttribute("aria-current"))).toEqual([null, null, null]);
});

test("in the popup a travel time without a result says why, in the language of the UI", async () => {
  show(async () => Response.json(answer), "11", nl, "nl");
  await waitFor(() => expect(lines()).toEqual(["Met de auto2,0 km2 min", "Met de fietsTijdelijk niet beschikbaar", "Te voetGeen route gevonden"]));
});

test("in the popup a POI too far to walk or to cycle says so", async () => {
  const tooFar = { status: "too_far" } as const;
  show(async () => Response.json([{ poiId: "13", times: { "driving-car": { distanceMeters: 41000, durationSeconds: 1800 }, "cycling-regular": tooFar, "foot-walking": tooFar } }]), "13");
  await waitFor(() => expect(lines()).toEqual(["By car41.0 km30 min", "By bikeToo far to cycle", "On footToo far to walk"]));
  cleanup();
  // The car is never too far: an answer that says so shows no text of the bike's or the foot's.
  show(async () => Response.json([{ poiId: "13", times: { "driving-car": tooFar, "cycling-regular": tooFar, "foot-walking": tooFar } }]), "13");
  await waitFor(() => expect(lines()).toEqual(["By car–", "By bikeToo far to cycle", "On footToo far to walk"]));
});

test("in the popup every travel time is unavailable when nothing answers, and the API's own refusal is its message", async () => {
  show(async () => new Response("Internal Server Error", { status: 500 }));
  await waitFor(() => expect(lines()).toEqual(["By carTemporarily unavailable", "By bikeTemporarily unavailable", "On footTemporarily unavailable"]));
  cleanup();
  show(async () => Response.json({ code: "not_authenticated" }, { status: 401 }));
  expect((await screen.findByRole("alert")).textContent).toBe("Your session has ended. Log in again.");
  expect(screen.queryAllByRole("listitem")).toEqual([]);
  cleanup();
  // A POI the stay's answer does not have: no numbers.
  show(async () => Response.json(answer), "99");
  await waitFor(() => expect(lines()).toEqual(["By car–", "By bike–", "On foot–"]));
});

test("only an editor's POI markers can be dragged: a reader's stay where they are", () => {
  const poi: Poi = { id: "12", place: { name: "POI", lat: 52.37, lon: 4.9, osm: null, address: null, mapsQuery: null }, category: "museum", url: null, notes: null, source: "search", stayId: null, day: null, dayOrder: null };
  const markers = (editable: boolean) => renderHook(() => usePoiMarkers("7", [poi], [], en, "en", editable), { wrapper: Provider }).result.current.markers;
  expect(markers(true)[0]!.onMove).toBeTypeOf("function");
  expect(markers(false)[0]!.onMove).toBeUndefined();
});

test("the marker of a POI that is assigned to a stay has that stay's travel times for its popup; an unassigned POI has none, nor has one of a stay without dates", async () => {
  const berk = withOption({ id: "3", type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" });
  const stays: Stay[] = [berk, { ...berk, id: "9", arrivalDate: null, departureDate: null }];
  const poi = (id: string, stayId: string | null): Poi => ({ id, place: { name: `POI ${id}`, lat: 52.37, lon: 4.9, osm: null, address: null, mapsQuery: null }, category: "museum", url: null, notes: null, source: "search", stayId, day: null, dayOrder: null });
  const { result } = renderHook(() => usePoiMarkers("7", [poi("12", "3"), poi("13", null), poi("14", "9")], stays, en, "en", true), { wrapper: Provider });
  const [assigned, unassigned, atLoose] = result.current.markers;
  expect(unassigned!.travelTimes).toBeUndefined();
  expect(atLoose!.travelTimes).toBeUndefined();
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json(answer));
  vi.stubGlobal("fetch", fetchMock);
  // Nothing is fetched for a marker whose popup is not shown.
  expect(fetchMock).not.toHaveBeenCalled();
  render(<Provider>{assigned!.travelTimes}</Provider>);
  await waitFor(() => expect(lines()[1]).toBe("By bike1.2 km5 min"));
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/trips/7/stays/3/travel-times"]);
});
