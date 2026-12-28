import { expect } from "@playwright/test";
import changelog from "../../changelog.json" with { type: "json" };
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { admin, createUser, expectNoSidewaysScroll, logIn, test } from "../helpers.ts";

test.describe("in Dutch, in dark mode", () => {
  test.use({ locale: "nl-NL", colorScheme: "dark" });

  test("an admin opens the changelog from the menu and sees what is new, without sideways scrolling", async ({ page }) => {
    await logIn(page, admin.username, admin.password, nl);
    await page.getByRole("navigation").getByRole("link", { name: nl.changelog.title }).click();
    await expect(page).toHaveURL("/changelog");
    await expect(page.getByRole("heading", { name: nl.changelog.title })).toBeVisible();
    const rows = page.getByRole("main").getByRole("listitem");
    await expect(rows).toHaveCount(changelog.length);
    await expect(rows.first()).toContainText(changelog[0].nl);
    await expect(rows.last()).toContainText("ba65cdc");
    await expect(page.getByRole("region").last().getByRole("heading")).toHaveText("6 dec 2026");
    // GitHub Actions fills in what has no hash and builds the images with the run's commit; locally there is neither.
    const onGitHub = !!process.env.GITHUB_SHA;
    const unpublished = !onGitHub && changelog.some((entry) => !entry.hash);
    await expect(page.getByRole("heading", { name: nl.changelog.unpublished })).toHaveCount(unpublished ? 1 : 0);
    await expect(rows.first().getByText(nl.changelog.newest)).toHaveCount(onGitHub ? 1 : 0);
    await expectNoSidewaysScroll(page);
  });
});

test.describe("in English", () => {
  test.use({ locale: "en-GB" });

  test("the changelog is for admins only", async ({ page, request }, testInfo) => {
    await page.goto("/changelog");
    await expect(page).toHaveURL("/login");

    const user = await createUser(request, testInfo, "changelog");
    await logIn(page, user.username, user.password);
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("navigation").getByRole("link", { name: en.changelog.title })).toHaveCount(0);
    await page.goto("/changelog");
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(en.errors.forbidden);
    await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(0);
  });
});
