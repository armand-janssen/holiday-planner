import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, expectTabsFit, logIn, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const main = (page: Page) => page.getByRole("main");
const map = (page: Page) => main(page).getByRole("region", { name: en.map.label });

// A theme is a whole look (FR-74), each its own (#99): the corners of its buttons, of the map's frame and of the map's zoom
// buttons, and its page's background, a gradient or a pattern (the first CSS function of the page's background image), or
// plain: one colour, no image.
const themes = [
  { theme: "default", button: "9999px", map: "12px", zoom: "4px", background: "linear-gradient" },
  { theme: "beach", button: "9999px", map: "16px", zoom: "6px", background: "linear-gradient" },
  { theme: "forest", button: "6px", map: "8px", zoom: "4px", background: "radial-gradient" },
  { theme: "mountains", button: "4px", map: "6px", zoom: "2px", background: "repeating-radial-gradient" },
  { theme: "sunset", button: "9999px", map: "16px", zoom: "4px", background: "linear-gradient" },
  { theme: "camping", button: "6px", map: "12px", zoom: "4px", background: "repeating-linear-gradient" },
  { theme: "river", button: "8px", map: "12px", zoom: "6px", background: "linear-gradient" },
  { theme: "desert", button: "0px", map: "4px", zoom: "0px", background: "linear-gradient" },
  // The themes of #105.
  { theme: "coast", button: "9999px", map: "16px", zoom: "6px", background: "plain" },
  { theme: "vineyard", button: "9999px", map: "12px", zoom: "4px", background: "plain" },
  { theme: "safari", button: "9999px", map: "8px", zoom: "4px", background: "radial-gradient" },
  { theme: "city", button: "6px", map: "8px", zoom: "4px", background: "plain" },
  { theme: "winter", button: "8px", map: "12px", zoom: "6px", background: "plain" },
  { theme: "night", button: "0px", map: "6px", zoom: "2px", background: "plain" },
  { theme: "roadtrip", button: "0px", map: "4px", zoom: "0px", background: "plain" },
  { theme: "aurora", button: "0px", map: "6px", zoom: "2px", background: "linear-gradient" },
];

/** The colour a colour token of the theme has now, as the browser writes it (rgb). */
const tokenColour = (page: Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.body.appendChild(document.createElement("div"));
    probe.style.backgroundColor = `var(--chakra-colors-${name})`;
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  }, token);

for (const { theme, button, map: mapCorners, zoom, background } of themes) {
  test(`the trip page in the ${theme} theme has its buttons' shape, the map's frame on its light tiles, its page background and cards apart from the page, its tabs work, in light and dark mode, without scrolling sideways`, async ({ page, request }, testInfo) => {
    const user = await createUser(request, testInfo, "look");
    await logIn(page, user.username, user.password);
    await expect(page).toHaveURL("/");
    expect((await page.request.put("/api/auth/me", { data: { theme } })).status()).toBe(200);
    const tripUrl = await createTrip(page, "Zomer");
    expect((await page.request.put(`/api${tripUrl}/home`, { data: { name: "Thuis", lat: 52.08, lon: 4.3 } })).status()).toBe(200);
    const stay = { type: "camping", place: { name: "Camping De Berk", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
    expect((await page.request.post(`/api${tripUrl}/stays`, { data: stay })).status()).toBe(201);

    const pageColours: string[] = [];
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(tripUrl);
      await expect(map(page).locator("img.leaflet-tile-loaded").first()).toBeVisible();

      // The theme's button shape (Chakra's full radius for a pill, whatever the button's height) and the map's frame.
      await expect(main(page).getByRole("button", { name: en.trips.edit, exact: true })).toHaveCSS("border-radius", button);
      await expect(map(page)).toHaveCSS("border-radius", mapCorners);
      await expect(map(page).locator(".leaflet-bar")).toHaveCSS("border-radius", zoom);
      // The tiles are the light ones in both modes: nothing darkens them.
      await expect(map(page).locator(".leaflet-tile-pane")).toHaveCSS("filter", "none");
      // The page's background: a gradient or a pattern over the page's own colour, drawn in the page's edge colour; or plain.
      const backgroundImage = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundImage);
      if (background === "plain") expect(backgroundImage).toBe("none");
      else {
        expect(backgroundImage.startsWith(`${background}(`), backgroundImage).toBe(true);
        expect(backgroundImage).toContain(await tokenColour(page, "bg-page-edge"));
      }
      const pageColour = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
      pageColours.push(pageColour);
      // A card has a colour of its own: painted, and apart from both colours of the page, also in dark mode.
      const card = main(page).locator('section[data-block="section-card"]').first();
      await expect(card).toBeVisible();
      const cardColour = await card.evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(cardColour).not.toBe("rgba(0, 0, 0, 0)");
      expect([pageColour, await tokenColour(page, "bg-page-edge")]).not.toContain(cardColour);

      await expectNoSidewaysScroll(page);
      await expectTabsFit(page);
      const shown = (await map(page).boundingBox())!;
      const { scrollHeight, clientHeight } = await page.evaluate(() => ({ scrollHeight: document.documentElement.scrollHeight, clientHeight: document.documentElement.clientHeight }));
      // On a phone the map stays on the first screen (#67); on a wide screen the page does not scroll (#68).
      if (testInfo.project.name === "phone") expect(shown.y + shown.height).toBeLessThanOrEqual(clientHeight);
      else expect(scrollHeight).toBeLessThanOrEqual(clientHeight);

      // The tabs work, once the page is ready.
      await expect(main(page).getByRole("tab", { name: en.stays.title, exact: true })).toBeEnabled();
      await openTab(page, en.stays.title);
      await expect(main(page).getByRole("tabpanel", { name: en.stays.title, exact: true }).getByText("Camping De Berk").first()).toBeVisible();
      await expectNoSidewaysScroll(page);
    }
    // The page follows the mode: its colour in dark mode is not its light one.
    expect(pageColours[1]).not.toBe(pageColours[0]);
  });
}

// A page longer than the screen (#99): the gradient is one screen high and ends in the colour that paints the rest of the
// page, so no band shows where it stops.
for (const theme of ["default", "desert"]) {
  test(`in the ${theme} theme a stay's page longer than the screen continues the gradient's last colour below it, in light and dark mode`, async ({ page, request }, testInfo) => {
    const user = await createUser(request, testInfo, "long");
    await logIn(page, user.username, user.password);
    await expect(page).toHaveURL("/");
    expect((await page.request.put("/api/auth/me", { data: { theme } })).status()).toBe(200);
    const tripUrl = await createTrip(page, "Zomer");
    // A stay of ten nights: its day plan has a row a day.
    const stay = { type: "camping", place: { name: "Camping De Berk", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-04", departureDate: "2026-07-14" };
    const answer = await page.request.post(`/api${tripUrl}/stays`, { data: stay });
    expect(answer.status()).toBe(201);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(`${tripUrl}/stays/${(await answer.json()).id}`);
      await expect(main(page).getByRole("heading", { name: "Camping De Berk" })).toBeVisible();
      const { scrollHeight, clientHeight, image, size, repeat } = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        return {
          scrollHeight: document.documentElement.scrollHeight,
          clientHeight: document.documentElement.clientHeight,
          image: style.backgroundImage,
          size: style.backgroundSize,
          repeat: style.backgroundRepeat,
        };
      });
      expect(scrollHeight).toBeGreaterThan(clientHeight);
      // One screen high and not repeated, over a layer of one colour everywhere: the gradient's own last colour.
      const colours = image.match(/rgb\(\d+, \d+, \d+\)/g) ?? [];
      expect(colours).toHaveLength(4);
      expect(new Set(colours.slice(1))).toEqual(new Set([await tokenColour(page, "bg-page-edge")]));
      expect(colours[0]).not.toBe(colours[1]);
      const screenHigh = size.match(/^100% (\d+(?:\.\d+)?)px, auto$/);
      expect(screenHigh ? Number(screenHigh[1]) : size).toBe(clientHeight);
      expect(repeat).toBe("no-repeat");
    }
  });
}

test("the trip page's title in camping and vineyard is as much larger as their heading scale, for their fonts' small lowercase letters (#115)", async ({ page, request }, testInfo) => {
  const user = await createUser(request, testInfo, "look");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Zomer");
  const titleSize = async (theme: string) => {
    expect((await page.request.put("/api/auth/me", { data: { theme } })).status()).toBe(200);
    await page.goto(tripUrl);
    const title = main(page).getByRole("heading", { level: 1, name: "Zomer" });
    await expect(title).toHaveCSS("font-family", theme === "default" ? /^Inter/ : /^"?(Caveat|Cormorant Garamond)/);
    return parseFloat(await title.evaluate((element) => getComputedStyle(element).fontSize));
  };
  const standard = await titleSize("default");
  expect((await titleSize("camping")) / standard).toBeCloseTo(1.4, 2);
  expect((await titleSize("vineyard")) / standard).toBeCloseTo(1.35, 2);
});
