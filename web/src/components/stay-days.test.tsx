import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Poi, Stay, WithDates } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { Provider } from "../test/poi-categories.tsx";
import { withOption } from "../test/with-option.ts";
import { StayDays } from "./stay-days.tsx";

const refresh = vi.hoisted(() => vi.fn());
// The app's router does not exist in the test environment.
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const berk: WithDates<Stay> = withOption({ id: "3", type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: null, address: null, mapsQuery: null }, arrivalDate: "2026-07-05", departureDate: "2026-07-07" });
// `$&` would be replaced by a careless text substitution.
const poi = (id: string, name: string, day: string | null = null, dayOrder: number | null = null): Poi => ({
  id,
  place: { name, lat: 52.3, lon: 4.9, osm: null, address: null, mapsQuery: null },
  category: "museum",
  url: null,
  notes: null,
  source: "search",
  stayId: "3",
  day,
  dayOrder,
});
const pois = [poi("9", "Museum $&", "2026-07-06", 2), poi("10", "Strand", null), poi("11", "Markt", "2026-07-06", 1), poi("12", "Kasteel", "2026-07-07", 4)];

function open(answer: () => Promise<Response> = async () => Response.json({}), messages = en, shown = pois) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <StayDays tripId="7" stay={berk} pois={shown} messages={messages} locale="en" />
    </Provider>,
  );
  return fetchMock;
}
const list = (name: string) => within(screen.getByRole("list", { name }));
// Each POI's text starts with its name.
const names = (name: string) => list(name).queryAllByRole("listitem").map((item) => item.textContent!.split("Day of")[0]);
const sent = (fetchMock: ReturnType<typeof open>) => fetchMock.mock.calls.map(([address, init]) => [address, init?.method, JSON.parse(String(init?.body))]);

test("each day of the stay, arrival and departure day included, lists its POIs in order; an empty day says so; POIs without a day are listed apart", () => {
  open();
  expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Jul 5, 2026", "Jul 6, 2026", "Jul 7, 2026", "Without a day"]);
  expect(screen.queryByRole("list", { name: "Jul 5, 2026" })).toBeNull();
  expect(screen.getAllByText("Nothing planned.")).toHaveLength(1);
  expect(names("Jul 6, 2026")).toEqual(["Markt", "Museum $&"]);
  expect(names("Jul 7, 2026")).toEqual(["Kasteel"]);
  expect(names("Without a day")).toEqual(["Strand"]);
  // No clock times and no travel times between the POIs of a day.
  expect(screen.queryByText(/min|km|:\d\d/)).toBeNull();
});

test("when every POI has a day, the list without a day says so", () => {
  open(undefined, en, [poi("11", "Markt", "2026-07-06", 1)]);
  expect(screen.getByText("Every POI of this stay has a day.")).toBeTruthy();
  expect(screen.queryByRole("list", { name: "Without a day" })).toBeNull();
});

test("a POI's day is chosen from the stay's days or no day; the choice is saved and the page fetched again", async () => {
  const fetchMock = open();
  const choice = screen.getByRole("combobox", { name: "Day of “Strand”" });
  expect(within(choice).getAllByRole("option").map((option) => option.textContent)).toEqual(["No day", "Jul 5, 2026", "Jul 6, 2026", "Jul 7, 2026"]);
  expect((choice as HTMLSelectElement).value).toBe("");
  expect((screen.getByRole("combobox", { name: "Day of “Museum $&”" }) as HTMLSelectElement).value).toBe("2026-07-06");
  fireEvent.change(choice, { target: { value: "2026-07-05" } });
  const markt = screen.getByRole("combobox", { name: "Day of “Markt”" }) as HTMLSelectElement;
  // The page is fetched again before React has enabled the choices again; a change before that is ignored.
  await waitFor(() => expect([refresh.mock.calls.length, markt.disabled]).toEqual([1, false]));
  fireEvent.change(markt, { target: { value: "" } });
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(sent(fetchMock)).toEqual([
    ["/api/trips/7/pois/10/day", "PUT", { day: "2026-07-05" }],
    ["/api/trips/7/pois/11/day", "PUT", { day: null }],
  ]);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("within a day a POI moves up or down: the day's full new order is saved; the first cannot go up nor the last down", async () => {
  const fetchMock = open();
  const up = (name: string) => screen.getByRole("button", { name: `Move “${name}” up` }) as HTMLButtonElement;
  const down = (name: string) => screen.getByRole("button", { name: `Move “${name}” down` }) as HTMLButtonElement;
  expect([up("Markt").disabled, down("Markt").disabled, up("Museum $&").disabled, down("Museum $&").disabled]).toEqual([true, false, false, true]);
  expect([up("Kasteel").disabled, down("Kasteel").disabled]).toEqual([true, true]);
  // Without a day there is no order.
  expect(screen.queryByRole("button", { name: "Move “Strand” up" })).toBeNull();
  fireEvent.click(up("Museum $&"));
  // The page is fetched again before React has enabled the moves again; a click before that is ignored.
  await waitFor(() => expect([refresh.mock.calls.length, down("Markt").disabled]).toEqual([1, false]));
  fireEvent.click(down("Markt"));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(sent(fetchMock)).toEqual([
    ["/api/trips/7/stays/3/days/2026-07-06", "PUT", { poiIds: ["9", "11"] }],
    ["/api/trips/7/stays/3/days/2026-07-06", "PUT", { poiIds: ["9", "11"] }],
  ]);
});

test("while a change is on its way, every choice and move is disabled and nothing else is sent", async () => {
  let answer: (response: Response) => void = () => {};
  const fetchMock = open(() => new Promise((resolve) => (answer = resolve)));
  fireEvent.change(screen.getByRole("combobox", { name: "Day of “Strand”" }), { target: { value: "2026-07-05" } });
  await waitFor(() => expect(screen.getAllByRole("combobox").every((choice) => (choice as HTMLSelectElement).disabled)).toBe(true));
  const moves = screen.getAllByRole("button") as HTMLButtonElement[];
  expect(moves.length).toBeGreaterThan(0);
  expect(moves.every((button) => button.disabled)).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Move “Museum $&” up" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Day of “Markt”" }), { target: { value: "" } });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  answer(Response.json({}));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("a refused or failed change says so, with why, and fetches nothing", async () => {
  open(async () => Response.json({ code: "validation_failed", field: "poiIds", reason: "invalid" }, { status: 400 }));
  fireEvent.click(screen.getByRole("button", { name: "Move “Museum $&” up" }));
  expect((await screen.findByRole("alert")).textContent).toBe(`The day planning was not changed. ${en.errors.unknown}`);
  cleanup();
  open(async () => Response.json({ code: "not_authenticated" }, { status: 401 }));
  fireEvent.change(screen.getByRole("combobox", { name: "Day of “Strand”" }), { target: { value: "2026-07-05" } });
  expect((await screen.findByRole("alert")).textContent).toBe(`The day planning was not changed. ${en.errors.not_authenticated}`);
  expect(refresh).not.toHaveBeenCalled();
});

test("in Dutch", () => {
  open(undefined, nl);
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Dagplanning");
  expect(screen.getByRole("combobox", { name: "Dag van “Strand”" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "“Markt” omlaag" }).textContent).toBe("Omlaag");
});

test("a reader sees the day plan in order, without a way to change it", () => {
  render(
    <Provider>
      <StayDays tripId="7" stay={berk} pois={pois} messages={en} locale="en" readOnly />
    </Provider>,
  );
  expect(names("Jul 6, 2026")).toEqual(["Markt", "Museum $&"]);
  expect(names(en.days.withoutDay)).toEqual(["Strand"]);
  expect(screen.queryAllByRole("button")).toEqual([]);
  expect(screen.queryAllByRole("combobox")).toEqual([]);
});

/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");

test("the day plan is a section card named by its title; each POI is the shared row with its category's icon first; an empty day is the shared empty state", () => {
  open();
  const card = screen.getByRole("region", { name: en.days.title });
  expect(card.dataset.block).toBe("section-card");
  expect(within(card).getByRole("heading", { level: 2 }).querySelector("svg")).toBeTruthy();
  for (const item of within(card).getAllByRole("listitem")) {
    expect(item.dataset.block).toBe("row");
    expect(item.firstElementChild!.querySelector("svg")).toBeTruthy();
  }
  expect(block(screen.getByText(en.days.emptyDay))).toBe("empty");
  cleanup();
  open(undefined, en, [poi("11", "Markt", "2026-07-06", 1)]);
  expect(block(screen.getByText(en.days.emptyWithoutDay))).toBe("empty");
});
