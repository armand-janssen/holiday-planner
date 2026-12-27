import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import { Provider } from "../components/provider.tsx";
import { requestFromApi } from "../request-api.ts";
import { requestUser } from "../request-locale.ts";
import TripsPage from "./page.tsx";

vi.mock("../request-locale.ts", () => ({ requestLocale: async () => "en", requestUser: vi.fn() }));
vi.mock("../request-api.ts", () => ({ requestFromApi: vi.fn(async () => ({ data: [] })) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("when the API cannot say who the visitor is, the page says so and asks for no trips", async () => {
  vi.mocked(requestUser).mockResolvedValue("unavailable");
  render(<Provider>{await TripsPage({ searchParams: Promise.resolve({ all: "true" }) })}</Provider>);
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
  expect(requestFromApi).not.toHaveBeenCalled();
});

test("the trip list asks the API once, for the list, and nothing per trip: each trip's strip comes from that answer", async () => {
  const minutes = { "driving-car": 60, "cycling-regular": 60, "foot-walking": 60 };
  vi.mocked(requestUser).mockResolvedValue({ name: "Robin", isAdmin: false, language: "en", colorMode: null, theme: "default", isochroneMaxMinutes: minutes });
  const trip = (id: string, name: string, stays: { arrivalDate: string; departureDate: string }[]) =>
    ({ id, name, startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car", home: null, role: "owner", headerPhoto: false, stays, crossings: [] });
  vi.mocked(requestFromApi).mockResolvedValue({
    data: [
      trip("1", "Zomer", [{ arrivalDate: "2026-07-05", departureDate: "2026-07-08" }]),
      trip("2", "Herfst", [{ arrivalDate: "2026-07-04", departureDate: "2026-07-18" }]),
      trip("3", "Kerst", []),
    ],
  });
  render(<Provider>{await TripsPage({ searchParams: Promise.resolve({}) })}</Provider>);
  expect(screen.getAllByRole("img").map((strip) => strip.getAttribute("aria-label"))).toEqual([
    "1 stay, 3 of 14 nights planned",
    "1 stay, 14 of 14 nights planned",
    "0 stays, 0 of 14 nights planned",
  ]);
  expect(vi.mocked(requestFromApi).mock.calls).toEqual([["/trips"]]);
});

test("when the API is too slow or fails while giving the trips, the page says it is unavailable, with a way to try again", async () => {
  vi.mocked(requestUser).mockResolvedValue(null);
  vi.mocked(requestFromApi).mockResolvedValue({ error: "unavailable" });
  render(<Provider>{await TripsPage({ searchParams: Promise.resolve({}) })}</Provider>);
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
  expect(screen.getByRole("button", { name: en.unavailable.retry })).toBeTruthy();
  expect(screen.queryByText(en.errors.unknown)).toBeNull();
});
