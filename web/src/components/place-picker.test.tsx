import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MappedPlace, Place } from "@holiday-planner/shared";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import type { PlaceMap } from "./place-map.tsx";
import { PlacePicker, type PlaceDraft } from "./place-picker.tsx";
import { Provider } from "./provider.tsx";

// The real map needs a browser that draws. This one shows its markers as text and has one spot to click.
vi.mock("./place-map.tsx", () => ({
  PlaceMap: ({ markers, wholeTrip, zoomInOnNew, holdView, onClick }: Parameters<typeof PlaceMap>[0]) => (
    <div>
      {wholeTrip && <button type="button">whole trip</button>}
      {zoomInOnNew && <p>zooms in on a new marker</p>}
      {holdView && <p>holds the view</p>}
      <button type="button" onClick={() => onClick?.({ lat: 48.858370123, lon: 2.294481987 })}>
        a spot on the map
      </button>
      <ul>
        {markers.map(({ kind, place }) => (
          <li key={kind}>{`${kind} marker “${place.name}” at ${place.lat}, ${place.lon}`}</li>
        ))}
      </ul>
    </div>
  ),
}));

// Search and address lookup go to the API. Unless a test says otherwise it finds nothing.
let fetchMock: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>;
beforeEach(() => {
  fetchMock = vi.fn(async (url) => Response.json(url.startsWith("/api/geocode/search") ? [] : { name: null }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function open(initial?: Place & Partial<MappedPlace>, messages = en, locale: "en" | "nl" = "en", withAddress = false) {
  const onPick = vi.fn<(place: Place & Partial<MappedPlace>) => void>();
  // How the location was chosen comes with the place.
  const onSource = vi.fn<(source: string | undefined) => void>();
  const onCancel = vi.fn();
  render(
    <Provider>
      <PlacePicker tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={messages} locale={locale} initial={initial} withAddress={withAddress}
        onPick={(place, source) => {
          onPick(place);
          onSource(source);
        }}
        onCancel={onCancel}
      />
    </Provider>,
  );
  return { onPick, onSource, onCancel };
}
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const fill = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const markers = () => screen.queryAllByRole("listitem").map((item) => item.textContent);

test("pasted coordinates give a place that has its coordinates as its name", () => {
  const { onPick } = open();
  expect(markers()).toEqual([]);
  fill("Coordinates", "52.3600, 4.8852");
  expect(field("Name").value).toBe("52.36000, 4.88520");
  expect(markers()).toEqual(["place marker “52.36000, 4.88520” at 52.36, 4.8852"]);
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "52.36000, 4.88520", lat: 52.36, lon: 4.8852 });
});

test("a click on the map gives a place there, with its coordinates as its name", () => {
  const { onPick } = open();
  click("a spot on the map");
  expect(field("Coordinates").value).toBe("48.85837, 2.29448");
  expect(field("Name").value).toBe("48.85837, 2.29448");
  expect(markers()).toEqual(["place marker “48.85837, 2.29448” at 48.85837, 2.29448"]);
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "48.85837, 2.29448", lat: 48.85837, lon: 2.29448 });
});

test("a place saved with more decimals than the field shows keeps its exact location, also after moving there and back", () => {
  const { onPick } = open({ name: "Kiel", lat: 54.3233123, lon: 10.1394456 });
  expect(field("Coordinates").value).toBe("54.32331, 10.13945");
  click("Save");
  fill("Coordinates", "54.3, 10.1");
  fill("Coordinates", "54.32331, 10.13945");
  click("Save");
  expect(onPick.mock.calls).toEqual([[{ name: "Kiel", lat: 54.3233123, lon: 10.1394456 }], [{ name: "Kiel", lat: 54.3233123, lon: 10.1394456 }]]);
});

test("a name the user types is the place's name, trimmed, and stays when the location changes", () => {
  const { onPick } = open();
  fill("Coordinates", "52.36 4.8852");
  fill("Name", "  Thuis ");
  click("a spot on the map");
  expect(field("Name").value).toBe("  Thuis ");
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "Thuis", lat: 48.85837, lon: 2.29448 });
  expect(field("Name").maxLength).toBe(100);
});

test("a name that was emptied again is the coordinates", () => {
  const { onPick } = open();
  fill("Coordinates", "52.36 4.8852");
  fill("Name", "Thuis");
  fill("Name", "   ");
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "52.36000, 4.88520", lat: 52.36, lon: 4.8852 });
});

test.each([
  ["52,36 4,8852", en],
  ["", en],
  ["4.8852", en],
  ["91, 4.8852", en],
  ["52°22'N 4°53'E", nl],
])("coordinates that cannot be read (%j) are refused with a message that names the expected format", (text, messages) => {
  const { onPick } = open(undefined, messages);
  const { coordinates, save } = messages.places;
  fill(coordinates, text);
  expect(markers()).toEqual([]);
  // Not while typing: half a number is not a mistake yet.
  expect(screen.queryByText(messages.errors.invalid_coordinates)).toBeNull();
  click(save);
  expect(screen.getByText(messages.errors.invalid_coordinates).textContent).toContain("52.3600, 4.8852");
  expect(field(coordinates).getAttribute("aria-invalid")).toBe("true");
  expect(onPick).not.toHaveBeenCalled();
  // Correcting the input takes the message away.
  fill(coordinates, "52.3600, 4.8852");
  expect(screen.queryByText(messages.errors.invalid_coordinates)).toBeNull();
  click(save);
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "52.36000, 4.88520", lat: 52.36, lon: 4.8852 });
});

test("an existing place is shown as it is, and saved as it is when nothing changes", () => {
  const { onPick } = open({ name: "Thuis", lat: 52.36, lon: 4.8852 });
  expect(field("Name").value).toBe("Thuis");
  expect(field("Coordinates").value).toBe("52.36000, 4.88520");
  expect(markers()).toEqual(["place marker “Thuis” at 52.36, 4.8852"]);
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "Thuis", lat: 52.36, lon: 4.8852 });
  expect(fetchMock).not.toHaveBeenCalled();
});

// The saved name belongs to the saved spot: it does not move along to another one.
test("an existing place that is moved by a click on the map is named by the address there", async () => {
  fetchMock.mockImplementationOnce(async () => Response.json({ name: "Tour Eiffel, Paris" }));
  const { onPick } = open({ name: "Museumstraat, Amsterdam", lat: 52.36, lon: 4.8852 });
  click("a spot on the map");
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/geocode/reverse?lat=48.85837&lon=2.29448&lang=en"]);
  // Until the address is there the new coordinates, never the old name.
  expect(field("Name").value).toBe("48.85837, 2.29448");
  await act(async () => {});
  expect(field("Name").value).toBe("Tour Eiffel, Paris");
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "Tour Eiffel, Paris", lat: 48.85837, lon: 2.29448 });
});

test.each([
  ["finds nothing", async () => Response.json({ name: null })],
  ["fails", async () => Promise.reject(new TypeError("Failed to fetch"))],
])("an existing place that is moved by a click is named by its new coordinates when the address lookup %s", async (_what, answer) => {
  fetchMock.mockImplementationOnce(answer);
  const { onPick } = open({ name: "Museumstraat, Amsterdam", lat: 52.36, lon: 4.8852 });
  click("a spot on the map");
  await act(async () => {});
  expect(field("Name").value).toBe("48.85837, 2.29448");
  expect(screen.queryByRole("alert")).toBeNull();
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "48.85837, 2.29448", lat: 48.85837, lon: 2.29448 });
});

test("an existing place that is moved by pasted coordinates is named by them, without a lookup", () => {
  const { onPick } = open({ name: "Museumstraat, Amsterdam", lat: 52.36, lon: 4.8852 });
  fill("Coordinates", "52.5169, 13.4019");
  expect(field("Name").value).toBe("52.51690, 13.40190");
  expect(markers()).toEqual(["place marker “52.51690, 13.40190” at 52.5169, 13.4019"]);
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "52.51690, 13.40190", lat: 52.5169, lon: 13.4019 });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a name typed now for an existing place stays when the place is moved, by a click and by coordinates", () => {
  const { onPick } = open({ name: "Museumstraat, Amsterdam", lat: 52.36, lon: 4.8852 });
  fill("Name", "Thuis");
  click("a spot on the map");
  expect(field("Name").value).toBe("Thuis");
  fill("Coordinates", "52.5169, 13.4019");
  expect(field("Name").value).toBe("Thuis");
  expect(fetchMock).not.toHaveBeenCalled();
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "Thuis", lat: 52.5169, lon: 13.4019 });
});

test("an existing place that is named by its coordinates gets the new coordinates as its name when it moves", () => {
  const { onPick } = open({ name: "52.36000, 4.88520", lat: 52.36, lon: 4.8852 });
  click("a spot on the map");
  expect(field("Name").value).toBe("48.85837, 2.29448");
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "48.85837, 2.29448", lat: 48.85837, lon: 2.29448 });
});

test("cancelling picks nothing", () => {
  const { onPick, onCancel } = open();
  fill("Coordinates", "52.36 4.8852");
  click("Cancel");
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onPick).not.toHaveBeenCalled();
});

test("what went wrong with saving the place is shown, and saving waits while it is busy", () => {
  render(
    <Provider>
      <PlacePicker tileUrl="" messages={en} locale="en" error={en.errors.unknown} busy onPick={() => {}} onCancel={() => {}} />
    </Provider>,
  );
  expect(screen.getByRole("alert").textContent).toBe("Something went wrong. Try again.");
  // While busy the save button shows a spinner in place of its text.
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(document.querySelector<HTMLButtonElement>("button[type=submit]")?.disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
});

test("the picker's map has no whole-trip control: the place being picked is not the trip", () => {
  open({ name: "Thuis", lat: 52.36, lon: 4.8852 });
  expect(markers()).toEqual(["place marker “Thuis” at 52.36, 4.8852"]);
  expect(screen.queryByRole("button", { name: "whole trip" })).toBeNull();
});

// Search by name or address, and the address suggested after a click on the map.

const museumstraat = { name: "Museumstraat", description: "1071 XX Amsterdam, Nederland", lat: 52.3599957, lon: 4.8852392 };
const museumsinsel = { name: "Museumsinsel", description: "10178 Berlin, Deutschland", lat: 52.5169, lon: 13.4019 };
/** Lets `ms` of the picker's waiting pass, and what answers arrived settle. */
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** An answer the test gives when it chooses to. */
function pending() {
  let answer!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => (answer = resolve));
  return { response, answer: (body: unknown, status = 200) => act(async () => answer(Response.json(body, { status }))) };
}
const results = () => screen.queryAllByRole("button", { name: /^Museum/ }).map((button) => button.textContent);
const asked = () => fetchMock.mock.calls.map(([url]) => url);

test("typing searches once, 300 ms after the last key; choosing a result fills name, latitude and longitude", async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(async () => Response.json([museumstraat, museumsinsel]));
  const { onPick } = open();
  fill("Search by name or address", "mu");
  await wait(200);
  fill("Search by name or address", "museum ");
  await wait(299);
  expect(fetchMock).not.toHaveBeenCalled();
  await wait(1);
  expect(asked()).toEqual(["/api/geocode/search?q=museum&lang=en"]);
  // The results are a labelled list of buttons, each with what tells it apart.
  expect(screen.getByRole("list", { name: "Search results" })).toBeTruthy();
  expect(results()).toEqual(["Museumstraat1071 XX Amsterdam, Nederland", "Museumsinsel10178 Berlin, Deutschland"]);
  expect(screen.getByRole("button", { name: /^Museumsinsel/ }).getAttribute("type")).toBe("button");

  fireEvent.click(screen.getByRole("button", { name: /^Museumstraat/ }));
  expect(field("Name").value).toBe("Museumstraat");
  expect(field("Coordinates").value).toBe("52.36000, 4.88524");
  expect(field("Search by name or address").value).toBe("");
  expect(results()).toEqual([]);
  expect(markers()).toEqual(["place marker “Museumstraat” at 52.36, 4.88524"]);
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "Museumstraat", lat: 52.36, lon: 4.88524 });
});

test("a place chosen from the search keeps its OpenStreetMap object, also when renamed; moved by a click or coordinates it has none", async () => {
  vi.useFakeTimers();
  const rijksmuseum = { name: "Rijksmuseum", description: "Museumstraat 1, 1071 XX Amsterdam", lat: 52.359998, lon: 4.885278, osm: { type: "W", id: 29989787 } };
  fetchMock.mockImplementation(async () => Response.json([rijksmuseum]));
  const { onPick } = open();
  fill("Search by name or address", "rijks");
  await wait(300);
  fireEvent.click(screen.getByRole("button", { name: /^Rijksmuseum/ }));
  fill("Name", "Het Rijks");
  click("Save");
  expect(onPick).toHaveBeenLastCalledWith({ name: "Het Rijks", lat: 52.36, lon: 4.88528, osm: { type: "W", id: 29989787 } });
  fill("Coordinates", "52.36, 4.89");
  click("Save");
  expect(onPick).toHaveBeenLastCalledWith({ name: "Het Rijks", lat: 52.36, lon: 4.89 });
  fill("Search by name or address", "rijks");
  await wait(300);
  fireEvent.click(screen.getByRole("button", { name: /^Rijksmuseum/ }));
  click("a spot on the map");
  click("Save");
  expect(onPick).toHaveBeenLastCalledWith({ name: "48.85837, 2.29448", lat: 48.85837, lon: 2.29448 });
});

test("an existing place keeps its OpenStreetMap object until it moves, and has it again back on its own spot", () => {
  const { onPick } = open({ name: "Rijksmuseum", lat: 52.36, lon: 4.8852, osm: { type: "W", id: 29989787 } });
  click("Save");
  expect(onPick).toHaveBeenLastCalledWith({ name: "Rijksmuseum", lat: 52.36, lon: 4.8852, osm: { type: "W", id: 29989787 } });
  click("a spot on the map");
  click("Save");
  expect(onPick).toHaveBeenLastCalledWith({ name: "48.85837, 2.29448", lat: 48.85837, lon: 2.29448 });
  fill("Coordinates", "52.36000, 4.88520");
  click("Save");
  expect(onPick).toHaveBeenLastCalledWith({ name: "Rijksmuseum", lat: 52.36, lon: 4.8852, osm: { type: "W", id: 29989787 } });
});

test("a search term of one character, or of spaces, is not searched for", async () => {
  vi.useFakeTimers();
  open();
  fill("Search by name or address", " m ");
  await wait(1000);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("the search uses the language of the UI", async () => {
  vi.useFakeTimers();
  open(undefined, nl, "nl");
  fill(nl.places.search, "museum");
  await wait(300);
  expect(asked()).toEqual(["/api/geocode/search?q=museum&lang=nl"]);
});

test("an answer to an earlier search term never replaces the answer to a later one", async () => {
  vi.useFakeTimers();
  const [first, second] = [pending(), pending()];
  fetchMock.mockImplementationOnce(() => first.response).mockImplementationOnce(() => second.response);
  open();
  fill("Search by name or address", "museumst");
  await wait(300);
  fill("Search by name or address", "museumsi");
  await wait(300);
  expect(asked()).toEqual(["/api/geocode/search?q=museumst&lang=en", "/api/geocode/search?q=museumsi&lang=en"]);
  await second.answer([museumsinsel]);
  expect(results()).toEqual(["Museumsinsel10178 Berlin, Deutschland"]);
  await first.answer([museumstraat]);
  expect(results()).toEqual(["Museumsinsel10178 Berlin, Deutschland"]);
});

test("an answer that arrives after the search term was emptied shows nothing", async () => {
  vi.useFakeTimers();
  const first = pending();
  fetchMock.mockImplementationOnce(() => first.response);
  open();
  fill("Search by name or address", "museum");
  await wait(300);
  fill("Search by name or address", "");
  await first.answer([museumstraat]);
  await wait(1000);
  expect(results()).toEqual([]);
  expect(screen.getByRole("status").textContent).toBe("");
});

test("a search without matches says there are no results", async () => {
  vi.useFakeTimers();
  open();
  expect(screen.getByRole("status").textContent).toBe("");
  fill("Search by name or address", "zzzz");
  await wait(300);
  expect(screen.getByRole("status").textContent).toBe("No results.");
  expect(screen.queryByRole("list", { name: "Search results" })).toBeNull();
  // A new search term takes the message away until its own answer is there.
  fill("Search by name or address", "zzz");
  expect(screen.getByRole("status").textContent).toBe("");
});

test.each([
  ["answers geocoding_unavailable", async () => Response.json({ code: "geocoding_unavailable" }, { status: 503 })],
  ["cannot be reached", async () => Promise.reject(new TypeError("Failed to fetch"))],
  ["answers something else than a list", async () => new Response("<html>")],
])("when search %s the picker says so, and map click and coordinates still work", async (_what, answer) => {
  vi.useFakeTimers();
  fetchMock.mockImplementationOnce(answer);
  const { onPick } = open();
  fill("Search by name or address", "museum");
  await wait(300);
  expect(screen.getByRole("status").textContent).toBe(
    "Search is temporarily unavailable. You can still click the map or enter coordinates.",
  );
  click("a spot on the map");
  await wait(0);
  expect(field("Name").value).toBe("48.85837, 2.29448");
  fill("Coordinates", "52.36 4.8852");
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "52.36000, 4.88520", lat: 52.36, lon: 4.8852 });
});

test("Enter in the search field does not save the place", async () => {
  const { onPick } = open();
  fill("Coordinates", "52.36 4.8852");
  const notPrevented = fireEvent.keyDown(field("Search by name or address"), { key: "Enter" });
  expect(notPrevented).toBe(false);
  expect(onPick).not.toHaveBeenCalled();
});

test("after a click on the map the name is the address suggested for that spot", async () => {
  const lookup = pending();
  fetchMock.mockImplementationOnce(() => lookup.response);
  const { onPick } = open();
  click("a spot on the map");
  expect(asked()).toEqual(["/api/geocode/reverse?lat=48.85837&lon=2.29448&lang=en"]);
  // Until the answer is there, the coordinates.
  expect(field("Name").value).toBe("48.85837, 2.29448");
  await lookup.answer({ name: "Tour Eiffel, Paris" });
  expect(field("Name").value).toBe("Tour Eiffel, Paris");
  expect(field("Coordinates").value).toBe("48.85837, 2.29448");
  expect(markers()).toEqual(["place marker “Tour Eiffel, Paris” at 48.85837, 2.29448"]);
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "Tour Eiffel, Paris", lat: 48.85837, lon: 2.29448 });
});

test("a suggested address never replaces a name the user typed while it was looked up", async () => {
  const lookup = pending();
  fetchMock.mockImplementationOnce(() => lookup.response);
  const { onPick } = open();
  click("a spot on the map");
  fill("Name", "Thuis");
  await lookup.answer({ name: "Tour Eiffel, Paris" });
  expect(field("Name").value).toBe("Thuis");
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "Thuis", lat: 48.85837, lon: 2.29448 });
});

test("with a name the user typed, a click on the map looks up no address", () => {
  open();
  fill("Name", "Thuis");
  click("a spot on the map");
  expect(fetchMock).not.toHaveBeenCalled();
  cleanup();
  // Also for an existing place: only a name typed now counts, not the one it was saved with.
  open({ name: "Museumstraat, Amsterdam", lat: 52.36, lon: 4.8852 });
  fill("Name", "Thuis");
  click("a spot on the map");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a search that the API refuses shows the message for its code: a session that ended is not called unavailable", async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementationOnce(async () => Response.json({ code: "not_authenticated" }, { status: 401 }));
  open();
  fill("Search by name or address", "museum");
  await wait(300);
  expect(screen.getByRole("status").textContent).toBe("Your session has ended. Log in again.");
  expect(results()).toEqual([]);
  // A code without a text of its own, also one that is a word of JavaScript, falls back to "unavailable".
  for (const code of ["internal_error", "constructor"]) {
    fetchMock.mockImplementationOnce(async () => Response.json({ code }, { status: 500 }));
    fill("Search by name or address", `museum ${code}`);
    await wait(300);
    expect(screen.getByRole("status").textContent).toBe(
      "Search is temporarily unavailable. You can still click the map or enter coordinates.",
    );
  }
});

test.each([
  ["finds nothing", async () => Response.json({ name: null })],
  ["fails", async () => Response.json({ code: "internal_error" }, { status: 500 })],
  ["cannot be reached", async () => Promise.reject(new TypeError("Failed to fetch"))],
  ["answers something unexpected", async () => Response.json({ name: { first: "x" } })],
])("when the address lookup %s the coordinates stay the name and no error is shown", async (_what, answer) => {
  fetchMock.mockImplementationOnce(answer);
  const { onPick } = open();
  click("a spot on the map");
  await act(async () => {});
  expect(field("Name").value).toBe("48.85837, 2.29448");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("");
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "48.85837, 2.29448", lat: 48.85837, lon: 2.29448 });
});

test("an address that arrives after the location was changed again is not used", async () => {
  const lookup = pending();
  fetchMock.mockImplementationOnce(() => lookup.response);
  open();
  click("a spot on the map");
  fill("Coordinates", "52.36 4.8852");
  await lookup.answer({ name: "Tour Eiffel, Paris" });
  expect(field("Name").value).toBe("52.36000, 4.88520");
});

test("a suggested or found name gives way to the coordinates when the location changes, and to a new suggestion after a click", async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(async (url) =>
    Response.json(url.startsWith("/api/geocode/search") ? [museumstraat] : { name: "Tour Eiffel, Paris" }),
  );
  open({ name: "Thuis", lat: 52.36, lon: 4.8852 });
  fill("Search by name or address", "museum");
  await wait(300);
  // Choosing a result names the place, also when it had a name.
  fireEvent.click(screen.getByRole("button", { name: /^Museumstraat/ }));
  expect(field("Name").value).toBe("Museumstraat");
  click("a spot on the map");
  await wait(0);
  expect(field("Name").value).toBe("Tour Eiffel, Paris");
  fill("Coordinates", "52.5169 13.4019");
  expect(field("Name").value).toBe("52.51690, 13.40190");
  // Back on the spot it was saved at, the place has the name it was saved with.
  fill("Coordinates", "52.36 4.8852");
  expect(field("Name").value).toBe("Thuis");
});

test("an existing place keeps its saved name when the coordinates are edited and end on the same location", () => {
  const { onPick } = open({ name: "Thuis", lat: 52.36, lon: 4.8852 });
  fill("Coordinates", "52.36000, 4.885201");
  expect(field("Name").value).toBe("52.36000, 4.88520");
  fill("Coordinates", "52.36000, 4.88520");
  expect(field("Name").value).toBe("Thuis");
  // Written another way, it is still the same location.
  fill("Coordinates", "52.36 4.8852");
  expect(field("Name").value).toBe("Thuis");
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "Thuis", lat: 52.36, lon: 4.8852 });
  expect(fetchMock).not.toHaveBeenCalled();
});

// How the location was chosen: what a POI records as its source.

test("the picker says how the location was chosen: by coordinates, by a click on the map or by a search result", async () => {
  const typed = open();
  fill("Coordinates", "52.3600, 4.8852");
  click("Save");
  expect(typed.onSource).toHaveBeenCalledExactlyOnceWith("coordinates");
  cleanup();

  const clicked = open();
  click("a spot on the map");
  click("Save");
  expect(clicked.onSource).toHaveBeenCalledExactlyOnceWith("map-click");
  cleanup();

  vi.useFakeTimers();
  fetchMock.mockImplementation(async () => Response.json([museumstraat]));
  const searched = open();
  fill("Search by name or address", "museum");
  await wait(300);
  fireEvent.click(screen.getByRole("button", { name: /^Museumstraat/ }));
  click("Save");
  expect(searched.onSource).toHaveBeenCalledExactlyOnceWith("search");
});

test("the map zooms in on a place found by search or typed coordinates, not on one clicked on the map or the place it started with", async () => {
  const zooms = () => screen.queryByText("zooms in on a new marker") !== null;
  open({ name: "Thuis", lat: 52.36, lon: 4.8852 });
  expect(zooms()).toBe(false);
  fill("Coordinates", "50.85, 5.69");
  expect(zooms()).toBe(true);
  click("a spot on the map");
  expect(zooms()).toBe(false);

  vi.useFakeTimers();
  fetchMock.mockImplementation(async (url) => Response.json(url.startsWith("/api/geocode/search") ? [museumstraat] : { name: null }));
  fill("Search by name or address", "museum");
  await wait(300);
  fireEvent.click(screen.getByRole("button", { name: /^Museumstraat/ }));
  expect(zooms()).toBe(true);
});

test("typed coordinates move the view once the typing has paused for 300 ms; the marker follows every key; a search result moves it at once", async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(async (url) => Response.json(url.startsWith("/api/geocode/search") ? [museumstraat] : { name: null }));
  const holds = () => screen.queryByText("holds the view") !== null;
  open();
  expect(holds()).toBe(false);
  fill("Coordinates", "52.36, 4");
  expect(holds()).toBe(true);
  expect(markers()).toEqual(["place marker “52.36000, 4.00000” at 52.36, 4"]);
  await wait(200);
  fill("Coordinates", "52.36, 4.8852");
  expect(markers()).toEqual(["place marker “52.36000, 4.88520” at 52.36, 4.8852"]);
  // The pause counts from the last key.
  await wait(200);
  expect(holds()).toBe(true);
  await wait(100);
  expect(holds()).toBe(false);

  // Pasted in one go: the view moves after the same pause.
  fill("Coordinates", "50.85, 5.69");
  expect(holds()).toBe(true);
  await wait(300);
  expect(holds()).toBe(false);

  // A search result chosen while the coordinates are still being typed: at once.
  fill("Coordinates", "50.85, 5.6");
  fill("Search by name or address", "museum");
  await wait(300);
  fill("Coordinates", "50.85, 5.7");
  fireEvent.click(screen.getByRole("button", { name: /^Museumstraat/ }));
  expect(holds()).toBe(false);
  // And a click on the map lets go as well.
  fill("Coordinates", "50.85, 5.8");
  click("a spot on the map");
  expect(holds()).toBe(false);
});

test("the last way the location was chosen counts, and a name typed afterwards changes nothing about it", async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(async (url) => Response.json(url.startsWith("/api/geocode/search") ? [museumstraat] : { name: null }));
  const { onSource } = open();
  fill("Search by name or address", "museum");
  await wait(300);
  fireEvent.click(screen.getByRole("button", { name: /^Museumstraat/ }));
  fill("Coordinates", "52.3600, 4.8852");
  click("a spot on the map");
  fill("Name", "Eiffeltoren");
  click("Save");
  expect(onSource).toHaveBeenCalledExactlyOnceWith("map-click");
});

test("an existing place whose location is left alone has no new source; moved, it has the way it was moved", () => {
  const kept = open({ name: "Thuis", lat: 52.36, lon: 4.8852 });
  fill("Name", "Huis");
  click("Save");
  expect(kept.onSource).toHaveBeenCalledExactlyOnceWith(undefined);
  cleanup();

  const moved = open({ name: "Thuis", lat: 52.36, lon: 4.8852 });
  fill("Coordinates", "50.85, 5.69");
  click("Save");
  expect(moved.onSource).toHaveBeenCalledExactlyOnceWith("coordinates");
});

// The address of a stay's or POI's place (FR-36), and the text it is looked up by in Google Maps (FR-35).

const rijksmuseum = {
  name: "Rijksmuseum",
  description: "Museumstraat 1, 1071 XX Amsterdam, Nederland",
  lat: 52.36,
  lon: 4.8852,
  osm: { type: "W" as const, id: 29989787 },
  address: "Museumstraat 1, 1071 XX Amsterdam, Nederland",
  mapsQuery: "Rijksmuseum, Museumstraat 1, 1071 XX Amsterdam, Nederland",
};
const eiffel = { name: "Tour Eiffel, Paris", address: "Avenue Gustave Eiffel 5, 75007 Paris, France" };
const saved = { name: "Our museum", lat: 52.36, lon: 4.8852, osm: rijksmuseum.osm, address: "The old street 1", mapsQuery: rijksmuseum.mapsQuery };
const openWithAddress = (initial?: Place & Partial<MappedPlace>) => open(initial, en, "en", true);
/** Searches, with fake timers, and chooses the Rijksmuseum. */
async function chooseRijksmuseum() {
  fill("Search by name or address", "rijks");
  await wait(300);
  fireEvent.click(screen.getByRole("button", { name: /^Rijksmuseum/ }));
}
const answerBoth = () => fetchMock.mockImplementation(async (url) => Response.json(url.startsWith("/api/geocode/search") ? [rijksmuseum] : eiffel));

test("without an address asked for (home) there is no field for it, and none is given", async () => {
  vi.useFakeTimers();
  answerBoth();
  const { onPick } = open();
  await chooseRijksmuseum();
  expect(screen.queryByLabelText("Address")).toBeNull();
  click("Save");
  expect(onPick.mock.lastCall![0]).not.toHaveProperty("address");
});

test("choosing a search result fills in its address; renaming it or changing the address leaves the text for Google Maps as found", async () => {
  vi.useFakeTimers();
  answerBoth();
  const { onPick } = openWithAddress();
  expect(field("Address").value).toBe("");
  await chooseRijksmuseum();
  expect(field("Address").value).toBe(rijksmuseum.address);
  fill("Name", "Our museum");
  fill("Address", "  Hobbemastraat 19 ");
  click("Save");
  expect(onPick).toHaveBeenLastCalledWith({ name: "Our museum", lat: 52.36, lon: 4.8852, osm: rijksmuseum.osm, address: "Hobbemastraat 19", mapsQuery: rijksmuseum.mapsQuery });
});

test("a click on the map fills in the address found there, also with a name the user typed, and gives no text for Google Maps", async () => {
  answerBoth();
  const { onPick } = openWithAddress(saved);
  fill("Name", "Mine");
  click("a spot on the map");
  // The old place's address is gone at once.
  expect(field("Address").value).toBe("");
  await act(async () => {});
  expect(field("Address").value).toBe(eiffel.address);
  expect(field("Name").value).toBe("Mine");
  click("Save");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ name: "Mine", lat: 48.85837, lon: 2.29448, address: eiffel.address });
});

test.each([
  ["finds nothing", async () => Response.json({ name: null, address: null })],
  ["fails", async () => Promise.reject(new TypeError("Failed to fetch"))],
  ["answers something unexpected", async () => Response.json({ name: "x", address: { street: "x" } })],
])("a move by a click empties the address when the lookup %s", async (_what, answer) => {
  fetchMock.mockImplementationOnce(answer);
  const { onPick } = openWithAddress(saved);
  click("a spot on the map");
  await act(async () => {});
  expect(field("Address").value).toBe("");
  click("Save");
  expect(onPick.mock.lastCall![0]).toMatchObject({ lat: 48.85837, address: null });
});

test("pasted coordinates empty the address, and back on its own spot the place has its saved address and text again", () => {
  const { onPick } = openWithAddress(saved);
  expect(field("Address").value).toBe("The old street 1");
  fill("Coordinates", "52.5169, 13.4019");
  expect(field("Address").value).toBe("");
  click("Save");
  expect(onPick).toHaveBeenLastCalledWith({ name: "52.51690, 13.40190", lat: 52.5169, lon: 13.4019, address: null });
  fill("Coordinates", "52.36000, 4.88520");
  click("Save");
  expect(onPick).toHaveBeenLastCalledWith(saved);
});

test("an address the user typed in this form stays when the place is moved, until a search result brings its own", async () => {
  vi.useFakeTimers();
  answerBoth();
  openWithAddress(saved);
  fill("Address", "Typed 1");
  fill("Coordinates", "52.5169, 13.4019");
  expect(field("Address").value).toBe("Typed 1");
  click("a spot on the map");
  await wait(0);
  expect(field("Address").value).toBe("Typed 1");
  await chooseRijksmuseum();
  expect(field("Address").value).toBe(rijksmuseum.address);
});

test("a search result without an address leaves no typed one of another place", async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(async () => Response.json([{ ...rijksmuseum, address: null }]));
  openWithAddress();
  fill("Address", "Typed 1");
  await chooseRijksmuseum();
  expect(field("Address").value).toBe("");
});

test("with a name and an address the user typed, a click on the map looks up nothing", () => {
  openWithAddress(saved);
  fill("Name", "Mine");
  fill("Address", "Typed 1");
  click("a spot on the map");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("an address that arrives after the user typed one is not used", async () => {
  const lookup = pending();
  fetchMock.mockImplementationOnce(() => lookup.response);
  openWithAddress();
  click("a spot on the map");
  fill("Address", "Typed 1");
  await lookup.answer(eiffel);
  expect(field("Address").value).toBe("Typed 1");
});

test("an address can be emptied, and a move afterwards fills it in again", async () => {
  answerBoth();
  const { onPick } = openWithAddress(saved);
  fill("Address", " ");
  click("Save");
  expect(onPick).toHaveBeenLastCalledWith({ ...saved, address: null });
  click("a spot on the map");
  await act(async () => {});
  expect(field("Address").value).toBe(eiffel.address);
  expect(field("Address").maxLength).toBe(200);
});

test("a picker that is a step of a form: its button has the text it is given, and Back gives what was filled in, also without a location", async () => {
  const onPick = vi.fn<Parameters<typeof PlacePicker>[0]["onPick"]>();
  const onBack = vi.fn<NonNullable<Parameters<typeof PlacePicker>[0]["onBack"]>>();
  const step = (draft?: PlaceDraft) => (
    <Provider>
      <PlacePicker key={draft ? "again" : "first"} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" withAddress submitLabel="Next" draft={draft} onPick={onPick} onBack={onBack} onCancel={() => {}} />
    </Provider>
  );
  const { rerender } = render(step());
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  fill("Coordinates", "54.32");
  fill("Name", "Terminal");
  fill("Address", "Kai 1");
  click("Back");
  expect(onPick).not.toHaveBeenCalled();
  expect(onBack).toHaveBeenCalledTimes(1);

  // Opened again with it, everything is as it was: a typed name and address still stay when the place moves.
  rerender(step(onBack.mock.calls[0]![0]));
  expect([field("Coordinates").value, field("Name").value, field("Address").value]).toEqual(["54.32", "Terminal", "Kai 1"]);
  fill("Coordinates", "54.32, 10.14");
  click("Next");
  expect(onPick.mock.calls[0]![0]).toEqual({ name: "Terminal", lat: 54.32, lon: 10.14, address: "Kai 1" });
});

test("a found place that is opened again from what was filled in keeps its OpenStreetMap object and its text for Google Maps", async () => {
  const kiel = { name: "Kiel", description: "Germany", lat: 54.3233, lon: 10.1394, osm: { type: "W", id: 12 }, address: "Kai 1, Kiel", mapsQuery: "Kiel, Kai 1" };
  fetchMock.mockImplementation(async () => Response.json([kiel]));
  const onPick = vi.fn<Parameters<typeof PlacePicker>[0]["onPick"]>();
  const step = (draft?: PlaceDraft) => (
    <Provider>
      <PlacePicker key={draft ? "again" : "first"} tileUrl="http://tiles.test/{z}/{x}/{y}.png" messages={en} locale="en" withAddress draft={draft} onPick={onPick} onCancel={() => {}} />
    </Provider>
  );
  const { rerender } = render(step());
  fill("Search by name or address", "kiel");
  fireEvent.click(await screen.findByRole("button", { name: /^Kiel/ }));
  click("Save");
  rerender(step(onPick.mock.calls[0]![2]));
  click("Save");
  expect(onPick.mock.calls[1]![0]).toEqual({ name: "Kiel", lat: 54.3233, lon: 10.1394, osm: kiel.osm, mapsQuery: kiel.mapsQuery, address: kiel.address });
});
