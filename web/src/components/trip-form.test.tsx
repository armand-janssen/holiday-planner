import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Trip } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { loadPage } from "../navigate.ts";
import { clearTypedBeforeReady, typedBeforeReady } from "../test/typed-before-ready.tsx";
import { Provider } from "./provider.tsx";
import { TripForm } from "./trip-form.tsx";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));

afterEach(() => {
  window.history.replaceState(null, "", "/");
  clearTypedBeforeReady();
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const summer: Trip = { id: "7", name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "caravan", home: null };

function open(trip?: Trip, answer: () => Promise<Response> = async () => Response.json(summer), messages = en) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <TripForm trip={trip} messages={messages.trips} errors={messages.errors} />
    </Provider>,
  );
  return fetchMock;
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const fill = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const sent = (fetchMock: ReturnType<typeof open>) => {
  const [url, init] = fetchMock.mock.calls[0];
  return {
    url,
    method: init?.method,
    contentType: new Headers(init?.headers).get("content-type"),
    body: JSON.parse(String(init?.body)),
  };
};
/** The message that belongs to the field `label`, and whether the field is marked as wrong. */
function messageAt(label: string) {
  const ids = (field(label).getAttribute("aria-describedby") ?? "").split(" ");
  const text = ids.map((id) => document.getElementById(id)?.textContent ?? "").join("");
  return { invalid: field(label).getAttribute("aria-invalid") === "true", text };
}
const refused = (field: string, reason: string) => async () =>
  Response.json({ code: "validation_failed", field, reason }, { status: 400 });

test("a new trip is sent to the API as JSON, and then the trip's page opens", async () => {
  const fetchMock = open();
  fill("Name", `<b>Zomer & "zo"</b> 🚐`);
  fill("Start date", "2026-07-04");
  fill("End date", "2026-07-18");
  fill("Travel mode", "camper");
  fireEvent.click(screen.getByRole("button", { name: "Create trip" }));
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7"));
  expect(sent(fetchMock)).toEqual({
    url: "/api/trips",
    method: "POST",
    contentType: "application/json",
    body: { name: `<b>Zomer & "zo"</b> 🚐`, startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "camper" },
  });
});

test("the travel modes are offered by their translated names, car first", () => {
  open();
  expect(field("Travel mode").value).toBe("car");
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Car", "Caravan", "Camper"]);
  cleanup();
  open(undefined, undefined, nl);
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Auto", "Caravan", "Camper"]);
});

test("an existing trip is shown as it is and saved as a change of that trip, which opens on the tab that was open", async () => {
  window.history.replaceState(null, "", "/trips/7?tab=sharing");
  const fetchMock = open(summer);
  expect(["Name", "Start date", "End date", "Travel mode"].map((label) => field(label).value)).toEqual([
    "Zomer",
    "2026-07-04",
    "2026-07-18",
    "caravan",
  ]);
  fill("End date", "2026-07-25");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/trips/7?tab=sharing"));
  expect(sent(fetchMock)).toMatchObject({
    url: "/api/trips/7",
    method: "PUT",
    body: { name: "Zomer", startDate: "2026-07-04", endDate: "2026-07-25", travelMode: "caravan" },
  });
});

test.each([
  ["name", "too_long", "Name", "Enter a name of 1 to 100 characters."],
  ["startDate", "required", "Start date", "Enter a start date."],
  ["endDate", "invalid", "End date", "Enter an end date."],
  ["endDate", "before_start", "End date", "The end date cannot be before the start date."],
  ["travelMode", "invalid", "Travel mode", "Choose a travel mode."],
])("a refused %s (%s) shows its message at the field and stays on the page", async (name, reason, label, text) => {
  open(undefined, refused(name, reason));
  fireEvent.click(screen.getByRole("button", { name: "Create trip" }));
  await waitFor(() => expect(messageAt(label)).toEqual({ invalid: true, text }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(loadPage).not.toHaveBeenCalled();
  expect((screen.getByRole("button", { name: "Create trip" }) as HTMLButtonElement).disabled).toBe(false);
});

test("any other failure shows the general message", async () => {
  open(summer, async () => Response.json({ code: "not_found" }, { status: 404 }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toBe("This page does not exist.");
  cleanup();
  open(summer, () => Promise.reject(new TypeError("fetch failed")));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
  expect(loadPage).not.toHaveBeenCalled();
});

test("choosing a start date moves an empty or earlier end date to it, and the end offers no earlier day", () => {
  open();
  fill("Start date", "2026-12-28");
  expect(field("End date").value).toBe("2026-12-28");
  expect(field("End date").min).toBe("2026-12-28");
  fill("Start date", "2027-01-02");
  expect(field("End date").value).toBe("2027-01-02");
  expect(field("End date").min).toBe("2027-01-02");
});

test("an end date later than the new start date is left alone, also when the trip is changed", () => {
  open(summer);
  expect(field("End date").min).toBe("2026-07-04");
  fill("Start date", "2026-07-10");
  expect(field("End date").value).toBe("2026-07-18");
  expect(field("End date").min).toBe("2026-07-10");
});

test("an end date typed before the start date still goes to the API, which says why", async () => {
  const fetchMock = open(undefined, refused("endDate", "before_start"));
  fill("Start date", "2026-07-04");
  fill("End date", "2026-07-01");
  fireEvent.click(screen.getByRole("button", { name: "Create trip" }));
  await waitFor(() => expect(messageAt("End date")).toEqual({ invalid: true, text: "The end date cannot be before the start date." }));
  expect(sent(fetchMock).body).toMatchObject({ startDate: "2026-07-04", endDate: "2026-07-01" });
});

test("dates typed before the page was ready are kept, and a start date typed then moves the end date", async () => {
  const newTrip = <Provider><TripForm messages={en.trips} errors={en.errors} /></Provider>;
  await typedBeforeReady(newTrip, { "Start date": "2026-12-28", "End date": "2027-01-05" });
  expect([field("Start date").value, field("End date").value, field("End date").min]).toEqual(["2026-12-28", "2027-01-05", "2026-12-28"]);
  await typedBeforeReady(newTrip, { "Start date": "2026-12-28" });
  expect([field("End date").value, field("End date").min]).toEqual(["2026-12-28", "2026-12-28"]);
});
