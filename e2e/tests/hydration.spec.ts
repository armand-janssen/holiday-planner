import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { admin, createTrip, createUser, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

// The time between the server's HTML and the page's scripts taking over: short on a fast
// machine, long on a slow phone. Until then a form is the browser's own.

test("a click made before the page's scripts have taken over waits for them", async ({ page }) => {
  // The scripts arrive late, as on a slow connection.
  await page.route("**/_next/static/**/*.js", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.goto("/login", { waitUntil: "commit" });
  await page.getByLabel(en.login.username).fill("nobody");
  await page.getByLabel(en.login.password).fill("not-the-password");
  await page.getByRole("button", { name: en.login.submit }).click();
  // The app's own answer: the click was not lost and did not become the browser's own submit.
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(en.errors.invalid_login);
  expect(new URL(page.url()).search).toBe("");
});

test("a button that is not React's, added after the page loaded, does not keep the page from being clicked", async ({ page }) => {
  // As a map library would add its controls. The scripts arrive late, so the button is there before React.
  await page.route("**/_next/static/**/*.js", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.addInitScript(() => {
    window.addEventListener("load", () => {
      const button = document.createElement("button");
      button.textContent = "Not from React";
      button.addEventListener("click", () => (button.textContent = "Clicked"));
      document.body.append(button);
    });
  });
  await page.goto("/login", { waitUntil: "commit" });
  await page.getByLabel(en.login.username).fill("nobody");
  await page.getByLabel(en.login.password).fill("not-the-password");
  await page.getByRole("button", { name: en.login.submit }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(en.errors.invalid_login);
  await page.getByRole("button", { name: "Not from React" }).click();
  await expect(page.getByRole("button", { name: "Clicked" })).toBeVisible();
});

test("what a script adds while the page is still loading, as a map does, does not keep the page from being clicked", async ({ page }) => {
  await page.route("**/_next/static/**/*.js", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  // A map that is quicker than the page: as soon as there is a body it adds a button of its own
  // and, as HTML text, a link (Leaflet writes its attribution that way).
  await page.addInitScript(() => {
    const watcher = new MutationObserver(() => {
      if (!document.body || document.readyState !== "loading") return;
      watcher.disconnect();
      const control = document.createElement("div");
      control.innerHTML = '<a href="#not-from-react">Link not from React</a>';
      const button = document.createElement("button");
      button.textContent = "Not from React";
      button.addEventListener("click", () => (button.textContent = "Clicked"));
      control.append(button);
      document.body.append(control);
    });
    watcher.observe(document, { childList: true, subtree: true });
  });
  await page.goto("/login", { waitUntil: "commit" });
  await page.getByLabel(en.login.username).fill("nobody");
  await page.getByLabel(en.login.password).fill("not-the-password");
  await page.getByRole("button", { name: en.login.submit }).click();
  // The app answered: the page was covered until React had the form, and uncovered after.
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(en.errors.invalid_login);
  expect(new URL(page.url()).search).toBe("");
  await expect(page.getByRole("link", { name: "Link not from React" })).toBeVisible();
  await page.getByRole("button", { name: "Not from React" }).click();
  await expect(page.getByRole("button", { name: "Clicked" })).toBeVisible();
});

test("a page that React never takes over is reported as such, by name", async ({ page }) => {
  await page.route("**/_next/static/**/*.js", (route) => route.abort());
  const reported = page.waitForEvent("pageerror", { timeout: 15_000 });
  await page.goto("/login");
  expect((await reported).message).toContain("coverUntilHydrated in e2e/helpers.ts: /login never hydrated");
  // The page stays covered: a click would fail on the cover, which says why.
  await expect(page.locator("[data-e2e]")).toHaveAttribute("data-e2e", /the page never hydrated/);
});

test.describe("before the page's scripts have taken over, without the tests' cover", () => {
  // What a user on a slow phone can do in that moment; the cover of e2e/helpers.ts would hide it.
  test.use({ hydrationCover: false });

  // The page's scripts arrive only when the test lets them: what it does before surely comes first,
  // also on a machine that is slow.
  async function holdScripts(page: Page) {
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/_next/static/**/*.js", async (route) => {
      await released;
      await route.continue();
    });
    return release;
  }

  test("the login form is not sent by Enter or its button, keeps what was typed, and logs in once the page is ready", async ({ page }) => {
    const letScriptsIn = await holdScripts(page);
    const reloads: string[] = [];
    page.on("request", (asked) => {
      if (asked.isNavigationRequest() && asked.method() === "POST") reloads.push(asked.url());
    });
    await page.goto("/login", { waitUntil: "commit" });
    const button = page.getByRole("button", { name: en.login.submit });
    await expect(button).toBeDisabled();
    await expect(page.locator("[data-e2e]")).toHaveCount(0);
    await page.getByLabel(en.login.username).fill(admin.username);
    await page.getByLabel(en.login.password).fill(admin.password);
    await page.getByLabel(en.login.password).press("Enter");
    await button.click({ force: true });
    await expect(button).toBeDisabled();

    letScriptsIn();
    await expect(button).toBeEnabled();
    expect(reloads).toEqual([]);
    await expect(page.getByLabel(en.login.username)).toHaveValue(admin.username);
    await expect(page.getByLabel(en.login.password)).toHaveValue(admin.password);
    await button.click();
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await expect(page.getByRole("button", { name: en.shell.logout })).toBeVisible();
  });

  test("a button outside a form looks not ready and cannot be pressed until the page is ready, and works after", async ({ page }) => {
    expect((await page.request.post("/api/auth/login", { data: admin })).status()).toBe(200);
    const letScriptsIn = await holdScripts(page);
    await page.goto("/", { waitUntil: "commit" });
    const logOut = page.getByRole("button", { name: en.shell.logout });
    await expect(logOut).toBeDisabled();
    // The not-ready look comes only after a moment, so a page that is ready in time never shows it.
    expect(await logOut.evaluate((button) => getComputedStyle(button).animationDuration)).toBe("0.5s");
    // After that moment (ended here at once: WebKit's clock can stand still in a test browser).
    await logOut.evaluate((button) => button.getAnimations().forEach((animation) => animation.finish()));
    await expect(logOut).toHaveCSS("opacity", "0.5");
    await logOut.click({ force: true });
    expect(new URL(page.url()).pathname).toBe("/");

    letScriptsIn();
    await expect(logOut).toBeEnabled();
    await expect(logOut).toHaveCSS("opacity", "1");
    // The press before did nothing: still logged in.
    expect((await page.request.get("/api/auth/me")).status()).toBe(200);
    await logOut.click();
    await expect(page).toHaveURL((url) => url.pathname === "/login");
  });

  test("a tab of the trip's page cannot be chosen until the page is ready, and can after", async ({ page, request }, testInfo) => {
    const user = await createUser(request, testInfo, "tabs-ready");
    expect((await page.request.post("/api/auth/login", { data: { username: user.username, password: user.password } })).status()).toBe(200);
    const tripUrl = await createTrip(page, "Zomer");
    const letScriptsIn = await holdScripts(page);
    await page.goto(tripUrl, { waitUntil: "commit" });
    const stays = page.getByRole("main").getByRole("tab", { name: en.stays.title, exact: true });
    await expect(stays).toBeDisabled();
    await stays.click({ force: true });
    // Still the first tab.
    await expect(page.getByRole("main").getByRole("tab", { name: en.timeline.title, exact: true })).toHaveAttribute("aria-selected", "true");

    letScriptsIn();
    await expect(stays).toBeEnabled();
    await stays.click();
    await expect(stays).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(`${tripUrl}?tab=stays`);
  });

  test("a link works before the page is ready, also one shown as a button: it needs no JavaScript", async ({ page }) => {
    expect((await page.request.post("/api/auth/login", { data: admin })).status()).toBe(200);
    // Never ready at all.
    await page.route("**/_next/static/**/*.js", (route) => route.abort());
    await page.goto("/");
    const newTrip = page.getByRole("main").getByRole("link", { name: new RegExp(`^(${en.trips.newTrip}|${en.trips.createFirst})$`) });
    await newTrip.click();
    await expect(page).toHaveURL((url) => url.pathname === "/trips/new");
    await expect(page.getByRole("heading", { name: en.trips.newTrip })).toBeVisible();
  });
});

test.describe("when the page's scripts never run", () => {
  test.use({ javaScriptEnabled: false });

  for (const path of ["/login", "/profile", "/users", "/trips/new"]) {
    test(`${path} says the app needs JavaScript and sends nothing that was typed`, async ({ page }) => {
      if (path !== "/login") expect((await page.request.post("/api/auth/login", { data: admin })).status()).toBe(200);
      await page.goto(path);
      // Not getByText: Playwright's text search skips <noscript>.
      const notice = page.getByRole("main").locator("noscript > *");
      await expect(notice).toBeVisible();
      await expect(notice).toHaveText(en.app.needsJavaScript);
      const form = page.getByRole("main").locator("form").first();
      // Should a form ever be sent without the app after all, what was typed stays out of the address.
      await expect(form).toHaveAttribute("method", "post");
      const fields = form.locator("input:not([type=hidden])");
      for (const input of await fields.all()) {
        await input.fill((await input.getAttribute("type")) === "date" ? "2026-07-04" : "typed-secret-1");
      }
      const sent: string[] = [];
      page.on("request", (asked) => {
        if (asked.isNavigationRequest()) sent.push(`${asked.method()} ${asked.url()}`);
      });
      await expect(form.locator("button[type=submit]")).toBeDisabled();
      // Enter in a field would send the form, but its button is disabled.
      await fields.last().press("Enter");
      await page.waitForLoadState("networkidle");
      expect(sent).toEqual([]);
      await expect(fields.first()).not.toHaveValue("");
    });
  }
});
