import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { Provider } from "./provider.tsx";
import { TripRoute } from "./trip-route.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const home = { name: "Thuis", lat: 52.08, lon: 4.3 };
const berk = { name: "De Berk", lat: 52.36, lon: 4.8852 };
const parking = { name: "Parking Museumplein", lat: 52.3584, lon: 4.8811 };
const museum = { name: "Rijksmuseum", lat: 52.36, lon: 4.8852 };
const walk = { distanceMeters: 440, durationSeconds: 352, geometry: [{ lat: 52.3584, lon: 4.8811 }, { lat: 52.36, lon: 4.8852 }] };

function show(answer: () => Promise<Response>, places = [home, berk, parking, museum], messages = en, locale: "en" | "nl" = "en") {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  const onRoute = vi.fn();
  render(
    <Provider>
      <TripRoute places={places} messages={messages} locale={locale} onRoute={onRoute} />
    </Provider>,
  );
  return { fetchMock, onRoute };
}
const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;
const choose = (label: string, name: string) => {
  const field = select(label);
  fireEvent.change(field, { target: { value: [...field.options].find((option) => option.text === name)!.value } });
};
const calculate = (name = "Calculate route") => fireEvent.click(screen.getByRole("button", { name }));

test("the tool lists the places of the trip to go from and to, and the three modes; nothing is asked before the user does", () => {
  const { fetchMock, onRoute } = show(async () => Response.json(walk));
  // No heading of its own: the tool is in the Route tab, which names it (TripWorkspace).
  expect(screen.queryByRole("heading")).toBeNull();
  const names = ["Thuis", "De Berk", "Parking Museumplein", "Rijksmuseum"];
  expect([...select("From").options].map((option) => option.text)).toEqual(names);
  expect([...select("To").options].map((option) => option.text)).toEqual(names);
  expect([...select("Mode").options].map((option) => option.text)).toEqual(["By car", "By bike", "On foot"]);
  // From the first place to the second, until the user chooses.
  expect([select("From").selectedOptions[0]!.text, select("To").selectedOptions[0]!.text]).toEqual(["Thuis", "De Berk"]);
  expect(screen.getByText("No route calculated yet.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Calculate route" }).closest("form")!.getAttribute("method")).toBe("post");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(onRoute).not.toHaveBeenCalled();
});

test("calculating asks the API for the route between the chosen places for the chosen mode, shows its distance and travel time and hands over its line", async () => {
  const { fetchMock, onRoute } = show(async () => Response.json(walk));
  choose("From", "Parking Museumplein");
  choose("To", "Rijksmuseum");
  choose("Mode", "On foot");
  calculate();
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("0.4 km6 min"));
  expect(screen.queryByText("No route calculated yet.")).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0]!;
  expect([url, init!.method, new Headers(init!.headers).get("content-type")]).toEqual(["/api/routes/directions", "POST", "application/json"]);
  expect(JSON.parse(init!.body as string)).toEqual({ from: { lat: 52.3584, lon: 4.8811 }, to: { lat: 52.36, lon: 4.8852 }, profile: "foot-walking" });
  expect(onRoute).toHaveBeenLastCalledWith(walk.geometry);
});

test("another choice takes the route away: what is shown is always the route of what is chosen", async () => {
  const { onRoute } = show(async () => Response.json(walk));
  calculate();
  await waitFor(() => expect(screen.getByRole("status")).toBeTruthy());
  choose("Mode", "By bike");
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByText("No route calculated yet.")).toBeTruthy();
  expect(onRoute).toHaveBeenLastCalledWith(null);
});

test.each([
  [503, "routing_unavailable", en, "Routes are temporarily unavailable. Try again later."],
  [422, "no_route", en, "No route found between these places."],
  [503, "routing_unavailable", nl, "Routes zijn tijdelijk niet beschikbaar. Probeer het later opnieuw."],
  [422, "no_route", nl, "Geen route gevonden tussen deze plaatsen."],
  [401, "not_authenticated", en, "Your session has ended. Log in again."],
  [500, "something_new", en, "Something went wrong. Try again."],
])("when the API answers %i %s its message is shown in the UI's language, and no route is left", async (status, code, messages, text) => {
  const answers = [Response.json(walk), Response.json({ code }, { status })];
  const { onRoute } = show(async () => answers.shift()!, undefined, messages, messages === nl ? "nl" : "en");
  calculate(messages.route.calculate);
  await waitFor(() => expect(onRoute).toHaveBeenLastCalledWith(walk.geometry));
  // onRoute is called just before the button is enabled again; a click before that is ignored.
  await waitFor(() => expect((screen.getByRole("button", { name: messages.route.calculate }) as HTMLButtonElement).disabled).toBe(false));
  calculate(messages.route.calculate);
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(text));
  expect(screen.queryByRole("status")).toBeNull();
  expect(onRoute).toHaveBeenLastCalledWith(null);
});

test("when nothing answers, the general message is shown", async () => {
  show(() => Promise.reject(new Error("offline")));
  calculate();
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Something went wrong. Try again."));
});

test("in Dutch the tool has Dutch texts and numbers", async () => {
  show(async () => Response.json({ ...walk, distanceMeters: 171032, durationSeconds: 6841 }), undefined, nl, "nl");
  expect([...select("Vervoermiddel").options].map((option) => option.text)).toEqual(["Met de auto", "Met de fiets", "Te voet"]);
  expect(select("Van")).toBeTruthy();
  expect(select("Naar")).toBeTruthy();
  expect(screen.getByText("Nog geen route berekend.")).toBeTruthy();
  calculate("Route berekenen");
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("171,0 km1 uur 54 min"));
});

test("with fewer than two places there is nothing to choose: the tool says to add places", () => {
  show(async () => Response.json(walk), [home]);
  expect(screen.getByText("Add at least two places to calculate a route.")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
});

test("from a place to itself there is no route to calculate: the button is disabled and nothing is asked", () => {
  const { fetchMock } = show(async () => Response.json(walk));
  const button = () => screen.getByRole("button", { name: "Calculate route" }) as HTMLButtonElement;
  expect(button().disabled).toBe(false);
  choose("To", "Thuis");
  expect(button().disabled).toBe(true);
  calculate();
  expect(fetchMock).not.toHaveBeenCalled();
  choose("From", "De Berk");
  expect(button().disabled).toBe(false);
});

test("while a route is being calculated the choices cannot be changed and no second request starts; afterwards they can again", async () => {
  let answer: (response: Response) => void = () => {};
  const { fetchMock } = show(() => new Promise<Response>((resolve) => (answer = resolve)));
  const fields = () => ["From", "To", "Mode"].map((label) => select(label).disabled);
  // The one button of the tool: while it is busy it shows a spinner in place of its text.
  const button = () => screen.getByRole("button") as HTMLButtonElement;
  expect(fields()).toEqual([false, false, false]);
  calculate();
  await waitFor(() => expect(fields()).toEqual([true, true, true]));
  expect(button().disabled).toBe(true);
  fireEvent.click(button());
  fireEvent.submit(button().closest("form")!);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  answer(Response.json(walk));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("0.4 km6 min"));
  expect(fields()).toEqual([false, false, false]);
  expect(button().disabled).toBe(false);
});

test("with fewer than two places the editor is told to add one, and a reader, who cannot, gets a neutral line", () => {
  show(async () => Response.json(walk), [home]);
  expect(screen.getByText(en.route.empty)).toBeTruthy();
  cleanup();
  render(
    <Provider>
      <TripRoute places={[home]} messages={en} locale="en" onRoute={vi.fn()} readOnly />
    </Provider>,
  );
  expect(screen.getByText(en.route.emptyReadOnly)).toBeTruthy();
  expect(screen.queryByText(en.route.empty)).toBeNull();
});

/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");

test("the tool is a section card; a route's distance and travel time are chips, too few places the shared empty state", async () => {
  show(async () => Response.json(walk));
  expect(block(screen.getByRole("button", { name: "Calculate route" }).closest("section")!)).toBe("section-card");
  calculate();
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("0.4 km6 min"));
  expect([block(screen.getByText("0.4 km")), block(screen.getByText("6 min"))]).toEqual(["chip", "chip"]);
  cleanup();
  show(async () => Response.json(walk), [home]);
  expect(block(screen.getByText(en.route.empty))).toBe("empty");
});
