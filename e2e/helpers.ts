import { expect, test as base, type APIRequestContext, type Browser, type Locator, type Page, type TestInfo } from "@playwright/test";
import en from "../locales/en.json" with { type: "json" };

/**
 * Runs in every page before its own scripts. Until React has taken over the server's HTML, a
 * click is the browser's own: a link loads the whole page and a form is submitted without the
 * app. A user waits that moment without noticing; a test does not. So the page is covered
 * until then, and Playwright, which only clicks what it can reach, waits for the cover to go.
 */
function coverUntilHydrated() {
  const cover = document.createElement("div");
  cover.style.cssText = "position:fixed;inset:0;z-index:2147483647";
  // Playwright names the element that is in the way when a click times out.
  cover.dataset.e2e = "coverUntilHydrated in e2e/helpers.ts: waiting for React to take over the page";
  // React leaves a property on every element it has taken over.
  const takenOver = (element: Element) => Object.keys(element).some((key) => key.startsWith("__reactProps$"));
  // Only what the server sent counts. What a script makes (a map's own buttons, and the links it
  // writes inside them as HTML) is never React's to take over, whenever it is added: such an
  // element, or one around it, was made with createElement, which the browser never uses for the
  // server's HTML.
  const madeByScript = new WeakSet<Element>();
  const createElement = Document.prototype.createElement;
  Document.prototype.createElement = function (this: Document, ...args: Parameters<Document["createElement"]>) {
    const element = createElement.apply(this, args);
    madeByScript.add(element);
    return element;
  } as Document["createElement"];
  const fromServer = (element: Element) => {
    for (let around: Element | null = element; around; around = around.parentElement) {
      if (madeByScript.has(around)) return false;
    }
    return true;
  };
  const deadline = Date.now() + 10_000;
  const check = () => {
    // Not before the whole document is there: until then more of the server's elements can come.
    const waitingFor =
      document.readyState === "loading" ||
      [...document.querySelectorAll("a, button, form")].some((element) => fromServer(element) && !takenOver(element));
    if (!waitingFor) {
      Document.prototype.createElement = createElement;
      return cover.remove();
    }
    if (!cover.isConnected) document.documentElement?.append(cover);
    if (Date.now() > deadline) {
      // The cover stays, so the test fails here and not on something that only looks like an app failure.
      cover.dataset.e2e = "coverUntilHydrated in e2e/helpers.ts: the page never hydrated";
      throw new Error(
        `coverUntilHydrated in e2e/helpers.ts: ${location.pathname} never hydrated within 10 s. ` +
          "Either the page's scripts failed, or React no longer marks its elements with __reactProps$.",
      );
    }
    // Not requestAnimationFrame: that stands still in a page that is not being shown.
    setTimeout(check, 20);
  };
  check();
}

// What the pages of the running test asked from anywhere but this machine. A worker runs one test at a time.
const askedOutside: string[] = [];
// What the pages' Content-Security-Policy refused, as the browser logs it.
const refusedByPolicy: string[] = [];
// Whether the running test's pages get the cover: see `hydrationCover`.
let coverPages = true;

/**
 * The `test` of every spec: Playwright's own, with every page waiting for the app before it is
 * clicked (see `coverUntilHydrated`), also in the browsers a test opens itself. And no test may
 * reach the real tile server, Google or any other outside service: a test whose pages ask
 * anything from another machine fails, and so does one where the page's Content-Security-Policy
 * refused something.
 */
export const test = base.extend<{ hydrationCover: boolean; coverPagesOrNot: void; nothingAskedOutside: void; nothingRefusedByPolicy: void }, { browser: Browser }>({
  // `test.use({ hydrationCover: false })`: only for a test of what a user can do before the page is ready.
  hydrationCover: [true, { option: true }],
  browser: [
    async ({ browser }, use) => {
      // Playwright's own `page` comes from here too; tests/hydration.spec.ts ("a page that React never takes over…") fails when it stops doing so.
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await newContext(options);
        if (coverPages) await context.addInitScript(coverUntilHydrated);
        context.on("request", (asked) => {
          const url = new URL(asked.url());
          if (url.protocol.startsWith("http") && url.hostname !== "localhost") askedOutside.push(asked.url());
        });
        // Chromium ("… violates the following Content Security Policy directive") and WebKit ("Refused to … of the Content Security Policy").
        context.on("console", (message) => {
          if (message.type() === "error" && /Content Security Policy/i.test(message.text())) refusedByPolicy.push(message.text());
        });
        return context;
      };
      await use(browser);
    },
    { scope: "worker" },
  ],
  // Automatic, so it is set up before the test's pages are made.
  coverPagesOrNot: [
    async ({ hydrationCover }, use) => {
      coverPages = hydrationCover;
      await use();
    },
    { auto: true },
  ],
  nothingAskedOutside: [
    async ({}, use) => {
      askedOutside.length = 0;
      await use();
      expect(askedOutside).toEqual([]);
    },
    { auto: true },
  ],
  nothingRefusedByPolicy: [
    async ({}, use) => {
      refusedByPolicy.length = 0;
      await use();
      expect(refusedByPolicy).toEqual([]);
    },
    { auto: true },
  ],
});

// The admin that docker-compose.test.yml gives the API. Tests leave it as it is.
export const admin = { username: "admin", password: "test-admin-password" };

/** The POI categories the database starts with, by code: their English and Dutch names, in their order. */
export const poiCategories = {
  museum: { en: "Museum", nl: "Museum" },
  sight: { en: "Sight", nl: "Bezienswaardigheid" },
  town: { en: "Town or village", nl: "Stad of dorp" },
  nature: { en: "Nature", nl: "Natuur" },
  viewpoint: { en: "Viewpoint", nl: "Uitzichtpunt" },
  beach: { en: "Beach", nl: "Strand" },
  activity: { en: "Activity", nl: "Activiteit" },
  restaurant: { en: "Restaurant", nl: "Restaurant" },
  cafe: { en: "Café", nl: "Café" },
  winery: { en: "Winery", nl: "Wijnhuis" },
  supermarket: { en: "Supermarket", nl: "Supermarkt" },
  shop: { en: "Shop", nl: "Winkel" },
  parking: { en: "Parking", nl: "Parkeerplaats" },
  other: { en: "Other", nl: "Anders" },
};

/** The start of the names of the categories a test adds: everyone has them while that test runs. */
export const addedCategory = "E2E";
/** The options of a choice of category, without those that a test next to this one has added. */
export const categoryOptions = (field: Locator) => field.locator("option").filter({ hasNotText: new RegExp(`^${addedCategory} `) });

/**
 * A username that no other test, browser or earlier run has: users cannot be deleted. By chance, not by the
 * time: two workers can ask in the same millisecond. At most 30 characters, so a prefix has at most 13.
 */
export const newUsername = (testInfo: TestInfo, prefix: string) =>
  `${prefix}-${testInfo.project.name}-${crypto.randomUUID().slice(0, 8)}`;

/** A user of the test's own, made by the admin through the API. */
export async function createUser(request: APIRequestContext, testInfo: TestInfo, prefix: string) {
  const user = { username: newUsername(testInfo, prefix), name: `Tester ${prefix}`, password: "test-user-password" };
  expect((await request.post("/api/auth/login", { data: admin })).status()).toBe(200);
  expect((await request.post("/api/users", { data: user })).status()).toBe(201);
  expect((await request.post("/api/auth/logout", { data: {} })).status()).toBe(204);
  return user;
}

export async function logIn(page: Page, username: string, password: string, messages = en) {
  await page.goto("/login");
  await page.getByLabel(messages.login.username).fill(username);
  await page.getByLabel(messages.login.password).fill(password);
  await page.getByRole("button", { name: messages.login.submit }).click();
}

/**
 * Neither the page nor the open tab panel scrolls sideways. On a wide screen a tab panel scrolls inside
 * itself, so what is too wide in it does not make the page wider: it is measured on its own.
 */
export async function expectNoSidewaysScroll(page: Page) {
  const widths = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('[role="tabpanel"]:not([hidden])')].map((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    })),
  );
  for (const { scrollWidth, clientWidth } of widths) expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

/** Every tab of the trip's page shows its whole icon and its name inside itself, with room between the names, and all of them fit without scrolling the list. */
export async function expectTabsFit(page: Page) {
  const list = page.getByRole("main").getByRole("tablist");
  const { scrollWidth, clientWidth, tabs } = await list.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    tabs: [...element.querySelectorAll('[role="tab"]')].map((tab) => {
      const text = document.createRange();
      text.selectNodeContents([...tab.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)!);
      const [box, name] = [tab.getBoundingClientRect(), text.getBoundingClientRect()];
      return { icon: tab.querySelector("svg")!.getBoundingClientRect().width, left: box.left, right: box.right, nameLeft: name.left, nameRight: name.right };
    }),
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  expect(tabs).toHaveLength(5);
  for (const [index, tab] of tabs.entries()) {
    expect(tab.icon).toBeCloseTo(16, 0);
    expect(tab.nameLeft).toBeGreaterThanOrEqual(tab.left);
    expect(tab.nameRight).toBeLessThanOrEqual(tab.right);
    if (index > 0) expect(tab.nameLeft - tabs[index - 1]!.nameRight).toBeGreaterThanOrEqual(8);
  }
}

/** The short fields of a form row (`FormRow`): next to each other on a wide screen, under each other on a phone (#68). */
export async function expectFormRow(page: Page, fields: Locator[]) {
  const boxes = await Promise.all(fields.map(async (field) => (await field.boundingBox())!));
  const phone = page.viewportSize()!.width < 768;
  for (const [index, box] of boxes.slice(1).entries()) {
    const before = boxes[index]!;
    if (phone) expect(box.y).toBeGreaterThanOrEqual(before.y + before.height);
    else {
      expect(box.y).toBe(before.y);
      expect(box.x).toBeGreaterThanOrEqual(before.x + before.width);
    }
  }
}

/** A trip of the user logged in on `page`, made through the API. Answers its address. */
export async function createTrip(page: Page, name: string) {
  const created = await page.request.post("/api/trips", {
    data: { name, startDate: "2026-07-04", endDate: "2026-07-18", travelMode: "car" },
  });
  expect(created.status()).toBe(201);
  return `/trips/${(await created.json()).id}`;
}

/** Turns edit mode on on the trip's page: the form, and the buttons to delete the trip and to change its header photo and its home. */
export async function openEditMode(page: Page) {
  await page.getByRole("main").getByRole("button", { name: en.trips.edit, exact: true }).click();
  await expect(page.getByRole("main").getByLabel(en.trips.startDate, { exact: true })).toBeVisible();
}

/**
 * Opens the tab with this name on the trip's page (#68): the timeline, the route, the stays, the
 * POIs or the sharing. Only the chosen tab's panel is shown; the others are hidden, so what is in them is not
 * found by role until their tab is opened.
 */
export async function openTab(page: Page, name: string) {
  const tab = page.getByRole("main").getByRole("tab", { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  // The tab is selected a moment before the panel that was shown is hidden: until then both panels are shown.
  await expect(page.getByRole("main").getByRole("tabpanel")).toHaveCount(1);
  await expect(page.getByRole("main").getByRole("tabpanel", { name, exact: true })).toBeVisible();
}

/**
 * Every row of `rows` has its own visible link to Google Maps, named "Open in Google Maps: <place>".
 * A row's text no longer shows it: in the default theme the link is its icon alone (FR-74).
 */
export async function expectGoogleMapsLinkInEachRow(rows: Locator) {
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index++)
    await expect(rows.nth(index).getByRole("link", { name: new RegExp(`^${en.map.openInGoogleMaps}: `) })).toBeVisible();
}
