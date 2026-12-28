import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../../../../locales/en.json";
import { Provider } from "../../../../../components/provider.tsx";
import { requestFromApi } from "../../../../../request-api.ts";
import { loadPage } from "../../../../../navigate.ts";
import NewCrossingPage from "./page.tsx";

vi.mock("../../../../../request-locale.ts", () => ({ requestLocale: async () => "en" }));
vi.mock("../../../../../request-api.ts", () => ({ requestFromApi: vi.fn() }));
vi.mock("../../../../../navigate.ts", () => ({ loadPage: vi.fn() }));
// The real map needs a browser that draws.
vi.mock("../../../../../components/place-map.tsx", () => ({ PlaceMap: () => <div>the map</div> }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const trip = { id: "7", name: "Zomer", role: "owner", startDate: "2026-07-04", endDate: "2026-07-18" };

/** The page at an address with `search`, with these answers of the API for the trip, its stays and its crossings. */
async function open({ trip: tripAnswer = { data: trip }, stays = { data: [] }, crossings = { data: [] } }: Record<string, unknown>, search: Record<string, string | string[] | undefined> = {}) {
  vi.mocked(requestFromApi).mockImplementation(async (path: string) => (path.endsWith("/stays") ? stays : path.endsWith("/crossings") ? crossings : tripAnswer) as never);
  render(<Provider>{await NewCrossingPage({ params: Promise.resolve({ id: "7" }), searchParams: Promise.resolve(search) })}</Provider>);
}

test("a new crossing departs when the journey's last crossing or stay ends", async () => {
  await open({
    stays: { data: [{ id: "3", arrivalDate: "2026-07-05", departureDate: "2026-07-09" }] },
    crossings: { data: [{ id: "4", departureDate: "2026-07-09", arrivalDate: "2026-07-10" }] },
  });
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("New crossing");
  expect(screen.getByRole("link", { name: "Zomer" }).getAttribute("href")).toBe("/trips/7?tab=stays");
  fireEvent.change(screen.getByLabelText("Coordinates"), { target: { value: "54.3233, 10.1394" } });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect((screen.getByLabelText("Departure date") as HTMLInputElement).value).toBe("2026-07-10");
  expect((screen.getByLabelText("Arrival date") as HTMLInputElement).value).toBe("2026-07-11");
});

const stays = { data: [{ id: "3", arrivalDate: "2026-07-06", departureDate: "2026-07-09" }] };
/** Goes to the second step and answers the dates it has. */
function dates() {
  fireEvent.change(screen.getByLabelText("Coordinates"), { target: { value: "54.3233, 10.1394" } });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  return ["Departure date", "Arrival date"].map((label) => (screen.getByLabelText(label) as HTMLInputElement).value);
}

test("opened from a gap of the timeline, the crossing departs on the gap's first day and arrives the day after, and cancelling opens the trip on its timeline", async () => {
  await open({ stays }, { arrival: "2026-07-04", departure: "2026-07-06" });
  expect(dates()).toEqual(["2026-07-04", "2026-07-05"]);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(loadPage).toHaveBeenLastCalledWith("/trips/7");
});

test("dates in the address that are not dates inside the trip are ignored: the usual dates, and cancelling opens the Stays tab", async () => {
  for (const search of [{ arrival: "2026-07-01", departure: "2026-07-05" }, { arrival: "2026-07-11", departure: "2026-07-11" }, { arrival: "soon", departure: "2026-07-14" }, { arrival: "2026-07-11" }, { arrival: ["2026-07-04", "2026-07-05"], departure: "2026-07-06" }]) {
    await open({ stays }, search);
    expect(dates()).toEqual(["2026-07-09", "2026-07-10"]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(loadPage).toHaveBeenLastCalledWith("/trips/7?tab=stays");
    cleanup();
  }
});

test("a reader, and someone who is not in the trip, get no form but why", async () => {
  await open({ trip: { data: { ...trip, role: "reader" } } });
  expect(screen.getByRole("alert").textContent).toBe(en.errors.forbidden);
  expect(screen.queryByRole("textbox")).toBeNull();
  cleanup();
  await open({ trip: { error: "not_found" }, stays: { error: "not_found" }, crossings: { error: "not_found" } });
  expect(screen.getByRole("alert").textContent).toBe(en.errors.not_found);
});

test("when the API is too slow while giving the stays or the crossings, the page says so instead of a form with the wrong dates", async () => {
  for (const part of ["stays", "crossings"]) {
    await open({ [part]: { error: "unavailable" } });
    expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
    expect(screen.queryByLabelText("Coordinates")).toBeNull();
    cleanup();
  }
});

test("a stay without dates does not change the dates a new crossing starts with", async () => {
  await open({ stays: { data: [...stays.data, { id: "9", arrivalDate: null, departureDate: null }] } });
  expect(dates()).toEqual(["2026-07-09", "2026-07-10"]);
});
