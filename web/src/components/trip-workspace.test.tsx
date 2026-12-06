import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Provider } from "./provider.tsx";
import { TripWorkspace } from "./trip-workspace.tsx";

// The page's address as Next gives it to the page: `?tab=` or none.
let address = new URLSearchParams();
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useSearchParams: () => address }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  address = new URLSearchParams();
});

const tabs = [
  { value: "timeline" as const, label: "Timeline", content: <p>the timeline</p> },
  { value: "route" as const, label: "Route", content: <p>route tool</p> },
  { value: "stays" as const, label: "Stays", content: <input aria-label="stay note" /> },
  { value: "pois" as const, label: "POIs", content: <p>the POIs</p> },
  { value: "sharing" as const, label: "Sharing", content: <p>the members</p> },
];

const page = (shown: typeof tabs) => (
  <Provider>
    <TripWorkspace tripId="7" map={<div role="region" aria-label="map" />} tabs={shown} label="Parts of the trip" />
  </Provider>
);

/** The page at an address with this tab, or with none. */
function show(inAddress?: (typeof tabs)[number]["value"], shown = tabs) {
  address = new URLSearchParams(inAddress ? { tab: inAddress } : {});
  return render(page(shown));
}

test("the map and a real tab list: one tab per part, the chosen one selected and its panel shown", () => {
  show("pois");
  expect(screen.getByRole("region", { name: "map" })).toBeTruthy();
  expect(screen.getByRole("tablist", { name: "Parts of the trip" })).toBeTruthy();
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Timeline", "Route", "Stays", "POIs", "Sharing"]);
  expect(screen.getByRole("tab", { name: "POIs" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("tabpanel").textContent).toBe("the POIs");
});

test("choosing a tab shows its panel and puts it in the address, which the first tab leaves without", async () => {
  const replace = vi.spyOn(window.history, "replaceState");
  show();
  fireEvent.click(screen.getByRole("tab", { name: "Sharing" }));
  await vi.waitFor(() => expect(screen.getByRole("tabpanel").textContent).toBe("the members"));
  expect(replace).toHaveBeenLastCalledWith(null, "", "/trips/7?tab=sharing");
  fireEvent.click(screen.getByRole("tab", { name: "Route" }));
  await vi.waitFor(() => expect(replace).toHaveBeenLastCalledWith(null, "", "/trips/7?tab=route"));
  fireEvent.click(screen.getByRole("tab", { name: "Timeline" }));
  await vi.waitFor(() => expect(replace).toHaveBeenLastCalledWith(null, "", "/trips/7"));
});

test("when the browser refuses to change the address (Safari, after 100 changes in a short time), the chosen tab is shown all the same", async () => {
  vi.spyOn(window.history, "replaceState").mockImplementation(() => {
    throw new DOMException("Attempt to use history.replaceState() more than 100 times per 10 seconds", "SecurityError");
  });
  show();
  fireEvent.click(screen.getByRole("tab", { name: "POIs" }));
  await vi.waitFor(() => expect(screen.getByRole("tabpanel").textContent).toBe("the POIs"));
});

// That the tab under the focus is then shown is checked in a browser: e2e/tests/trip-tabs.spec.ts.
test("the arrow keys move the focus between the tabs", async () => {
  show();
  // From the first tab, the one shown.
  const timeline = screen.getByRole("tab", { name: "Timeline" });
  act(() => timeline.focus());
  fireEvent.keyDown(timeline, { key: "ArrowRight" });
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Route" })));
  fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
  await vi.waitFor(() => expect(document.activeElement).toBe(timeline));
});

test("what was typed in a tab is still there after a visit to another tab", async () => {
  show("stays");
  fireEvent.change(screen.getByRole("textbox", { name: "stay note" }), { target: { value: "bring the tent" } });
  fireEvent.click(screen.getByRole("tab", { name: "POIs" }));
  await vi.waitFor(() => expect(screen.getByRole("tabpanel").textContent).toBe("the POIs"));
  fireEvent.click(screen.getByRole("tab", { name: "Stays" }));
  await vi.waitFor(() => expect(screen.getByRole("tab", { name: "Stays" }).getAttribute("aria-selected")).toBe("true"));
  expect((screen.getByRole("textbox", { name: "stay note" }) as HTMLInputElement).value).toBe("bring the tent");
});

test("the page without a tab in its address, or with one it does not have, shows the first tab", () => {
  show();
  expect(screen.getByRole("tabpanel").textContent).toBe("the timeline");
  cleanup();
  show("sharing", tabs.slice(0, 3));
  expect(screen.getByRole("tabpanel").textContent).toBe("the timeline");
});

test("when the address changes without a choice here (Back, Forward), the tab of the address is shown", async () => {
  const shown = show("stays");
  expect(screen.getByRole("tab", { name: "Stays" }).getAttribute("aria-selected")).toBe("true");
  address = new URLSearchParams();
  shown.rerender(page(tabs));
  await vi.waitFor(() => expect(screen.getByRole("tabpanel").textContent).toBe("the timeline"));
  address = new URLSearchParams({ tab: "pois" });
  shown.rerender(page(tabs));
  await vi.waitFor(() => expect(screen.getByRole("tabpanel").textContent).toBe("the POIs"));
});

test("a tab that is left out is absent, not an empty tab", () => {
  show("route", tabs.slice(0, 4));
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Timeline", "Route", "Stays", "POIs"]);
  expect(screen.queryByRole("tab", { name: "Sharing" })).toBeNull();
});
