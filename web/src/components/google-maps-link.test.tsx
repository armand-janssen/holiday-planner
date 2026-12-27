import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { actionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { GoogleMapsLink } from "./google-maps-link.tsx";
import { Provider } from "./provider.tsx";

afterEach(cleanup);

// The text shows in a theme whose row actions show their text (FR-74); the default theme shows the icon alone.
test("the link shows the place in Google Maps, and opens in a new tab", () => {
  render(
    <Provider theme="beach">
      <GoogleMapsLink place={{ name: "Sydney", lat: -33.8568, lon: 151.2153 }} messages={en.map} />
    </Provider>,
  );
  const link = screen.getByRole("link", { name: "Open in Google Maps: Sydney" });
  expect(link.textContent).toBe("Open in Google Maps");
  expect([link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")]).toEqual([
    "https://www.google.com/maps/search/?api=1&query=-33.85680,151.21530",
    "_blank",
    "noopener noreferrer",
  ]);
});

test("a place found by the search is looked up by its found name and address, whatever the user calls it", () => {
  render(
    <Provider>
      <GoogleMapsLink place={{ name: "Our museum", lat: 52.36, lon: 4.8852, mapsQuery: `Café "Zon" & Zee #1, Köln` }} messages={en.map} />
    </Provider>,
  );
  const href = screen.getByRole("link", { name: "Open in Google Maps: Our museum" }).getAttribute("href")!;
  expect(href.startsWith("https://www.google.com/maps/search/?api=1&query=")).toBe(true);
  expect(new URL(href).searchParams.get("query")).toBe(`Café "Zon" & Zee #1, Köln`);
});

test("the link's accessible name has the place's name in it, exactly as entered, in the language of the UI", () => {
  const name = `<b>De Berk & "zo"</b> $&`;
  render(
    <Provider theme="beach">
      <GoogleMapsLink place={{ name, lat: 52.36, lon: 4.8852 }} messages={nl.map} />
      <GoogleMapsLink place={{ name: "Hotel Maas", lat: 50.8514, lon: 5.691 }} messages={nl.map} />
    </Provider>,
  );
  const links = screen.getAllByRole("link");
  expect(links.map((link) => link.getAttribute("aria-label"))).toEqual([`Openen in Google Maps: ${name}`, "Openen in Google Maps: Hotel Maas"]);
  // What is on the screen is the same short text for both, and it is how the accessible name starts.
  expect(links.map((link) => link.textContent)).toEqual(["Openen in Google Maps", "Openen in Google Maps"]);
  // In every language: someone who says what they see names the link.
  for (const { map } of [en, nl]) expect(map.openPlaceInGoogleMaps.startsWith(`${map.openInGoogleMaps}: `)).toBe(true);
});

test("in the default theme the link is its icon alone, named after the place as in every theme (FR-74)", () => {
  render(
    <Provider>
      <GoogleMapsLink place={{ name: "Sydney", lat: -33.8568, lon: 151.2153 }} messages={en.map} />
    </Provider>,
  );
  const link = screen.getByRole("link", { name: "Open in Google Maps: Sydney" });
  expect(link.textContent).toBe("");
  expect(link.querySelector("svg")).not.toBeNull();
  expect(link.getAttribute("href")).toBe("https://www.google.com/maps/search/?api=1&query=-33.85680,151.21530");
});

// #116: next to the row's buttons the link has their frame, in both action label styles (FR-74): their
// classes, so their height, corners, border, fill, hover and focus ring come from the same recipe.
test.each(["default", "beach"] as const)("in the %s theme the link has the frame of a row's action buttons, with its icon alone or with its icon and text", (theme) => {
  render(
    <Provider theme={theme}>
      <GoogleMapsLink place={{ name: "Sydney", lat: -33.8568, lon: 151.2153 }} messages={en.map} />
      <ActionButton row icon={actionIcons.edit} variant="outline">
        Edit
      </ActionButton>
    </Provider>,
  );
  const link = screen.getByRole("link", { name: "Open in Google Maps: Sydney" });
  expect(link.tagName).toBe("A");
  expect(link.className).toBe(screen.getByRole("button", { name: "Edit" }).className);
  expect(link.textContent).toBe(theme === "default" ? "" : "Open in Google Maps");
});
