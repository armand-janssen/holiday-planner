import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Crossing } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { loadPage } from "../navigate.ts";
import { CrossingForm } from "./crossing-form.tsx";
import { Provider } from "./provider.tsx";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));
// The real map needs a browser that draws.
vi.mock("./place-map.tsx", () => ({ PlaceMap: () => <div>the map</div> }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const trip = { startDate: "2026-07-04", endDate: "2026-07-18" };

function open({ answer = async () => Response.json({}), messages = en, ...props }: { answer?: () => Promise<Response>; messages?: typeof en } & Partial<Parameters<typeof CrossingForm>[0]> = {}) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <CrossingForm tripId="7" trip={trip} stays={[]} crossings={[]} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={messages} locale="en" {...props} />
    </Provider>,
  );
  return fetchMock;
}
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const fill = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const step = () => screen.getByRole("heading", { level: 2 }).textContent;
const place = (coordinates: string, name: string) => {
  fill("Coordinates", coordinates);
  fill("Name", name);
};
/** Fills in the first step and goes to the second. */
const toSecondStep = () => {
  place("54.3233, 10.1394", "Kiel");
  fill("Address", "Kai 1");
  click("Next");
};
const messageAt = (label: string) => (field(label).getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join("");

test("a new crossing takes two steps and is saved once, with both harbours, the dates and the times; then the Stays tab opens", async () => {
  const fetchMock = open();
  expect(step()).toBe("Departure harbour");
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Next", "Cancel"]);
  expect(screen.queryByLabelText("Departure date")).toBeNull();
  toSecondStep();
  expect(step()).toBe("Arrival harbour");
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Save", "Back", "Cancel"]);
  expect(field("Name").value).toBe("");
  place("57.7089, 11.9746", "Göteborg");
  fill("Departure time", "18:45");
  expect(fetchMock).not.toHaveBeenCalled();
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledExactlyOnceWith("/trips/7?tab=stays"));
  const [url, init] = fetchMock.mock.calls[0]!;
  expect([url, init?.method]).toEqual(["/api/trips/7/crossings", "POST"]);
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  expect(JSON.parse(String(init?.body))).toEqual({
    from: { name: "Kiel", lat: 54.3233, lon: 10.1394, address: "Kai 1" },
    to: { name: "Göteborg", lat: 57.7089, lon: 11.9746, address: null },
    departureDate: "2026-07-04",
    arrivalDate: "2026-07-05",
    departureTime: "18:45",
    arrivalTime: "",
  });
});

test("without a departure harbour there is no next step; its message is at the coordinates", async () => {
  open();
  click("Next");
  expect(step()).toBe("Departure harbour");
  await waitFor(() => expect(messageAt("Coordinates")).toContain(en.errors.invalid_coordinates));
});

test("going back and forth keeps both harbours, the dates and the times as they were filled in, and moves the focus to the step", () => {
  open();
  expect(document.activeElement).toBe(document.body);
  toSecondStep();
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2 }));
  // Not a location yet: still kept.
  place("57.7", "Göteborg");
  fill("Departure date", "2026-07-08");
  fill("Arrival time", "09:15");
  click("Back");
  expect(step()).toBe("Departure harbour");
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2 }));
  expect([field("Coordinates").value, field("Name").value, field("Address").value]).toEqual(["54.3233, 10.1394", "Kiel", "Kai 1"]);
  fill("Name", "Kiel terminal");
  click("Next");
  expect([field("Coordinates").value, field("Name").value]).toEqual(["57.7", "Göteborg"]);
  expect([field("Departure date").value, field("Arrival date").value, field("Arrival time").value]).toEqual(["2026-07-08", "2026-07-09", "09:15"]);
  click("Back");
  expect(field("Name").value).toBe("Kiel terminal");
});

test("a search that led to no choice is not kept", () => {
  open();
  fill("Search by name or address", "kie");
  toSecondStep();
  expect(field("Search by name or address").value).toBe("");
  click("Back");
  expect(field("Search by name or address").value).toBe("");
});

test("cancelling in either step saves nothing and opens the Stays tab", () => {
  const fetchMock = open();
  click("Cancel");
  expect(loadPage).toHaveBeenLastCalledWith("/trips/7?tab=stays");
  toSecondStep();
  click("Cancel");
  expect(loadPage).toHaveBeenCalledTimes(2);
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  ["from.name", "invalid_characters", en.places.invalidName],
  ["from.address", "too_long", en.places.invalidAddress],
])("a refusal of %s opens the first step again with its message; the next step takes it away and still has what was filled in", async (refused, reason, message) => {
  open({ answer: async () => Response.json({ code: "validation_failed", field: refused, reason }, { status: 400 }) });
  toSecondStep();
  place("57.7089, 11.9746", "Göteborg");
  click("Save");
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(step()).toBe("Departure harbour");
  expect(field("Name").value).toBe("Kiel");
  click("Next");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(field("Name").value).toBe("Göteborg");
});

test("refused coordinates say so at the step of their harbour", async () => {
  for (const [side, heading] of [["from", "Departure harbour"], ["to", "Arrival harbour"]] as const) {
    open({ answer: async () => Response.json({ code: "invalid_coordinates", field: side }, { status: 400 }) });
    toSecondStep();
    place("57.7089, 11.9746", "Göteborg");
    click("Save");
    expect((await screen.findByRole("alert")).textContent).toBe(en.errors.invalid_coordinates);
    expect(step()).toBe(heading);
    cleanup();
  }
});

test.each([
  [{ code: "crossing_outside_trip" }, "crossing_outside_trip"],
  [{ code: "crossing_overlaps" }, "crossing_overlaps"],
  [{ code: "not_authenticated" }, "not_authenticated"],
  [{ code: "something_new" }, "unknown"],
] as const)("the refusal %o shows its message in the second step, in Dutch and English", async (refusal, key) => {
  for (const messages of [en, nl]) {
    open({ messages, answer: async () => Response.json(refusal, { status: 409 }) });
    fill(messages.places.coordinates, "54.3233, 10.1394");
    click(messages.crossings.next);
    fill(messages.places.coordinates, "57.7089, 11.9746");
    click(messages.places.save);
    expect((await screen.findByRole("alert")).textContent).toBe(messages.errors[key]);
    expect(step()).toBe(messages.crossings.to);
    expect(loadPage).not.toHaveBeenCalled();
    cleanup();
  }
});

test.each([
  ["to.name", "too_long", en.places.invalidName],
  ["to.address", "invalid_characters", en.places.invalidAddress],
])("a refused %s shows its message in the second step", async (refused, reason, message) => {
  open({ answer: async () => Response.json({ code: "validation_failed", field: refused, reason }, { status: 400 }) });
  toSecondStep();
  place("57.7089, 11.9746", "Göteborg");
  click("Save");
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(step()).toBe("Arrival harbour");
});

test.each([
  ["departureDate", "required", "Departure date", en.crossings.invalid.departureDate],
  ["arrivalDate", "invalid", "Arrival date", en.crossings.invalid.arrivalDate],
  ["arrivalDate", "before_departure", "Arrival date", en.crossings.invalid.arrivalBeforeDeparture],
  ["departureTime", "invalid", "Departure time", en.crossings.invalid.departureTime],
  ["arrivalTime", "invalid", "Arrival time", en.crossings.invalid.arrivalTime],
])("a refused %s (%s) shows its message at that field", async (refused, reason, label, message) => {
  open({ answer: async () => Response.json({ code: "validation_failed", field: refused, reason }, { status: 400 }) });
  toSecondStep();
  place("57.7089, 11.9746", "Göteborg");
  click("Save");
  await waitFor(() => expect(messageAt(label)).toContain(message));
  expect(field(label).getAttribute("aria-invalid")).toBe("true");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("an answer that never comes shows the general message, and the crossing can be saved again", async () => {
  open({
    answer: async () => {
      throw new TypeError("network down");
    },
  });
  toSecondStep();
  place("57.7089, 11.9746", "Göteborg");
  click("Save");
  expect((await screen.findByRole("alert")).textContent).toBe(en.errors.unknown);
  expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
});

test("a time that is only half filled in is not saved as no time: its message is at the field", async () => {
  const fetchMock = open();
  toSecondStep();
  place("57.7089, 11.9746", "Göteborg");
  // The browser gives such a field an empty value.
  Object.defineProperty(field("Arrival time"), "validity", { value: { badInput: true } });
  click("Save");
  await waitFor(() => expect(messageAt("Arrival time")).toContain(en.crossings.invalid.arrivalTime));
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a new crossing departs when the journey's last stay or crossing ends, and arrives the day after or on the trip's last day", () => {
  const dates = () => {
    toSecondStep();
    const shown = [field("Departure date").value, field("Arrival date").value];
    cleanup();
    return shown;
  };
  const stays = [{ arrivalDate: "2026-07-05", departureDate: "2026-07-09" }];
  open({ stays });
  expect(dates()).toEqual(["2026-07-09", "2026-07-10"]);
  open({ stays, crossings: [{ departureDate: "2026-07-17", arrivalDate: "2026-07-18" }] });
  expect(dates()).toEqual(["2026-07-18", "2026-07-18"]);
});

test("a new crossing for a gap departs on the gap's first day, not after the last step, and saving or cancelling goes back to where it was opened from", async () => {
  open({ stays: [{ arrivalDate: "2026-07-05", departureDate: "2026-07-09" }], departure: "2026-07-04", back: "/trips/7" });
  click("Cancel");
  expect(loadPage).toHaveBeenLastCalledWith("/trips/7");
  toSecondStep();
  expect([field("Departure date").value, field("Arrival date").value]).toEqual(["2026-07-04", "2026-07-05"]);
  click("Cancel");
  expect(loadPage).toHaveBeenCalledTimes(2);
  place("57.7089, 11.9746", "Göteborg");
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledTimes(3));
  expect(vi.mocked(loadPage).mock.calls).toEqual([["/trips/7"], ["/trips/7"], ["/trips/7"]]);
});

test("the date fields offer the trip's days, the arrival none before the departure, and a later departure moves the arrival", () => {
  open();
  toSecondStep();
  const limits = (label: string) => [field(label).min, field(label).max];
  expect(limits("Departure date")).toEqual(["2026-07-04", "2026-07-18"]);
  expect(limits("Arrival date")).toEqual(["2026-07-04", "2026-07-18"]);
  fill("Departure date", "2026-07-10");
  expect(field("Arrival date").value).toBe("2026-07-11");
  expect(limits("Arrival date")).toEqual(["2026-07-10", "2026-07-18"]);
  // The same day is allowed and is left alone.
  fill("Arrival date", "2026-07-10");
  fill("Departure date", "2026-07-09");
  expect(field("Arrival date").value).toBe("2026-07-10");
});

// Saved with more decimals than the coordinates field shows.
const boat: Crossing = {
  id: "3",
  from: { name: "Kiel", lat: 54.3233123, lon: 10.1394456, osm: { type: "W", id: 12 }, address: "Kai 1, Kiel", mapsQuery: "Kiel, Kai 1" },
  to: { name: "Göteborg", lat: 57.7089, lon: 11.9746, osm: { type: "N", id: 5 }, address: "Kade 2", mapsQuery: "Göteborg, Kade 2" },
  departureDate: "2026-07-05", arrivalDate: "2026-07-07", departureTime: "18:45", arrivalTime: null,
};
// What the form sends of it: everything but the id.
const asSaved = { ...boat, id: undefined };
const sent = (fetchMock: ReturnType<typeof open>) => JSON.parse(String(fetchMock.mock.calls.at(-1)![1]?.body));

test("a crossing that is changed starts with everything filled in, is saved as it was when nothing changes, and then opens its own page", async () => {
  const fetchMock = open({ crossing: boat });
  expect([field("Coordinates").value, field("Name").value, field("Address").value]).toEqual(["54.32331, 10.13945", "Kiel", "Kai 1, Kiel"]);
  click("Next");
  expect([field("Coordinates").value, field("Name").value, field("Address").value]).toEqual(["57.70890, 11.97460", "Göteborg", "Kade 2"]);
  expect(["Departure date", "Departure time", "Arrival date", "Arrival time"].map((label) => field(label).value)).toEqual(["2026-07-05", "18:45", "2026-07-07", ""]);
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledExactlyOnceWith("/trips/7/crossings/3"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect([fetchMock.mock.calls[0]![0], fetchMock.mock.calls[0]![1]?.method]).toEqual(["/api/trips/7/crossings/3", "PUT"]);
  expect(sent(fetchMock)).toEqual({ ...asSaved, arrivalTime: "" });
});

test("every field of a crossing can be changed: a time and an address emptied, an emptied name the coordinates, a moved harbour without what it was found as", async () => {
  const fetchMock = open({ crossing: boat });
  fill("Name", "");
  fill("Address", "");
  click("Next");
  place("59.9, 10.7", "Oslo");
  fill("Departure date", "2026-07-08");
  fill("Departure time", "");
  fill("Arrival date", "2026-07-10");
  fill("Arrival time", "09:15");
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledOnce());
  expect(sent(fetchMock)).toEqual({
    from: { ...boat.from, name: "54.32331, 10.13945", address: null },
    to: { name: "Oslo", lat: 59.9, lon: 10.7, address: null },
    departureDate: "2026-07-08", arrivalDate: "2026-07-10", departureTime: "", arrivalTime: "09:15",
  });
});

test("going back and forth in a change keeps what was changed, and a harbour that is put back on its spot is the saved one again", async () => {
  const fetchMock = open({ crossing: boat });
  fill("Coordinates", "59.9, 10.7");
  click("Next");
  fill("Name", "Göteborg terminal");
  click("Back");
  expect(field("Coordinates").value).toBe("59.9, 10.7");
  fill("Coordinates", "54.32331, 10.13945");
  click("Next");
  expect(field("Name").value).toBe("Göteborg terminal");
  click("Save");
  await waitFor(() => expect(loadPage).toHaveBeenCalledOnce());
  expect(sent(fetchMock)).toEqual({ ...asSaved, to: { ...boat.to, name: "Göteborg terminal" }, arrivalTime: "" });
});

test("cancelling a change in either step saves nothing and goes back to whoever opened the form", () => {
  const onCancel = vi.fn();
  const fetchMock = open({ crossing: boat, onCancel });
  click("Cancel");
  click("Next");
  click("Cancel");
  expect(onCancel).toHaveBeenCalledTimes(2);
  expect(loadPage).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a refused change shows its message at its step and stays in the form", async () => {
  for (const [refusal, message, heading] of [
    [{ code: "crossing_overlaps" }, en.errors.crossing_overlaps, "Arrival harbour"],
    [{ code: "not_found" }, en.errors.not_found, "Arrival harbour"],
    [{ code: "validation_failed", field: "from.name", reason: "invalid_characters" }, en.places.invalidName, "Departure harbour"],
  ] as const) {
    open({ crossing: boat, answer: async () => Response.json(refusal, { status: 400 }) });
    click("Next");
    fill("Departure date", "2026-07-06");
    click("Save");
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(step()).toBe(heading);
    expect(loadPage).not.toHaveBeenCalled();
    if (heading === "Departure harbour") click("Next");
    expect(field("Departure date").value).toBe("2026-07-06");
    cleanup();
  }
});
