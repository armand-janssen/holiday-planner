import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { Provider } from "./provider.tsx";
import { StayReachability } from "./stay-reachability.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const berk = { name: "De Berk", lat: 52.36, lon: 4.8852 };
const area = [[{ lat: 52.36, lon: 4.8 }, { lat: 52.4, lon: 4.9 }, { lat: 52.3, lon: 4.9 }, { lat: 52.36, lon: 4.8 }]];
const maxima = { "driving-car": 60, "cycling-regular": 30, "foot-walking": 15 };

function show(answer: () => Promise<Response>, messages = en) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  const onArea = vi.fn();
  render(
    <Provider>
      <StayReachability place={berk} maxMinutes={maxima} messages={messages} onArea={onArea} />
    </Provider>,
  );
  return { fetchMock, onArea };
}
const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;
const options = (label: string) => [...select(label).options].map((option) => option.text);
const choose = (label: string, name: string) => {
  const field = select(label);
  fireEvent.change(field, { target: { value: [...field.options].find((option) => option.text === name)!.value } });
};
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

test("the tool offers the three modes and, per mode, 5 minutes up to its most in steps of 5; nothing is asked before the user does", () => {
  const { fetchMock, onArea } = show(async () => Response.json({ area }));
  expect(screen.getByRole("heading", { name: "Reachability" })).toBeTruthy();
  expect(options("Travel mode for the area")).toEqual(["By car", "By bike", "On foot"]);
  expect(options("Minutes")).toEqual(["5", "10", "15", "20", "25", "30", "35", "40", "45", "50", "55", "60"].map((minutes) => `${minutes} min`));
  choose("Travel mode for the area", "By bike");
  expect(options("Minutes")).toHaveLength(6);
  choose("Travel mode for the area", "On foot");
  expect(options("Minutes")).toEqual(["5 min", "10 min", "15 min"]);
  expect(screen.getByText("No area shown.")).toBeTruthy();
  expect(button("Show area").closest("form")!.getAttribute("method")).toBe("post");
  expect(button("Hide area").disabled).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(onArea).not.toHaveBeenCalledWith(expect.anything());
});

test("a mode with a lower most takes the minutes down to it", () => {
  show(async () => Response.json({ area }));
  choose("Minutes", "45 min");
  choose("Travel mode for the area", "On foot");
  expect(select("Minutes").selectedOptions[0]!.text).toBe("15 min");
});

test("showing asks the API for the area around the stay for the chosen mode and minutes, says what is shown and hands the area to the map", async () => {
  const { fetchMock, onArea } = show(async () => Response.json({ area }));
  choose("Travel mode for the area", "By bike");
  choose("Minutes", "20 min");
  click("Show area");
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Reachable area: By bike, within 20 min"));
  const [url, init] = fetchMock.mock.calls[0]!;
  expect([url, init!.method, new Headers(init!.headers).get("content-type")]).toEqual(["/api/routes/isochrone", "POST", "application/json"]);
  expect(JSON.parse(init!.body as string)).toEqual({ location: { lat: 52.36, lon: 4.8852 }, profile: "cycling-regular", minutes: 20 });
  expect(onArea).toHaveBeenLastCalledWith(area);
  expect(button("Hide area").disabled).toBe(false);
});

test("hiding takes the area off the map again, and so does another choice", async () => {
  const { onArea } = show(async () => Response.json({ area }));
  click("Show area");
  await waitFor(() => expect(onArea).toHaveBeenLastCalledWith(area));
  // onArea is called just before the button is enabled again; a click before that is ignored.
  await waitFor(() => expect(button("Hide area").disabled).toBe(false));
  click("Hide area");
  expect(onArea).toHaveBeenLastCalledWith(null);
  expect(screen.getByText("No area shown.")).toBeTruthy();
  expect(button("Hide area").disabled).toBe(true);
  click("Show area");
  await waitFor(() => expect(onArea).toHaveBeenLastCalledWith(area));
  await waitFor(() => expect(select("Minutes").disabled).toBe(false));
  choose("Minutes", "10 min");
  expect(onArea).toHaveBeenLastCalledWith(null);
  expect(screen.queryByRole("status")).toBeNull();
});

test.each([
  [503, "routing_unavailable", en, "Routes are temporarily unavailable. Try again later."],
  [422, "no_route", en, "No area can be calculated from this stay."],
  [503, "routing_unavailable", nl, "Routes zijn tijdelijk niet beschikbaar. Probeer het later opnieuw."],
  [422, "no_route", nl, "Vanaf dit verblijf kan geen gebied worden berekend."],
  [401, "not_authenticated", en, "Your session has ended. Log in again."],
  [500, "something_new", en, "Something went wrong. Try again."],
])("when the API answers %i %s its message is shown in the UI's language, and no area is left", async (status, code, messages, text) => {
  const answers = [Response.json({ area }), Response.json({ code }, { status })];
  const { onArea } = show(async () => answers.shift()!, messages);
  click(messages.reachability.show);
  await waitFor(() => expect(onArea).toHaveBeenLastCalledWith(area));
  await waitFor(() => expect(button(messages.reachability.show).disabled).toBe(false));
  click(messages.reachability.show);
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(text));
  expect(onArea).toHaveBeenLastCalledWith(null);
});

test("when nothing answers, the general message is shown", async () => {
  show(() => Promise.reject(new Error("offline")));
  click("Show area");
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Something went wrong. Try again."));
});

test("while an area is being asked for the choices cannot be changed and no second request starts", async () => {
  let answer: (response: Response) => void = () => {};
  const { fetchMock } = show(() => new Promise<Response>((resolve) => (answer = resolve)));
  click("Show area");
  await waitFor(() => expect([select("Travel mode for the area").disabled, select("Minutes").disabled]).toEqual([true, true]));
  fireEvent.submit(select("Minutes").closest("form")!);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  answer(Response.json({ area }));
  await waitFor(() => expect(screen.getByRole("status")).toBeTruthy());
  expect([select("Travel mode for the area").disabled, select("Minutes").disabled]).toEqual([false, false]);
});

test("in Dutch the tool has Dutch texts", () => {
  show(async () => Response.json({ area }), nl);
  expect(screen.getByRole("heading", { name: "Bereikbaarheid" })).toBeTruthy();
  expect(options("Vervoermiddel voor het gebied")).toEqual(["Met de auto", "Met de fiets", "Te voet"]);
  expect(select("Minuten")).toBeTruthy();
  expect(screen.getByText("Geen gebied getoond.")).toBeTruthy();
  expect(button("Gebied tonen")).toBeTruthy();
});

test("the tool is a section card named by its title, with the section's icon, and without rows", () => {
  show(async () => Response.json({ area }));
  const card = screen.getByRole("region", { name: en.reachability.title });
  expect(card.dataset.block).toBe("section-card");
  expect(card.querySelector("h2 svg")).toBeTruthy();
  expect(card.querySelector('[data-block="row"]')).toBeNull();
});
