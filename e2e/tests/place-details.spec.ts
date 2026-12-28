import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.placeDetails;
const main = (page: Page) => page.getByRole("main");
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const card = (page: Page) => main(page).getByRole("region", { name: t.title });

test("a museum added from the search shows its place card with its picture and credit, whose website becomes the POI's", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "details");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Amsterdam");

  // Found by the search: the fake's Rijksmuseum, which its Nominatim and Wikidata know all about.
  await page.goto(`${tripUrl}/pois/new`);
  await field(page, en.places.search).fill("rijks");
  await main(page).getByRole("list", { name: en.places.results }).getByRole("button", { name: /^Rijksmuseum/ }).click();
  await expect(field(page, en.places.name)).toHaveValue("Rijksmuseum");
  await main(page).getByRole("button", { name: en.places.save, exact: true }).click();
  await expect(page).toHaveURL(`${tripUrl}?tab=pois`);

  await main(page).getByRole("link", { name: "Rijksmuseum", exact: true }).click();
  await expect(page).toHaveURL(/\/pois\/\d+$/);
  await expect(card(page)).toContainText("national museum of art and history in Amsterdam, Netherlands");
  await expect(card(page)).toContainText(`${t.openingHours}: Mo-Su 09:00-17:00`);
  await expect(card(page)).toContainText(t.source);
  // Its picture from Wikimedia Commons, loaded from the app, with the credit under it.
  const picture = card(page).getByRole("img", { name: t.pictureAlt.replace("{name}", "Rijksmuseum") });
  await expect(picture).toBeVisible();
  await expect(picture).toHaveAttribute("src", /^\/api\/trips\/\d+\/pois\/\d+\/picture$/);
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(320);
  await expect(card(page).locator("figcaption")).toHaveText(`${t.picture}: Jan & Fotograaf · CC BY-SA 4.0 · ${t.pictureSource}`);
  await expect(card(page).getByRole("link", { name: t.pictureSource })).toHaveAttribute("href", "https://commons.wikimedia.org/wiki/File:Rijksmuseum_in_Amsterdam.jpg");
  const website = card(page).getByRole("link", { name: "https://www.rijksmuseum.nl/nl" });
  await expect(website).toHaveAttribute("rel", "noopener noreferrer");
  await expectNoSidewaysScroll(page);

  // The POI has no website of its own yet: the card's is offered, and once used, no longer.
  await card(page).getByRole("button", { name: t.useWebsite }).click();
  await expect(card(page).getByRole("button", { name: t.useWebsite })).toHaveCount(0);
  await expect(main(page).getByRole("link", { name: "https://www.rijksmuseum.nl/nl" })).toHaveCount(2);
  const pois = (await (await page.request.get(`/api${tripUrl}/pois`)).json()) as { place: { osm: unknown }; url: string | null }[];
  expect(pois).toMatchObject([{ place: { osm: { type: "W", id: 29989787 } }, url: "https://www.rijksmuseum.nl/nl" }]);
});

test("a stay's card gives its website to the option it was shown for, whose price and note stay, also what someone else changed and chose meanwhile", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "staywebsite");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  const api = async (method: "POST" | "PUT", address: string, data: object = {}) => {
    const response = await page.request.fetch(`/api${address}`, { method, data });
    expect(response.ok(), `${method} ${address}`).toBe(true);
    return response.json();
  };
  // The fake's Nominatim knows the campsite, with its website.
  const berk = { type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852, osm: { type: "N", id: 1000000001 } }, priceCents: 10000, notes: "Pitch 12" };
  const website = "https://camping-de-berk.example";
  const { id, options } = await api("POST", `${tripUrl}/stays`, { ...berk, arrivalDate: "2026-07-12", departureDate: "2026-07-16" });
  const stay = `${tripUrl}/stays/${id}`;
  const use = card(page).getByRole("button", { name: t.useWebsite });
  const links = main(page).getByRole("link", { name: website });

  await page.goto(stay);
  await expect(links).toHaveCount(1);
  await use.click();
  // With the facts of the stay now, next to the card's own.
  await expect(links).toHaveCount(2);
  await expect(use).toHaveCount(0);
  await expect(main(page).getByText("Pitch 12")).toBeVisible();
  await expect(main(page).getByText(/^€100\.00/)).toBeVisible();
  await expectNoSidewaysScroll(page);

  // Without a website again. With the page open someone else changes the price and the note, and chooses a hotel.
  await api("PUT", `${stay}/options/${options[0].id}/url`, { url: null });
  const hotel = await api("POST", `${stay}/options`, { type: "hotel", place: { name: "Hotel Maas", lat: 52.5, lon: 4.9 } });
  await page.reload();
  await expect(use).toBeVisible();
  await api("PUT", `${stay}/options/${options[0].id}`, { ...berk, priceCents: 20000, notes: "Pitch 14" });
  await api("POST", `${stay}/options/${hotel.id}/choose`);
  await use.click();
  const rows = main(page).getByRole("list", { name: en.stays.options }).getByRole("listitem");
  await expect(rows.first()).toContainText(website);
  await expect(rows.first()).toContainText("€200.00");
  await expect(rows.first()).toContainText("Pitch 14");
  await expect(rows.last()).not.toContainText(website);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hotel Maas");
});
