import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Trip } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { loadPage } from "../navigate.ts";
import { Provider } from "./provider.tsx";
import { TripActions } from "./trip-actions.tsx";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));
// The app's router does not exist in the test environment either.
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// `$&` would be replaced by a careless text substitution.
const name = `<b>Zomer & "zo"</b> $& 🚐`;
const summer: Trip = { id: "7", name, startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "caravan", home: null };

function open(answer: () => Promise<Response> = async () => new Response(null, { status: 204 }), messages = en, canDelete = true) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <TripActions trip={summer} canDelete={canDelete} messages={messages.trips} errors={messages.errors} />
    </Provider>,
  );
  return fetchMock;
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

// By name: in the default theme a row action is its icon alone (FR-74).
const buttons = () => screen.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);

test("deleting the trip is offered in edit mode only, outside the form", () => {
  open();
  expect(buttons()).toEqual(["Edit"]);
  click("Edit");
  expect(buttons()).toEqual(["Save", "Cancel", "Delete"]);
  expect(screen.getByRole("button", { name: "Delete" }).closest("form")).toBeNull();
  click("Cancel");
  expect(buttons()).toEqual(["Edit"]);
});

test("someone who may edit but not delete the trip (a writer) is not offered to delete it in edit mode either", () => {
  open(undefined, en, false);
  click("Edit");
  expect(buttons()).toEqual(["Save", "Cancel"]);
});

test("deleting asks first, naming the trip exactly as it was entered, in both languages", () => {
  const fetchMock = open();
  click("Edit");
  click("Delete");
  expect(screen.getByText(/^Delete the trip/).textContent).toBe(
    `Delete the trip “${name}”? Everything in it is deleted too. This cannot be undone.`,
  );
  expect(fetchMock).not.toHaveBeenCalled();
  // The shared confirm box.
  expect(screen.getByText(/^Delete the trip/).closest("[data-block]")?.getAttribute("data-block")).toBe("confirm");
  cleanup();
  open(undefined, nl);
  click("Bewerken");
  click("Verwijderen");
  expect(screen.getByText(/^De reis/).textContent).toBe(
    `De reis “${name}” verwijderen? Alles in de reis wordt ook verwijderd. Dit kan niet ongedaan worden gemaakt.`,
  );
});

test("after the confirmation the trip is deleted and the trip list opens", async () => {
  const fetchMock = open();
  click("Edit");
  click("Delete");
  click("Delete trip");
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/"));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/trips/7");
  expect(init?.method).toBe("DELETE");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
});

test("cancelling deletes nothing, takes the question away and keeps what was typed in the form", () => {
  const fetchMock = open();
  click("Edit");
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Herfst" } });
  click("Delete");
  // The question is all there is: one Cancel, and no Save.
  expect(buttons()).toEqual(["Delete trip", "Cancel"]);
  click("Cancel");
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Herfst");
  expect(screen.queryByText(/^Delete the trip/)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(loadPage).not.toHaveBeenCalled();
});

test("a delete that fails says so and stays on the page", async () => {
  open(async () => Response.json({ code: "internal_error" }, { status: 500 }));
  click("Edit");
  click("Delete");
  click("Delete trip");
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
  expect(loadPage).not.toHaveBeenCalled();
});

test("editing shows the trip in the form, and cancelling takes the form away", () => {
  open();
  expect(screen.queryByLabelText("Name")).toBeNull();
  click("Edit");
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(name);
  click("Cancel");
  expect(screen.queryByLabelText("Name")).toBeNull();
});

test("a saved trip leaves edit mode with the page's data fetched again, not by loading the page afresh: what is typed elsewhere on it stays", async () => {
  const fetchMock = open(async () => Response.json(summer));
  click("Edit");
  click("Save");
  await waitFor(() => expect(buttons()).toEqual(["Edit"]));
  expect(fetchMock.mock.calls[0]![0]).toBe("/api/trips/7");
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(loadPage).not.toHaveBeenCalled();
});
