import { expect } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { admin, createUser, logIn, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

// The one public check (NFR-30): only "ok", nothing about what is behind it. With the database
// down it answers 503 "unavailable"; the test stack cannot take its database away for that.
test("the public health check answers only ok, without a login", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("text/plain; charset=utf-8");
  expect(await response.text()).toBe("ok");
});

test("an admin opens the status page and sees the API and the database as reachable, without sideways scrolling", async ({ page }) => {
  await logIn(page, admin.username, admin.password);
  const link = page.getByRole("navigation").getByRole("link", { name: en.status.title });
  await expect(link).toBeEnabled();
  await link.click();
  await expect(page).toHaveURL("/status");
  await expect(page.getByRole("heading", { name: en.status.title })).toBeVisible();
  await expect(page.getByText(en.status.apiReachable, { exact: true })).toBeVisible();
  await expect(page.getByText(en.status.databaseReachable, { exact: true })).toBeVisible();
  // On GitHub Actions the images are built with the run's commit; locally there is none.
  const commit = process.env.GITHUB_SHA;
  await expect(page.getByText(commit ? en.status.version.replace("{version}", commit) : en.status.versionUnknown, { exact: true })).toBeVisible();

  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});

test("the status page is for admins only", async ({ page, request }, testInfo) => {
  await page.goto("/status");
  await expect(page).toHaveURL("/login");

  const user = await createUser(request, testInfo, "status");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("navigation").getByRole("link", { name: en.status.title })).toHaveCount(0);
  await page.goto("/status");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(en.errors.forbidden);
  await expect(page.getByRole("main")).not.toContainText(en.status.apiReachable);
  await expect(page.getByRole("main")).not.toContainText(en.status.databaseReachable);
  await expect(page.getByRole("main")).not.toContainText(en.status.version.split("{")[0]);
  await expect(page.getByRole("main")).not.toContainText(en.status.versionUnknown);
});
