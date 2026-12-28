import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Crossing, ListedStay, Poi, Trip } from "@holiday-planner/shared";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import type { Locale } from "../messages.ts";
import type { PlaceMap } from "./place-map.tsx";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";
import { TripEditing, useTripEditing } from "./trip-editing.tsx";
import { TripLegs } from "./trip-legs.tsx";
import { TripPois } from "./trip-pois.tsx";
import { TripSelection } from "./trip-selection.tsx";
import { TripStays } from "./trip-stays.tsx";
import { TripPageStrip } from "./trip-strip.tsx";

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn() }) }));
// The real map needs a browser that draws. This one names its markers, and the ones chosen.
vi.mock("./place-map.tsx", () => ({
  PlaceMap: ({ markers }: Parameters<typeof PlaceMap>[0]) => (
    <p aria-label="map">{markers.map(({ place, selected }) => `${place.name}${selected !== undefined ? ` chosen ${selected}` : ""}`).join(", ")}</p>
  ),
}));

const fetchMock = vi.fn<typeof fetch>(() => new Promise(() => {}));
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

const place = (name: string, lat: number) => ({ name, lat, lon: 5, osm: null, address: null, mapsQuery: null });
const summer: Trip = { id: "7", name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-14", travelMode: "car", home: place("Thuis", 52) };
// The first stay, the crossing and the first POI have the same id: ids are per kind.
const stays: ListedStay[] = [
  withOption({ id: "3", type: "camping", place: place("De Berk", 53), arrivalDate: "2026-07-05", departureDate: "2026-07-07", picture: null }),
  withOption({ id: "4", type: "hotel", place: place("Hotel Maas", 51), arrivalDate: "2026-07-08", departureDate: "2026-07-12", picture: null }),
];
const crossings: Crossing[] = [{ id: "3", from: place("Kiel", 54), to: place("Oslo", 59), departureDate: "2026-07-04", arrivalDate: "2026-07-05", departureTime: null, arrivalTime: null }];
const poi = (id: string, name: string, stayId: string | null): Poi => ({ id, place: place(name, 50), category: "museum", url: null, notes: null, source: "search", stayId, day: null, dayOrder: null });
const pois = [poi("3", "Brug $&", "3"), poi("5", "Rijks", null)];

function EditMode() {
  const [, setEditing] = useTripEditing();
  return (
    <button type="button" onClick={() => setEditing(true)}>
      edit mode
    </button>
  );
}
/** The trip's page, as the page itself puts it together, open on this tab. */
async function open(tab: "stays" | "pois", { locale = "en" as Locale, theme = "default" as "default" | "beach", readOnly = false } = {}) {
  const messages = { en, nl }[locale];
  const props = { stays, readOnly, locale, showOnMap: messages.timeline.showOnMap, messages };
  render(
    <Provider theme={theme}>
      <TripSelection>
        <TripEditing>
          <EditMode />
          <TripPageStrip trip={summer} stays={stays} crossings={crossings} locale={locale} messages={messages} />
          <TripLegs
            {...props}
            trip={summer}
            crossings={crossings}
            pois={pois}
            tileUrl="http://tiles.test/{z}/{x}/{y}.png"
            tabs={[
              { value: "stays", label: "Stays", content: <TripStays tripId="7" {...props} /> },
              { value: "pois", label: "POIs", content: <TripPois tripId="7" pois={pois} {...props} /> },
            ]}
          />
        </TripEditing>
      </TripSelection>
    </Provider>,
  );
  return openTab({ stays: "Stays", pois: "POIs" }[tab]);
}
/** Opens this tab, and answers its panel: the one before it, with the timeline's buttons, is hidden a moment later. */
function openTab(name: string) {
  fireEvent.click(screen.getByRole("tab", { name }));
  return screen.findByRole("tabpanel", { name });
}
const press = (name: string, panel = document.body) => fireEvent.click(within(panel).getByRole("button", { name }));
const map = () => screen.getByLabelText("map").textContent;
const shownTab = () => screen.getByRole("tab", { selected: true }).textContent;

test("the button of a stay and of a POI chooses it on the map, once more when pressed again, one place at a time, and the open tab stays open; nothing is fetched", async () => {
  const staysTab = await open("stays");
  fetchMock.mockClear();
  press("Show on map: De Berk", staysTab);
  // Not the crossing or the POI with the same id.
  expect(map()).toBe("Thuis, De Berk chosen 1, Hotel Maas, Kiel, Oslo, Brug $&, Rijks");
  press("Show on map: De Berk", staysTab);
  expect(map()).toBe("Thuis, De Berk chosen 2, Hotel Maas, Kiel, Oslo, Brug $&, Rijks");
  expect(shownTab()).toBe("Stays");
  await openTab("POIs");
  press("Show on map: Brug $&");
  expect(map()).toBe("Thuis, De Berk, Hotel Maas, Kiel, Oslo, Brug $& chosen 3, Rijks");
  press("Show on map: Rijks");
  expect(map()).toBe("Thuis, De Berk, Hotel Maas, Kiel, Oslo, Brug $&, Rijks chosen 4");
  expect(shownTab()).toBe("POIs");
  // The strip still opens the timeline.
  press("De Berk, Jul 5, 2026 – Jul 7, 2026");
  expect(map()).toBe("Thuis, De Berk chosen 5, Hotel Maas, Kiel, Oslo, Brug $&, Rijks");
  expect(shownTab()).toBe("Timeline");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a POI shown before is not shown once more when the picker of home is cancelled", async () => {
  await open("pois");
  press("Show on map: Rijks");
  press("edit mode");
  press("Change home");
  press("Cancel");
  expect(map()).toBe("Thuis, De Berk, Hotel Maas, Kiel, Oslo, Brug $&, Rijks");
});

test.each([
  ["en", "Show on map"],
  ["nl", "Op de kaart tonen"],
] as const)("every row of both lists has the button before its link to Google Maps, an icon alone also in a theme that shows its texts, for a reader too (%s)", async (locale, text) => {
  for (const [tab, names] of [["stays", ["De Berk", "Hotel Maas"]], ["pois", ["Brug $&", "Rijks"]]] as const) {
    const panel = await open(tab, { locale, theme: "beach", readOnly: true });
    for (const name of names) {
      const button = within(panel).getByRole("button", { name: `${text}: ${name}` });
      expect(button.textContent).toBe("");
      expect(button.querySelector("svg")).toBeTruthy();
      expect(button.nextElementSibling!.getAttribute("aria-label")).toMatch(new RegExp("Google Maps: "));
    }
    cleanup();
  }
});

test("while selecting POIs the button shows the POI and does not select its row", async () => {
  await open("pois");
  press("Select");
  press("Show on map: Rijks");
  expect(map()).toContain("Rijks chosen 1");
  expect(screen.getByText("0 selected")).toBeTruthy();
});
