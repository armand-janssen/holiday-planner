import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { admin, logIn, test } from "../helpers.ts";

async function expectLanguage(page: Page, lang: string, messages: typeof en) {
  // A page error here means the browser did not accept the server's HTML as it was.
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));
  // Until the network is idle: React reports HTML it does not accept only once its scripts have run.
  // The login page: public, like the status page used to be (NFR-30).
  await page.goto("/login", { waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveAttribute("lang", lang);
  await expect(page).toHaveTitle(messages.app.name);
  await expect(page.getByRole("banner").getByRole("link", { name: messages.app.name })).toBeVisible();
  await expect(page.getByRole("heading", { name: messages.login.title })).toBeVisible();
  await expect(page.getByLabel(messages.login.username)).toBeVisible();
  expect(pageErrors).toEqual([]);
}

test.describe("with a Dutch browser", () => {
  test.use({ locale: "nl-NL" });

  test("the app is in Dutch", async ({ page }) => {
    await expectLanguage(page, "nl", nl);
  });
});

test("the first HTML from the server is already in the browser's language", async ({ request }) => {
  const response = await request.get("/login", { headers: { "accept-language": "nl-NL,nl;q=0.9" } });
  const html = await response.text();
  expect(html).toContain('<html lang="nl"');
  expect(html).toContain(nl.login.title);
  expect(html).not.toContain(`>${en.login.title}<`);
});

test.describe("with an English browser", () => {
  test.use({ locale: "en-GB" });

  test("the app is in English", async ({ page }) => {
    await expectLanguage(page, "en", en);
  });
});

test.describe("with a browser in another language", () => {
  test.use({ locale: "fr-FR" });

  test("the app falls back to English", async ({ page }) => {
    await expectLanguage(page, "en", en);
  });
});

test("the login page shows the pin mark with the app's name, and links an icon for the browser tab that needs no login", async ({ page, request }) => {
  await page.goto("/login");
  const mark = 'svg[data-block="app-logo"]';
  await expect(page.getByRole("banner").getByRole("link", { name: en.app.name, exact: true }).locator(mark)).toBeVisible();
  await expect(page.getByRole("main").locator(mark)).toBeVisible();
  await expect(page.getByRole("main").getByText(en.app.name, { exact: true })).toBeVisible();
  const icon = await page.locator('link[rel="icon"]').getAttribute("href");
  const answer = await request.get(icon!, { maxRedirects: 0 });
  expect(answer.status()).toBe(200);
  expect(answer.headers()["content-type"]).toContain("image/svg+xml");
});

/** Brightness (0 = black, 765 = white) of the page's background and of its text. */
async function brightness(page: Page) {
  await page.goto("/login");
  return page.evaluate(() => {
    const sum = (color: string) =>
      (color.match(/[\d.]+/g) ?? []).slice(0, 3).reduce((total, part) => total + Number(part), 0);
    const style = getComputedStyle(document.documentElement);
    return { background: sum(style.backgroundColor), text: sum(style.color) };
  });
}

test.describe("with the device in dark mode", () => {
  test.use({ colorScheme: "dark" });

  test("the app is dark", async ({ page }) => {
    const { background, text } = await brightness(page);
    expect(background).toBeLessThan(150);
    expect(text).toBeGreaterThan(600);
  });
});

test.describe("with the device in light mode", () => {
  test.use({ colorScheme: "light" });

  test("the app is light", async ({ page }) => {
    const { background, text } = await brightness(page);
    expect(background).toBeGreaterThan(600);
    expect(text).toBeLessThan(150);
  });
});

test.describe("on a screen 390 px wide", () => {
  test.use({ viewport: { width: 390, height: 844 }, locale: "nl-NL" });

  test("the frame does not scroll sideways", async ({ page }) => {
    // The admin's frame has the most links.
    await logIn(page, admin.username, admin.password, nl);
    await expect(page).toHaveURL("/");
    await page.goto("/status");
    await expect(page.getByRole("navigation").getByRole("link", { name: nl.status.title })).toBeVisible();
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(clientWidth).toBe(390);
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });
});
