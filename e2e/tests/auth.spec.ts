import { expect } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { admin, createUser, expectNoSidewaysScroll, logIn, test } from "../helpers.ts";

test("a protected page sends an anonymous visitor to the login page", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL("/login");
  await expect(page.getByRole("heading", { name: en.login.title })).toBeVisible();
  await expect(page.getByRole("button", { name: en.shell.logout })).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  await page.goto("/trips/1");
  await expect(page).toHaveURL("/login");
});

test("log in, see the empty trip list, log out", async ({ page }) => {
  // Typed the way a phone keyboard would: with a capital and a space.
  await logIn(page, " Admin", admin.password);
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: en.trips.title })).toBeVisible();
  await expect(page.getByText(en.trips.empty, { exact: true })).toBeVisible();
  await expectNoSidewaysScroll(page);

  // The session holds across page loads, and the login page is not for someone who is logged in.
  await page.goto("/login");
  await expect(page).toHaveURL("/");

  await page.getByRole("button", { name: en.shell.logout }).click();
  await expect(page).toHaveURL("/login");
  await expect(page.getByRole("button", { name: en.shell.logout })).toHaveCount(0);

  await page.goto("/");
  await expect(page).toHaveURL("/login");
  // The status page is not public (NFR-30).
  await page.goto("/status");
  await expect(page).toHaveURL("/login");
});

test("a wrong password and an unknown username show the same message", async ({ page }) => {
  await logIn(page, admin.username, "not-the-password");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(en.errors.invalid_login);
  await expect(page).toHaveURL("/login");
  await expectNoSidewaysScroll(page);

  await logIn(page, "nobody", admin.password);
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(en.errors.invalid_login);
});

test("the session cookie cannot be read by scripts in the page", async ({ page, context }) => {
  await logIn(page, admin.username, admin.password);
  await expect(page).toHaveURL("/");
  expect(await page.evaluate(() => document.cookie)).not.toContain("session");
  const cookie = (await context.cookies()).find(({ name }) => name === "session");
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", secure: false });
});

test("an X-Forwarded-For the visitor sends himself does not get around the login lock", async ({ request }, testInfo) => {
  // Users of this test's own, so no other test is locked out.
  const user = await createUser(request, testInfo, "xff");
  const api = `http://localhost:${process.env.TEST_API_PORT ?? 3721}/auth/login`;
  const logInAs = async (username: string, password: string, headers: Record<string, string> = {}, url = "/api/auth/login") =>
    (await request.post(url, { data: { username, password }, headers })).status();

  // Another made-up address on every attempt: still locked after ten.
  for (let failed = 0; failed < 10; failed++) {
    expect(await logInAs(user.username, "not-the-password", { "x-forwarded-for": `198.51.100.${failed}` })).toBe(401);
  }
  expect(await logInAs(user.username, user.password, { "x-forwarded-for": "198.51.100.99" })).toBe(429);
  expect(await logInAs(user.username, user.password)).toBe(429);

  // Ten failures with someone else's address do not lock that address: it never reached the API,
  // which, asked directly from that address, lets the right password in.
  const other = await createUser(request, testInfo, "xff-other");
  const victimAddress = { "x-forwarded-for": "203.0.113.61" };
  for (let failed = 0; failed < 10; failed++) {
    expect(await logInAs(other.username, "not-the-password", victimAddress)).toBe(401);
  }
  expect(await logInAs(other.username, other.password, victimAddress, api)).toBe(200);
});

test("an X-Forwarded-For the visitor sends himself does not get around the lock on the current password", async ({ request }, testInfo) => {
  const user = await createUser(request, testInfo, "xff-me");
  expect((await request.post("/api/auth/login", { data: { username: user.username, password: user.password } })).status()).toBe(200);
  const change = async (address: string) =>
    (
      await request.put("/api/auth/me", {
        data: { currentPassword: "not-the-password", newPassword: "a-new-password-1" },
        headers: { "x-forwarded-for": address },
      })
    ).status();
  for (let failed = 0; failed < 10; failed++) expect(await change(`198.51.100.${failed}`)).toBe(400);
  expect(await change("198.51.100.99")).toBe(429);
});

test.describe("with a Dutch browser in dark mode", () => {
  test.use({ locale: "nl-NL", colorScheme: "dark" });

  test("the login page is in Dutch and dark, and so is the message for a failed login", async ({ page }) => {
    await logIn(page, admin.username, "not-the-password", nl);
    await expect(page.getByRole("heading", { name: nl.login.title })).toBeVisible();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(nl.errors.invalid_login);
    const background = await page.evaluate(() =>
      (getComputedStyle(document.documentElement).backgroundColor.match(/[\d.]+/g) ?? [])
        .slice(0, 3)
        .reduce((total, part) => total + Number(part), 0),
    );
    expect(background).toBeLessThan(150);
  });

  test("after ten failed logins the login page says in Dutch that there were too many attempts", async ({ page }, testInfo) => {
    // A username of its own per browser: the lock must not reach the admin that the other
    // tests log in with, nor this same test in the other browser.
    const username = `locked-out-${testInfo.project.name}`;
    const alert = page.getByRole("main").getByRole("alert");
    for (let attempt = 0; attempt < 10; attempt++) {
      await logIn(page, username, "not-the-password", nl);
      await expect(alert).toHaveText(nl.errors.invalid_login);
    }
    await logIn(page, username, "not-the-password", nl);
    await expect(alert).toHaveText(nl.errors.too_many_attempts);
    await expect(page).toHaveURL("/login");
    await expectNoSidewaysScroll(page);
  });
});

// The server's fail2ban filter (scripts/setup-server.sh, fail2ban_filter) finds a failed login in
// Caddy's access log by this response header, which Next.js sets on what the web app forwards to
// the API. When a Next.js update drops or changes it, the ban stops silently: this test says so.
test("a wrong login through the web app answers 401 and names the API's /auth/login in x-middleware-rewrite", async ({ request }, testInfo) => {
  const response = await request.post("/api/auth/login", {
    data: { username: `rewrite-header-${testInfo.project.name}`, password: "not-the-password" },
  });
  expect(response.status()).toBe(401);
  expect(response.headers()["x-middleware-rewrite"]).toMatch(/^[a-z]+:\/\/[^/?]*\/auth\/login$/);
});
