import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.days;
const main = (page: Page) => page.getByRole("main");
/** A day as the page writes it. */
const date = (day: string) => new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(day));
/** The POIs planned on a day, in order, or those without a day: each item starts with the POI's name. */
const planned = (page: Page, list: string) => main(page).getByRole("list", { name: list }).getByRole("listitem");
const dayOf = (page: Page, name: string) => main(page).getByRole("combobox", { name: t.dayOf.replace("{name}", name) });
const named = (text: string, name: string) => text.replace("{name}", name);

test("POIs are planned on the days of their stay, ordered within a day, moved to another day, and a shorter stay asks first", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "days");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  const stay = { type: "camping", place: { name: "De Berk", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
  const stayId = (await (await page.request.post(`/api${tripUrl}/stays`, { data: stay })).json()).id;
  for (const [name, lat] of [["Rijksmuseum", 52.36], ["Vondelpark", 52.358], ["Markt", 52.37]] as const) {
    const added = await page.request.post(`/api${tripUrl}/pois`, { data: { place: { name, lat, lon: 4.88 }, category: "museum", source: "search", stayId } });
    expect(added.status()).toBe(201);
  }
  await page.goto(`${tripUrl}/stays/${stayId}`);

  // Every day of the stay, arrival and departure day included; nothing is planned yet.
  const days = ["2026-07-05", "2026-07-06", "2026-07-07", "2026-07-08"].map(date);
  await expect(main(page).getByRole("heading", { level: 3 })).toHaveText([...days, t.withoutDay]);
  await expect(main(page).getByText(t.emptyDay, { exact: true })).toHaveCount(4);
  await expect(planned(page, t.withoutDay)).toHaveText([/^Rijksmuseum/, /^Vondelpark/, /^Markt/]);
  await expect(dayOf(page, "Rijksmuseum").locator("option")).toHaveText([t.noDay, ...days]);
  await expectNoSidewaysScroll(page);

  // Two POIs on 6 July, in the order they were planned.
  await dayOf(page, "Rijksmuseum").selectOption({ label: days[1] });
  await expect(planned(page, days[1])).toHaveText([/^Rijksmuseum/]);
  await dayOf(page, "Vondelpark").selectOption({ label: days[1] });
  await expect(planned(page, days[1])).toHaveText([/^Rijksmuseum/, /^Vondelpark/]);
  await expect(planned(page, t.withoutDay)).toHaveText([/^Markt/]);
  await expect(main(page).getByText(t.emptyDay, { exact: true })).toHaveCount(3);
  await expectNoSidewaysScroll(page);

  // Reordered: the first cannot go up, the last cannot go down.
  await expect(main(page).getByRole("button", { name: named(t.moveUp, "Rijksmuseum") })).toBeDisabled();
  await expect(main(page).getByRole("button", { name: named(t.moveDown, "Vondelpark") })).toBeDisabled();
  await main(page).getByRole("button", { name: named(t.moveUp, "Vondelpark") }).click();
  await expect(planned(page, days[1])).toHaveText([/^Vondelpark/, /^Rijksmuseum/]);

  // Moved to another day.
  await dayOf(page, "Rijksmuseum").selectOption({ label: days[2] });
  await expect(planned(page, days[1])).toHaveText([/^Vondelpark/]);
  await expect(planned(page, days[2])).toHaveText([/^Rijksmuseum/]);
  // After a reload the plan is still there.
  await page.reload();
  await expect(planned(page, days[1])).toHaveText([/^Vondelpark/]);
  await expect(planned(page, days[2])).toHaveText([/^Rijksmuseum/]);

  // Shortened to 6 July: Rijksmuseum, on the 7th, loses its day, after a question that says so.
  await main(page).getByRole("button", { name: en.stays.edit, exact: true }).click();
  await page.getByLabel(en.stays.departureDate, { exact: true }).fill("2026-07-06");
  await main(page).getByRole("button", { name: en.places.save, exact: true }).click();
  await expect(main(page).getByText(en.stays.datesConfirmPoi, { exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await main(page).getByRole("button", { name: en.stays.datesConfirmed, exact: true }).click();
  await expect(main(page).getByRole("heading", { level: 3 })).toHaveText([days[0], days[1], t.withoutDay]);
  await expect(planned(page, days[1])).toHaveText([/^Vondelpark/]);
  await expect(planned(page, t.withoutDay)).toHaveText([/^Rijksmuseum/, /^Markt/]);
});
