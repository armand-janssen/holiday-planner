import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const t = en.stays;
const main = (page: Page) => page.getByRole("main");
const button = (page: Page, name: string) => main(page).getByRole("button", { name, exact: true });
const rows = (page: Page) => main(page).getByRole("list", { name: t.options }).getByRole("listitem");
const named = (text: string, name: string) => text.replace("{name}", () => name);
/** The drives in the row of the option with this name. */
const drivesOf = (page: Page, name: string) => main(page).getByRole("group", { name: named(t.drivesOf, name), exact: true });
const place = (name: string, lat: number) => ({ name, lat, lon: 4.7 });

/** Logs a new user in with a trip from home and in it a stay with these options. Answers the addresses, and a way to ask the API. */
async function stayWithOptions(page: Page, user: { username: string; password: string }, [first, ...others]: { name: string; lat: number }[]) {
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const trip = await createTrip(page, "Zomer");
  const api = async (method: "POST" | "PUT", address: string, data: object) => {
    const response = await page.request.fetch(`/api${address}`, { method, data });
    expect(response.ok(), `${method} ${address}`).toBe(true);
    return response.json();
  };
  await api("PUT", `${trip}/home`, place("Thuis", 52.3));
  const { id, options } = await api("POST", `${trip}/stays`, { type: "camping", place: first, arrivalDate: "2026-07-12", departureDate: "2026-07-16" });
  const stay = `${trip}/stays/${id}`;
  const optionIds = [options[0].id as string];
  for (const place of others) optionIds.push((await api("POST", `${stay}/options`, { type: "hotel", place })).id);
  return { trip, stay, api, optionIds };
}

test("the drives of the options are compared on request; another option is chosen, and compared again the difference is with that one", async ({ page, request }, testInfo) => {
  // The fake OpenRouteService of the test stack: 100 km for every degree, at 90 km/h.
  const { trip, stay, api } = await stayWithOptions(page, await createUser(request, testInfo, "drives"), [place("Camping A", 52.4), place("Hotel B", 52.6)]);
  await api("POST", `${trip}/crossings`, { from: place("Kiel", 52.7), to: place("Oslo", 53), departureDate: "2026-07-16", arrivalDate: "2026-07-17" });
  let asked = 0;
  page.on("request", (each) => (asked += Number(each.url().endsWith("/options/drives"))));
  await page.goto(stay);
  await expect(drivesOf(page, "Camping A")).toHaveText("From Thuis–To Kiel–");
  expect(asked).toBe(0);
  await button(page, t.compareDrives).click();
  await expect(main(page).getByRole("status").filter({ hasText: t.drivesThere })).toBeVisible();
  await expect(drivesOf(page, "Camping A")).toHaveText("From Thuis10.0 km7 minTo Kiel30.0 km20 min");
  await expect(drivesOf(page, "Hotel B")).toHaveText(`From Thuis30.0 km20 minTo Kiel10.0 km7 min${t.driveDifference}0.0 km0 min`);

  // Without a home there is only the harbour to compare by.
  expect((await page.request.delete(`/api${trip}/home`, { data: {} })).status()).toBe(204);
  await page.goto(stay);
  await button(page, t.compareDrives).click();
  await expect(drivesOf(page, "Hotel B")).toHaveText(`To Kiel10.0 km7 min${t.driveDifference}−20.0 km−13 min`);
  await button(page, named(t.chooseNamed, "Hotel B")).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hotel B");
  // Another choice is another comparison: nothing is asked until the button is pressed.
  await expect(drivesOf(page, "Camping A")).toHaveText(`To Kiel–${t.driveDifference}–`);
  expect(asked).toBe(2);
  await button(page, t.compareDrives).click();
  await expect(drivesOf(page, "Camping A")).toHaveText(`To Kiel30.0 km20 min${t.driveDifference}+20.0 km+13 min`);
  await expect(drivesOf(page, "Hotel B")).toHaveText("To Kiel10.0 km7 min");
  await expectNoSidewaysScroll(page);
});

test("no row moves when the drives come, with ten options, long names and long drives, also on the narrowest screen", async ({ page, request }, testInfo) => {
  const names = Array.from({ length: 10 }, (_, index) => `Option ${index} ${index % 2 ? "Donaudampfschifffahrt".repeat(3) : ""}`.trim());
  const { trip, stay, api, optionIds } = await stayWithOptions(page, await createUser(request, testInfo, "drivesrows"), names.map((name, index) => place(name, 52.4 + index / 100)));
  await api("POST", `${trip}/crossings`, { from: place(`Kiel ${"Schwedenkai".repeat(5)}`, 52.7), to: place("Oslo", 53), departureDate: "2026-07-16", arrivalDate: "2026-07-17" });
  // Held back, so what shows meanwhile is measured too; one of every kind of answer, and nothing is asked of the routing service.
  let release = () => {};
  let held = Promise.resolve();
  await page.route("**/options/drives", async (route) => {
    await held;
    const long = { distanceMeters: 1234500, durationSeconds: 45_240 };
    const after = (index: number) =>
      index === 3 ? { status: "unavailable" } : index === 4 ? { status: "no_route" } : { distanceMeters: 1_000_000 * (index % 3), durationSeconds: 36_000 * (index % 3) };
    await route.fulfill({ json: optionIds.map((optionId, index) => ({ optionId, before: long, after: after(index) })) });
  });
  const tops = () => rows(page).evaluateAll((all) => all.map((row) => row.getBoundingClientRect()).map(({ top, height }) => [top + scrollY, height].map(Math.round)));
  for (const width of [page.viewportSize()!.width, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(stay);
    await expect(rows(page)).toHaveCount(10);
    const before = await tops();
    held = new Promise((resolve) => (release = resolve));
    await button(page, t.compareDrives).click();
    await expect(main(page).getByText(t.calculatingDrives)).toBeVisible();
    expect(await tops()).toEqual(before);
    release();
    await expect(main(page).getByText(t.someDrivesUnavailable)).toBeVisible();
    await expect(drivesOf(page, names[3]!)).toContainText(en.legs.unavailable);
    await expect(drivesOf(page, names[4]!)).toContainText(en.legs.noRoute);
    expect(await tops()).toEqual(before);
    await expectNoSidewaysScroll(page);
  }
});
