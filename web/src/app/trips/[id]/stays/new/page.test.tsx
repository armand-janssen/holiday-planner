import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../../../../locales/en.json";
import { Provider } from "../../../../../components/provider.tsx";
import { loadPage } from "../../../../../navigate.ts";
import { requestFromApi } from "../../../../../request-api.ts";
import NewStayPage from "./page.tsx";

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

/** The page, with the trip and these answers for its stays and its crossings, at an address with `search`. Answers the arrival date it starts with. */
async function open(stays: unknown, search: Record<string, string | string[] | undefined> = {}, crossings: unknown = { data: [] }) {
  vi.mocked(requestFromApi).mockImplementation(async (path: string) => (path.endsWith("/stays") ? stays : path.endsWith("/crossings") ? crossings : { data: trip }) as never);
  render(<Provider>{await NewStayPage({ params: Promise.resolve({ id: "7" }), searchParams: Promise.resolve(search) })}</Provider>);
  return (screen.getByLabelText("Arrival date") as HTMLInputElement).value;
}

const departure = () => (screen.getByLabelText("Departure date") as HTMLInputElement).value;
const stays = { data: [{ id: "3", arrivalDate: "2026-07-04", departureDate: "2026-07-09" }] };

test("a new stay arrives when the trip's last stay departs", async () => {
  expect(await open({ data: [{ id: "3", arrivalDate: "2026-07-04", departureDate: "2026-07-09" }] })).toBe("2026-07-09");
});

test("a new stay starts on the day the boat arrives that departs when it would start", async () => {
  expect(await open({ data: [] }, {}, { data: [{ id: "8", departureDate: "2026-07-04", arrivalDate: "2026-07-05" }] })).toBe("2026-07-05");
  expect(departure()).toBe("2026-07-06");
});

test("when the stays or the crossings cannot be fetched, the form is still there and the new stay arrives as if there were none", async () => {
  expect(await open(stays, {}, { error: "unknown" })).toBe("2026-07-09");
  cleanup();
  expect(await open({ error: "unknown" })).toBe("2026-07-04");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("when the API is too slow or fails while giving the stays or the crossings, the page says it is unavailable instead of a form with the wrong dates", async () => {
  for (const part of ["/stays", "/crossings"]) {
    vi.mocked(requestFromApi).mockImplementation(async (path: string) => (path.endsWith(part) ? { error: "unavailable" } : { data: path.endsWith("/7") ? trip : [] }) as never);
    render(<Provider>{await NewStayPage({ params: Promise.resolve({ id: "7" }), searchParams: Promise.resolve({}) })}</Provider>);
    expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
    expect(screen.getByRole("button", { name: en.unavailable.retry })).toBeTruthy();
    expect(screen.queryByLabelText("Arrival date")).toBeNull();
    cleanup();
  }
});

test("opened from a gap of the timeline, the form has the gap's dates and cancelling opens the trip on its timeline", async () => {
  expect(await open(stays, { arrival: "2026-07-11", departure: "2026-07-14" })).toBe("2026-07-11");
  expect(departure()).toBe("2026-07-14");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(loadPage).toHaveBeenCalledWith("/trips/7");
});

test("dates in the address that are not dates inside the trip are ignored: the usual dates, and cancelling opens the Stays tab", async () => {
  for (const search of [{ arrival: "2026-07-01", departure: "2026-07-05" }, { arrival: "2026-07-11", departure: "2026-07-11" }, { arrival: "soon", departure: "2026-07-14" }, { arrival: "2026-07-11" }]) {
    expect(await open(stays, search)).toBe("2026-07-09");
    expect(departure()).toBe("2026-07-10");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(loadPage).toHaveBeenLastCalledWith("/trips/7?tab=stays");
    cleanup();
  }
});

test("a stay without dates does not change the dates a new stay starts with", async () => {
  expect(await open({ data: [...stays.data, { id: "9", arrivalDate: null, departureDate: null }] })).toBe("2026-07-09");
  expect(departure()).toBe("2026-07-10");
  cleanup();
  expect(await open({ data: [{ id: "9", arrivalDate: null, departureDate: null }] })).toBe("2026-07-04");
});
