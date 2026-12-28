import { POI_ICONS } from "@holiday-planner/shared";
import L from "leaflet";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { crossingMarkers } from "./crossing-markers.ts";
import LeafletMap from "./leaflet-map.tsx";
import type { PlaceMapProps } from "./place-map.tsx";
import { Provider } from "./provider.tsx";

// The browser's own, which jsdom does not have; a test that needs it stands one in.
const scrollIntoView = Element.prototype.scrollIntoView;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // Also when a test failed before its end: a stubbed ResizeObserver.
  vi.unstubAllGlobals();
  Element.prototype.scrollIntoView = scrollIntoView;
});

test("two stays of the same type at the same place with the same name are two markers", () => {
  // React says so on the console when two markers cannot be told apart.
  const complaints = vi.spyOn(console, "error").mockImplementation(() => {});
  const berk = { kind: "camping" as const, place: { name: "De Berk", lat: 52.36, lon: 4.8852 } };
  const { container } = render(
    <Provider>
      <LeafletMap
        tileUrl="http://tiles.test/{z}/{x}/{y}.png"
        messages={en.map}
        markers={[
          { ...berk, href: "/trips/7/stays/3" },
          { ...berk, href: "/trips/7/stays/4" },
        ]}
        wholeTrip
      />
    </Provider>,
  );
  expect(container.querySelectorAll(".leaflet-marker-icon")).toHaveLength(2);
  expect(complaints.mock.calls.map((call) => String(call[0])).filter((text) => text.includes("same key"))).toEqual([]);
});

// In a theme whose row actions show their text (FR-74), so the popup's link to Google Maps shows its text.
const show = (markers: PlaceMapProps["markers"]) =>
  render(
    <Provider theme="beach">
      <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en.map} markers={markers} />
    </Provider>,
  ).container;
const museum = { name: "Rijksmuseum", lat: 52.36, lon: 4.8852 };

test("in the default theme the popup's link to Google Maps is its icon alone, still found by its role and name (FR-74)", async () => {
  const { container } = render(
    <Provider>
      <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en.map} markers={[{ kind: "home", place: { name: "Thuis", lat: 52.0907, lon: 5.1214 } }]} />
    </Provider>,
  );
  fireEvent.click(container.querySelector(".leaflet-marker-icon")!);
  const link = await screen.findByRole("link", { name: "Open in Google Maps: Thuis" });
  expect(link.textContent).toBe("");
  expect(link.getAttribute("href")).toBe("https://www.google.com/maps/search/?api=1&query=52.09070,5.12140");
});

test("every icon of a POI category has a marker of its own, unlike those of home, a place and the stay types", () => {
  const kinds = [...POI_ICONS.map((code) => `poi-${code}` as const), "home", "place", "camping", "hotel", "bnb", "other"] as const;
  const container = show(kinds.map((kind, index) => ({ kind, place: { ...museum, lat: 50 + index } })));
  // A POI's marker is a sign that refers to the icon on it, which the map has drawn once.
  const shapes = [...container.querySelectorAll(".leaflet-marker-icon")].map((marker) => {
    const sign = marker.querySelector("use")?.getAttribute("href");
    return sign ? container.querySelector(sign)!.innerHTML : marker.querySelector("path")!.getAttribute("d");
  });
  expect(shapes).toHaveLength(POI_ICONS.length + 6);
  expect(new Set(shapes).size).toBe(shapes.length);
});

test("an option that is not chosen has the shape of its type in a sign that no other marker has; two at one place are two markers, and the view shows them all", () => {
  const complaints = vi.spyOn(console, "error").mockImplementation(() => {});
  const fit = vi.spyOn(L.Map.prototype, "fitBounds");
  const types = ["camping", "hotel", "bnb", "other"] as const;
  const container = show([
    ...types.map((type, index) => ({ kind: `option-${type}` as const, id: `${index}`, place: { ...museum, lat: 40 + index } })),
    { kind: "option-camping", id: "9", place: { ...museum, lat: 40 } },
    ...types.map((type) => ({ kind: type, place: museum })),
    { kind: "poi-museum", place: museum },
  ]);
  const markers = [...container.querySelectorAll(".leaflet-marker-icon")];
  expect(markers.map((marker) => marker.querySelectorAll("circle").length)).toEqual([1, 1, 1, 1, 1, 0, 0, 0, 0, 0]);
  const shape = (index: number) => markers[index]!.querySelector("path")!.getAttribute("d");
  types.forEach((_type, index) => expect(shape(index)).toBe(shape(index + 5)));
  expect(complaints.mock.calls.map((call) => String(call[0])).filter((text) => text.includes("same key"))).toEqual([]);
  expect(L.latLngBounds(fit.mock.calls[0]![0] as L.LatLngTuple[]).toBBoxString()).toBe("4.8852,40,4.8852,52.36");
});

test("what a marker's popup offers to do is last in it", async () => {
  const container = show([{ kind: "option-hotel", id: "21", place: museum, action: <button>Choose</button> }]);
  fireEvent.click(container.querySelector(".leaflet-marker-icon")!);
  const popup = await waitFor(() => container.querySelector(".leaflet-popup-content") as HTMLElement);
  expect(popup.textContent).toBe("RijksmuseumOpen in Google MapsChoose");
});

test("a POI's popup shows its name, category, notes and url: all as text, the url as a link that opens in a new tab", async () => {
  const name = `<img src=x onerror="alert(1)"> & Rijks`;
  const notes = `<script>alert(2)</script>\nregel twee`;
  const container = show([
    { kind: "poi-museum", place: { ...museum, name }, href: "/trips/7/pois/3", details: { label: "Museum", notes, url: "https://example.com/a?b=<c>" } },
  ]);
  fireEvent.click(container.querySelector(".leaflet-marker-icon")!);
  const popup = await waitFor(() => container.querySelector(".leaflet-popup-content") as HTMLElement);
  expect(popup.textContent).toBe(`${name}Museum${notes}https://example.com/a?b=<c>Open in Google Maps`);
  expect(popup.querySelectorAll("img, script")).toHaveLength(0);
  expect(screen.getByRole("link", { name }).getAttribute("href")).toBe("/trips/7/pois/3");
  const link = screen.getByRole("link", { name: "https://example.com/a?b=<c>" });
  expect([link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")]).toEqual(["https://example.com/a?b=<c>", "_blank", "noopener noreferrer"]);
});

test("a marker's travel times are in its popup, and are only made when the popup opens", async () => {
  const made = vi.fn();
  const TravelTimes = () => {
    made();
    return <span>By car 2.0 km 2 min</span>;
  };
  const container = show([{ kind: "poi-museum", place: museum, details: { label: "Museum", notes: "Open op maandag", url: null }, travelTimes: <TravelTimes /> }]);
  expect(made).not.toHaveBeenCalled();
  fireEvent.click(container.querySelector(".leaflet-marker-icon")!);
  const popup = await waitFor(() => container.querySelector(".leaflet-popup-content") as HTMLElement);
  expect(popup.textContent).toBe("RijksmuseumMuseumOpen op maandagBy car 2.0 km 2 minOpen in Google Maps");
});

test.each(["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "//example.com", "example.com", " https://example.com"])(
  "a stored url that is not an absolute http or https address (%s) is never a link",
  async (url) => {
    const container = show([{ kind: "poi-shop", place: museum, details: { label: "Shop", notes: null, url } }]);
    fireEvent.click(container.querySelector(".leaflet-marker-icon")!);
    const popup = await waitFor(() => container.querySelector(".leaflet-popup-content") as HTMLElement);
    expect(popup.textContent).toBe("RijksmuseumShopOpen in Google Maps");
    // The only link is the one to Google Maps.
    expect([...popup.querySelectorAll("a")].map((link) => link.textContent)).toEqual(["Open in Google Maps"]);
  },
);

test.each([
  { location: "52.09070,5.12140", marker: { kind: "home" as const, place: { name: "Thuis", lat: 52.0907, lon: 5.1214 } } },
  { location: "-33.85680,151.21530", marker: { kind: "camping" as const, place: { name: "De Berk", lat: -33.8568, lon: 151.2153 }, href: "/trips/7/stays/3" } },
  {
    location: "52.36000,4.88520",
    marker: { kind: "poi-museum" as const, place: museum, href: "/trips/7/pois/3", details: { label: "Museum", notes: null, url: null } },
  },
])("the popup of a $marker.kind marker has a link that shows that place in Google Maps in a new tab", async ({ marker, location }) => {
  const container = show([marker]);
  fireEvent.click(container.querySelector(".leaflet-marker-icon")!);
  const link = await screen.findByRole("link", { name: `Open in Google Maps: ${marker.place.name}` });
  expect(link.textContent).toBe("Open in Google Maps");
  expect([link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")]).toEqual([
    `https://www.google.com/maps/search/?api=1&query=${location}`,
    "_blank",
    "noopener noreferrer",
  ]);
});

test("only a marker that can be moved is draggable", () => {
  const container = show([
    { kind: "home", place: { ...museum, name: "Thuis" } },
    { kind: "camping", place: { ...museum, name: "De Berk", lat: 51 }, href: "/trips/7/stays/3" },
    { kind: "poi-museum", place: { ...museum, lat: 50 }, details: { label: "Museum", notes: null, url: null }, onMove: async () => true },
    { kind: "poi-shop", place: { ...museum, name: "Winkel", lat: 49 }, details: { label: "Shop", notes: null, url: null } },
  ]);
  const draggable = [...container.querySelectorAll(".leaflet-marker-draggable")].map((icon) => icon.getAttribute("title"));
  expect(draggable).toEqual(["Rijksmuseum"]);
});

function position(container: HTMLElement) {
  const { left, top } = (container.querySelector(".leaflet-marker-icon") as HTMLElement).style;
  return `${left} ${top}`;
}

/** Drags the marker with this title 40 px to the right and down, the way Leaflet sees a mouse do it. */
async function drag(container: HTMLElement, title: string) {
  const before = position(container);
  const icon = container.querySelector(`.leaflet-marker-icon[title="${title}"]`)!;
  // `which` is what Leaflet reads the mouse button from.
  fireEvent.mouseDown(icon, { button: 0, which: 1, clientX: 10, clientY: 10 });
  // On the marker itself, from where they reach the document: Leaflet marks what the mouse is over.
  fireEvent.mouseMove(icon, { clientX: 30, clientY: 30 });
  fireEvent.mouseMove(icon, { clientX: 50, clientY: 50 });
  // Leaflet moves the marker in a later frame: only then is there a drag to end.
  await waitFor(() => expect(position(container)).not.toBe(before));
  fireEvent.mouseUp(icon, { clientX: 50, clientY: 50 });
}

test("a dragged marker reports the spot it was dropped at, and stays there when that is saved", async () => {
  const onMove = vi.fn(async () => true);
  const container = show([{ kind: "poi-museum", place: museum, onMove }]);
  const before = position(container);
  await drag(container, "Rijksmuseum");
  await waitFor(() => expect(onMove).toHaveBeenCalledTimes(1));
  const [spot] = onMove.mock.calls[0] as unknown as [{ lat: number; lon: number }];
  // To the right and down: further east, further south.
  expect(spot.lon).toBeGreaterThan(museum.lon);
  expect(spot.lat).toBeLessThan(museum.lat);
  // Once the map has the answer to the move, the marker is still where it was dropped.
  await onMove.mock.results[0].value;
  expect(position(container)).not.toBe(before);
});

test("a dragged marker goes back to where it was when the move is not saved", async () => {
  const onMove = vi.fn(async () => false);
  const container = show([{ kind: "poi-museum", place: museum, onMove }]);
  const before = position(container);
  await drag(container, "Rijksmuseum");
  await waitFor(() => expect(onMove).toHaveBeenCalledTimes(1));
  // The map puts it back as soon as it has the answer to the move.
  await onMove.mock.results[0].value;
  expect(position(container)).toBe(before);
});

test("lines are drawn on the map; the selected one heavier and on top, and clicking a line selects it", () => {
  const selectFirst = vi.fn();
  const selectSecond = vi.fn();
  const line = (lat: number, selected: boolean, onSelect: () => void) => ({ points: [{ lat, lon: 4 }, { lat: lat + 1, lon: 5 }], selected, onSelect });
  const lines = (selected: number) => (
    <Provider>
      <LeafletMap
        tileUrl="http://tiles.test/{z}/{x}/{y}.png"
        messages={en.map}
        markers={[{ kind: "home", place: museum }]}
        lines={[line(50, selected === 0, selectFirst), line(52, selected === 1, selectSecond)]}
      />
    </Provider>
  );
  const { container, rerender } = render(lines(1));
  const drawn = () => [...container.querySelectorAll("path.leaflet-interactive")].map((path) => path.getAttribute("stroke-width"));
  // The heavier line is drawn last, so it lies on top.
  expect(drawn()).toEqual(["4", "8"]);
  fireEvent.click(container.querySelectorAll("path.leaflet-interactive")[0]!);
  expect(selectFirst).toHaveBeenCalledTimes(1);
  expect(selectSecond).not.toHaveBeenCalled();
  rerender(lines(0));
  expect(drawn()).toEqual(["4", "8"]);
  fireEvent.click(container.querySelectorAll("path.leaflet-interactive")[1]!);
  expect(selectFirst).toHaveBeenCalledTimes(2);
  // A colour of the theme, for the light tiles of both modes.
  expect(container.querySelector("path.leaflet-interactive")!.getAttribute("stroke")).toMatch(/^var\(--chakra-colors-[a-z]+-\d+\)$/);
});

test("the route calculated on request is drawn on top of the lines, dotted in a colour of its own, and cannot be selected", () => {
  const select = vi.fn();
  const leg = { points: [{ lat: 50, lon: 4 }, { lat: 51, lon: 5 }], onSelect: select };
  const map = (selected: boolean, route?: PlaceMapProps["route"]) => (
    <Provider>
      <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en.map} markers={[{ kind: "home", place: museum }]} lines={[{ ...leg, selected }]} route={route} />
    </Provider>
  );
  const { container, rerender } = render(map(false));
  const dotted = () => [...container.querySelectorAll("path[stroke-dasharray]")];
  expect(dotted()).toHaveLength(0);
  rerender(map(false, leg.points));
  expect(dotted()).toHaveLength(1);
  const route = dotted()[0]!;
  expect(route.getAttribute("stroke")).toMatch(/^var\(--chakra-colors-[a-z]+-\d+\)$/);
  const legLine = () => container.querySelector("path.leaflet-interactive")!;
  expect(route.getAttribute("stroke")).not.toBe(legLine().getAttribute("stroke"));
  expect(route.classList.contains("leaflet-interactive")).toBe(false);
  // A layer of its own above the lines: a leg that is selected later, and drawn again, stays under it.
  const above = (path: Element) => Number((path.closest(".leaflet-pane") as HTMLElement).style.zIndex);
  rerender(map(true, leg.points));
  expect(legLine().getAttribute("stroke-width")).toBe("8");
  expect(above(dotted()[0]!)).toBeGreaterThan(above(legLine()));
  expect(dotted()[0]!.getAttribute("stroke")).not.toBe(legLine().getAttribute("stroke"));
  // A new route takes the place of the previous one; without one the line is gone.
  rerender(map(true, [{ lat: 52, lon: 4 }, { lat: 53, lon: 5 }]));
  // Where it runs is not known here: this browser draws nothing. The Playwright test sees the line change.
  expect(dotted()).toHaveLength(1);
  rerender(map(true));
  expect(dotted()).toHaveLength(0);
  expect(select).not.toHaveBeenCalled();
});

test("a reachability area is drawn as a filled shape under the markers and lines, in a colour of the theme, and is gone without one", () => {
  const area = [[{ lat: 52.3, lon: 4.8 }, { lat: 52.4, lon: 4.9 }, { lat: 52.3, lon: 5 }, { lat: 52.3, lon: 4.8 }]];
  const map = (shown?: PlaceMapProps["area"]) => (
    <Provider>
      <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en.map} markers={[{ kind: "camping", place: museum }]} area={shown} />
    </Provider>
  );
  const { container, rerender } = render(map());
  const shape = () => container.querySelector(".leaflet-area-pane path");
  expect(shape()).toBeNull();
  rerender(map(area));
  const drawn = shape()!;
  expect(drawn.getAttribute("fill")).toMatch(/^var\(--chakra-colors-[a-z]+-\d+\)$/);
  expect(drawn.getAttribute("stroke")).toBe(drawn.getAttribute("fill"));
  expect(drawn.classList.contains("leaflet-interactive")).toBe(false);
  // Under Leaflet's lines (400) and markers (600).
  expect(Number((drawn.closest(".leaflet-pane") as HTMLElement).style.zIndex)).toBeLessThan(400);
  rerender(map());
  expect(shape()).toBeNull();
});

test("a newly shown area is brought into view whole; taking it away leaves the view alone", () => {
  const fit = vi.spyOn(L.Map.prototype, "fitBounds");
  const area = [[{ lat: 52.3, lon: 4.8 }, { lat: 52.4, lon: 4.9 }, { lat: 52.3, lon: 5 }, { lat: 52.3, lon: 4.8 }]];
  const map = (shown?: PlaceMapProps["area"]) => (
    <Provider>
      <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en.map} markers={[{ kind: "camping", place: museum }]} area={shown} />
    </Provider>
  );
  const { rerender } = render(map());
  fit.mockClear();
  rerender(map(area));
  expect(fit).toHaveBeenCalledTimes(1);
  expect(fit.mock.calls[0]![0]).toEqual([[52.3, 4.8], [52.4, 4.9], [52.3, 5], [52.3, 4.8]]);
  fit.mockClear();
  rerender(map());
  expect(fit).not.toHaveBeenCalled();
});

test("a tile that has faded in has the tiles of a zoom level that was left removed on the next frame", async () => {
  // Leaflet itself only does so by a timer that a slow device can beat: when all new tiles finish
  // fading in one late frame, nothing removed the old ones any more and they stayed under the new ones.
  type Grid = { _onOpaqueTile: (tile: object) => void; _pruneTiles: () => void; _noPrune?: boolean };
  const added: L.Layer[] = [];
  const addLayer = L.Map.prototype.addLayer;
  vi.spyOn(L.Map.prototype, "addLayer").mockImplementation(function (this: L.Map, layer: L.Layer) {
    added.push(layer);
    return addLayer.call(this, layer);
  });
  const prune = vi.spyOn(L.GridLayer.prototype as unknown as Grid, "_pruneTiles");
  render(
    <Provider>
      <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en.map} markers={[{ kind: "camping", place: museum }]} />
    </Provider>,
  );
  const tiles = added.find((layer) => layer instanceof L.TileLayer) as unknown as Grid;
  expect(tiles).toBeTruthy();
  prune.mockClear();
  tiles._onOpaqueTile({});
  expect(prune).not.toHaveBeenCalled();
  await new Promise((frame) => requestAnimationFrame(frame));
  expect(prune).toHaveBeenCalled();
  // Once a frame, however many tiles faded in on it.
  prune.mockClear();
  tiles._onOpaqueTile({});
  tiles._onOpaqueTile({});
  await new Promise((frame) => requestAnimationFrame(frame));
  expect(prune).toHaveBeenCalledTimes(1);
  // Not during a zoom animation, when Leaflet keeps the old tiles on purpose (`_noPrune`).
  prune.mockClear();
  tiles._noPrune = true;
  tiles._onOpaqueTile({});
  await new Promise((frame) => requestAnimationFrame(frame));
  expect(prune).not.toHaveBeenCalled();
});

test("the map is told when its box changes size (the trip page's layout), and stops listening when it goes", () => {
  // jsdom has no ResizeObserver: this one hands its callback to the test.
  const observed: Element[] = [];
  let resized = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe(element: Element) {
        observed.push(element);
      }
      disconnect = disconnect;
    },
  );
  const invalidate = vi.spyOn(L.Map.prototype, "invalidateSize");
  const { unmount } = render(
    <Provider>
      <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en.map} markers={[{ kind: "camping", place: museum }]} />
    </Provider>,
  );
  expect(observed).toHaveLength(1);
  expect(observed[0]!.classList.contains("leaflet-container")).toBe(true);
  invalidate.mockClear();
  resized();
  expect(invalidate).toHaveBeenCalledTimes(1);
  // What is in sight stays where it is on the screen.
  expect(invalidate).toHaveBeenCalledWith({ pan: false });
  unmount();
  expect(disconnect).toHaveBeenCalled();
});

test("when its box gets lower (the trip's edit form opening beside it), the places that were in sight are brought back into sight, without zooming in; not while the view is held", () => {
  let resized = () => {};
  let made = 0;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
        made++;
      }
      observe() {}
      disconnect() {}
    },
  );
  // The map of jsdom has no size: here it is a wide screen's, then lower.
  let height = 600;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => 800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => height);
  const north = { name: "Groningen", lat: 53.2, lon: 6.56 };
  const south = { name: "Maastricht", lat: 50.85, lon: 5.69 };
  const far = { name: "Sydney", lat: -33.8568, lon: 151.2153 };
  const setView = vi.spyOn(L.Map.prototype, "setView");
  const shown = (holdView: boolean) => (
    <Provider>
      <LeafletMap
        tileUrl="http://tiles.test/{z}/{x}/{y}.png"
        messages={en.map}
        markers={[north, south, far].map((place) => ({ kind: "camping" as const, place }))}
        holdView={holdView}
      />
    </Provider>
  );
  const { rerender } = render(shown(false));
  const map = setView.mock.contexts[0] as L.Map;
  // Looking at the Netherlands, Sydney out of sight, both Dutch places just inside the bottom and top.
  const netherlands = () => map.fitBounds([[north.lat, north.lon], [south.lat, south.lon]], { padding: [32, 32], animate: false });
  netherlands();
  const zoom = map.getZoom();
  height = 300;
  resized();
  const bounds = map.getBounds();
  expect([north, south].map(({ lat, lon }) => bounds.contains([lat, lon]))).toEqual([true, true]);
  expect(bounds.contains([far.lat, far.lon])).toBe(false);
  expect(map.getZoom()).toBeLessThanOrEqual(zoom);
  // Made higher again, nothing that was in sight is out of sight: the map does not move.
  const fit = vi.spyOn(L.Map.prototype, "fitBounds");
  height = 600;
  resized();
  expect(fit).not.toHaveBeenCalled();
  // While the view is held (coordinates being typed), a lower box moves nothing either.
  rerender(shown(true));
  netherlands();
  fit.mockClear();
  height = 300;
  resized();
  expect(fit).not.toHaveBeenCalled();
  // One observer for the map, whatever changed around it.
  expect(made).toBe(1);
});

// A place found by search or typed coordinates, and one set by a click on the map. The map of jsdom
// has no size: here it is as big as a phone's, so what is in view is known.
describe("a new place on the map", () => {
  const amsterdam = { name: "Rijksmuseum", lat: 52.36, lon: 4.8852 };
  const berlin = { name: "Museumsinsel", lat: 52.5169, lon: 13.4019 };
  const sydney = { name: "Sydney", lat: -33.8568, lon: 151.2153 };
  /** Opens the picker's map without a place (Europe), and answers the map and a way to set a place. */
  function picker() {
    // A new point each time: Leaflet changes the one it gets.
    vi.spyOn(L.Map.prototype, "getSize").mockImplementation(() => L.point(390, 320));
    const created = vi.spyOn(L.Map.prototype, "setView");
    const map = (place: typeof amsterdam | null, zoomInOnNew: boolean, holdView = false) => (
      <Provider>
        <LeafletMap
          tileUrl="http://tiles.test/{z}/{x}/{y}.png"
          messages={en.map}
          markers={place ? [{ kind: "place", place }] : []}
          zoomInOnNew={zoomInOnNew}
          holdView={holdView}
        />
      </Provider>
    );
    const { rerender } = render(map(null, false));
    const leaflet = created.mock.contexts[0] as L.Map;
    created.mockClear();
    return {
      leaflet,
      moves: created,
      set: (place: typeof amsterdam, zoomInOnNew: boolean, holdView?: boolean) => rerender(map(place, zoomInOnNew, holdView)),
    };
  }
  const centre = (map: L.Map) => [map.getCenter().lat, map.getCenter().lng].map((degrees) => degrees.toFixed(4));

  test("found by search or coordinates while in view at a low zoom, the map zooms in to it", () => {
    const { leaflet, set } = picker();
    expect(leaflet.getZoom()).toBe(4);
    expect(leaflet.getBounds().contains([berlin.lat, berlin.lon])).toBe(true);
    set(berlin, true);
    expect(leaflet.getZoom()).toBe(13);
    expect(centre(leaflet)).toEqual(["52.5169", "13.4019"]);
    // The next one as well, from where the map is now (zoomed out by hand to show it).
    leaflet.setView([52.4, 9], 5, { animate: false });
    set(amsterdam, true);
    expect(leaflet.getZoom()).toBe(13);
    expect(centre(leaflet)).toEqual(["52.3600", "4.8852"]);
  });

  test("set by a click on the map, the map stays where it was", () => {
    const { leaflet, set } = picker();
    set(berlin, false);
    expect(leaflet.getZoom()).toBe(4);
    expect(centre(leaflet)).toEqual(["50.0000", "8.0000"]);
  });

  test("zoomed in further already, the map keeps its zoom: it stays put for a place in view and moves to one out of view", () => {
    const { leaflet, set } = picker();
    leaflet.setView([52.36, 4.89], 15, { animate: false });
    set(amsterdam, true);
    expect(leaflet.getZoom()).toBe(15);
    expect(centre(leaflet)).toEqual(["52.3600", "4.8900"]);
    set(sydney, true);
    expect(leaflet.getZoom()).toBe(15);
    expect(centre(leaflet)).toEqual(["-33.8568", "151.2153"]);
  });

  test("out of view, a place set by a click (a pasted spot elsewhere) is still brought into view", () => {
    const { leaflet, set } = picker();
    set(sydney, false);
    expect(leaflet.getBounds().contains([sydney.lat, sydney.lon])).toBe(true);
  });

  test("while the view is held (coordinates being typed) the marker follows, but the map moves once, to the last spot, when it is let go", () => {
    const { leaflet, moves, set } = picker();
    // "52.36, 4" first, in the North Sea; then "52.36, 4.8852".
    const typed = (lon: number) => ({ name: `52.36000, ${lon.toFixed(5)}`, lat: 52.36, lon });
    set(typed(4), true, true);
    set(typed(4.8852), true, true);
    expect(document.querySelector('.leaflet-marker-icon[title="52.36000, 4.88520"]')).not.toBeNull();
    expect(leaflet.getZoom()).toBe(4);
    expect(moves).not.toHaveBeenCalled();
    set(typed(4.8852), true, false);
    expect(moves).toHaveBeenCalledTimes(1);
    expect(leaflet.getZoom()).toBe(13);
    expect(centre(leaflet)).toEqual(["52.3600", "4.8852"]);
  });

  test("while the view is held, a spot out of view does not move the map either", () => {
    const { leaflet, set } = picker();
    set(sydney, true, true);
    expect(centre(leaflet)).toEqual(["50.0000", "8.0000"]);
    set(sydney, true, false);
    expect(centre(leaflet)).toEqual(["-33.8568", "151.2153"]);
  });
});

test("popups lie in a layer above the map's own buttons, which moves with the map", async () => {
  // The map of jsdom has no size, and Leaflet pans only within it.
  vi.spyOn(L.Map.prototype, "getSize").mockImplementation(() => L.point(390, 320));
  const setView = vi.spyOn(L.Map.prototype, "setView");
  const { container } = render(
    <Provider>
      <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en.map} markers={[{ kind: "place", place: museum }]} wholeTrip />
    </Provider>,
  );
  fireEvent.click(container.querySelector(".leaflet-marker-icon")!);
  const popup = await waitFor(() => container.querySelector(".leaflet-popup") as HTMLElement);
  const tiles = container.querySelector(".leaflet-tile-pane")!.parentElement!;
  const layer = popup.parentElement!.parentElement!;
  expect(layer).not.toBe(tiles);
  const wholeTrip = [...container.querySelectorAll("button")].find((button) => button.textContent === en.map.wholeTrip)!;
  expect(getComputedStyle(wholeTrip).zIndex).toBe("1001");
  expect(Number(layer.style.zIndex)).toBeGreaterThan(1001);
  const leaflet = setView.mock.contexts[0] as L.Map;
  leaflet.panBy([30, 40], { animate: false });
  expect(L.DomUtil.getPosition(tiles)).toEqual(L.point(-30, -40));
  expect(L.DomUtil.getPosition(layer)).toEqual(L.point(-30, -40));
});

test("a marker chosen elsewhere on the page (selected) is shown with its popup open and its map scrolled into view; choosing it again does it again", async () => {
  const scrolled = vi.fn();
  Element.prototype.scrollIntoView = scrolled;
  const view = vi.spyOn(L.Map.prototype, "setView");
  const berk = { kind: "camping" as const, place: { name: "De Berk", lat: 52.36, lon: 4.8852 }, href: "/trips/7/stays/3" };
  const thuis = { kind: "home" as const, place: { name: "Thuis", lat: 52.09, lon: 5.12 } };
  const map = (selected?: number) => (
    <Provider>
      <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en.map} markers={[thuis, { ...berk, selected }]} />
    </Provider>
  );
  const { container, rerender } = render(map());
  expect(container.querySelector(".leaflet-popup-content")).toBeNull();
  view.mockClear();
  rerender(map(1));
  const popup = await waitFor(() => container.querySelector(".leaflet-popup-content") as HTMLElement);
  expect(within(popup).getByRole("link", { name: "De Berk" }).getAttribute("href")).toBe("/trips/7/stays/3");
  expect(view.mock.calls.at(-1)![0]).toEqual(L.latLng(52.36, 4.8852));
  expect(scrolled).toHaveBeenCalledWith({ block: "nearest" });
  expect(scrolled.mock.contexts.at(-1)).toBe(container.querySelector(".leaflet-container"));
  // Closed, and chosen once more.
  fireEvent.click(container.querySelector(".leaflet-popup-close-button")!);
  await waitFor(() => expect(container.querySelector(".leaflet-popup-content")).toBeNull());
  rerender(map(2));
  await waitFor(() => expect(container.querySelector(".leaflet-popup-content")).not.toBeNull());
  expect(scrolled).toHaveBeenCalledTimes(2);
});

test("a chosen marker that is dropped somewhere else does not move the map again, until it is chosen again", async () => {
  // The map of jsdom has no size: here it is as big as a phone's, so what is in view is known.
  vi.spyOn(L.Map.prototype, "getSize").mockImplementation(() => L.point(390, 320));
  const scrolled = vi.fn();
  Element.prototype.scrollIntoView = scrolled;
  const map = (lat: number, selected: number) => (
    <Provider>
      <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en.map} markers={[{ kind: "poi-museum", place: { ...museum, lat }, href: "/trips/7/pois/3", selected }]} />
    </Provider>
  );
  const { container, rerender } = render(map(52.36, 1));
  await waitFor(() => expect(container.querySelector(".leaflet-popup-content")).not.toBeNull());
  expect(scrolled).toHaveBeenCalledTimes(1);
  const view = vi.spyOn(L.Map.prototype, "setView");
  rerender(map(52.3601, 1));
  expect(scrolled).toHaveBeenCalledTimes(1);
  expect(view).not.toHaveBeenCalled();
  rerender(map(52.3601, 2));
  expect(scrolled).toHaveBeenCalledTimes(2);
  expect(view.mock.calls.at(-1)![0]).toEqual(L.latLng(52.3601, 4.8852));
});

describe("a crossing on the map", () => {
  const kiel = { name: "Kiel", lat: 54.3233, lon: 10.1394 };
  const goteborg = { name: "Göteborg", lat: 57.7089, lon: 11.9746 };
  const harbours = (selected?: number): PlaceMapProps["markers"] => [
    { kind: "departure", place: kiel, href: "/trips/7/crossings/3", details: { label: "Jul 4, 2026 18:45", notes: null, url: null }, selected },
    { kind: "arrival", place: goteborg, href: "/trips/7/crossings/3", details: { label: "Jul 5, 2026", notes: null, url: null }, selected },
  ];
  const map = (markers: PlaceMapProps["markers"], lines: PlaceMapProps["lines"] = []) => (
    <Provider theme="beach">
      <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en.map} markers={markers} lines={lines} crossings={[[kiel, goteborg]]} wholeTrip />
    </Provider>
  );

  test("both harbours have the ship, a shape no other marker has; the popup links to the crossing's page and shows the date, the known time and Google Maps", async () => {
    const { container } = render(map([...harbours(), { kind: "place", place: museum }]));
    const shapes = [...container.querySelectorAll(".leaflet-marker-icon path")].map((path) => path.getAttribute("d"));
    expect(shapes[0]).toBe(shapes[1]);
    expect(shapes[2]).not.toBe(shapes[0]);
    fireEvent.click(container.querySelector('.leaflet-marker-icon[title="Kiel"]')!);
    const popup = await waitFor(() => container.querySelector(".leaflet-popup-content") as HTMLElement);
    expect(popup.textContent).toBe("KielJul 4, 2026 18:45Open in Google MapsZoom to this place");
    expect(within(popup).getByRole("link", { name: "Kiel" }).getAttribute("href")).toBe("/trips/7/crossings/3");
  });

  test("a harbour's popup is in the language of the UI", async () => {
    const place = { osm: null, address: null, mapsQuery: null };
    const boat = { id: "3", from: { ...kiel, ...place }, to: { ...goteborg, ...place }, departureDate: "2026-07-04", departureTime: "18:45", arrivalDate: "2026-07-05", arrivalTime: null };
    const { container } = render(
      <Provider theme="beach">
        <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={nl.map} markers={crossingMarkers(boat, "nl")} wholeTrip />
      </Provider>,
    );
    fireEvent.click(container.querySelector('.leaflet-marker-icon[title="Kiel"]')!);
    const popup = await waitFor(() => container.querySelector(".leaflet-popup-content") as HTMLElement);
    expect(popup.textContent).toBe("Kiel4 jul 2026 18:45Openen in Google MapsZoom naar deze plaats");
  });

  test("the line between them is dashed, unlike a leg and the dots of a route, and cannot be selected", () => {
    const { container } = render(map(harbours(), [{ points: [museum, kiel], selected: false, onSelect: () => {} }]));
    const [line, ...others] = [...container.querySelectorAll("path[stroke-dasharray]")];
    expect(others).toEqual([]);
    expect(line!.classList.contains("leaflet-interactive")).toBe(false);
    expect(line!.getAttribute("stroke-dasharray")).not.toBe("1 10");
    expect(line!.getAttribute("stroke")).toMatch(/^var\(--chakra-colors-[a-z]+-\d+\)$/);
    expect(container.querySelectorAll("path.leaflet-interactive")).toHaveLength(1);
  });

  test("the way there and the way back between the same harbours are drawn in the same direction, so the dashes of one do not fill the gaps of the other", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => 700);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => 500);
    const { container } = render(
      <Provider>
        <LeafletMap tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en.map} markers={harbours()} crossings={[[kiel, goteborg], [goteborg, kiel]]} />
      </Provider>,
    );
    const [there, back] = [...container.querySelectorAll("path[stroke-dasharray]")].map((path) => path.getAttribute("d"));
    expect(there).toMatch(/^M\d+ \d+L\d+ \d+$/);
    expect(back).toBe(there);
  });

  test("a boat back to the harbour it left has two markers", () => {
    const complaints = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(map(harbours().map((marker) => ({ ...marker, place: kiel }))));
    expect(container.querySelectorAll(".leaflet-marker-icon")).toHaveLength(2);
    expect(complaints.mock.calls.map((call) => String(call[0])).filter((text) => text.includes("same key"))).toEqual([]);
  });

  test.each([["a wide screen's map", 700, 500], ["a phone's map", 356, 320]])("chosen elsewhere on the page, both harbours are in view on %s, with the departure's popup open; again when chosen again", async (_, width, height) => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => height);
    const setView = vi.spyOn(L.Map.prototype, "setView");
    const { container, rerender } = render(map(harbours()));
    const leaflet = setView.mock.contexts[0] as L.Map;
    const inView = () => [kiel, goteborg].map(({ lat, lon }) => leaflet.getBounds().contains([lat, lon]));
    for (const count of [1, 2]) {
      // Zoomed in on the arrival, the departure out of sight.
      leaflet.setView([goteborg.lat, goteborg.lon], 13, { animate: false });
      expect(inView()).toEqual([false, true]);
      rerender(map(harbours(count)));
      await waitFor(() => expect(container.querySelector(".leaflet-popup-content")?.textContent).toMatch(/^Kiel/));
      expect(inView()).toEqual([true, true]);
      expect(scrolled).toHaveBeenCalledTimes(count);
    }
  });
});
