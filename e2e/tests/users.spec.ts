import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { admin, createUser, expectNoSidewaysScroll, logIn, newUsername, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

/** The user's entry in the list. */
const row = (page: Page, username: string) =>
  page.getByRole("listitem").filter({ has: page.getByText(username, { exact: true }) });

async function openUsersAsAdmin(page: Page) {
  await logIn(page, admin.username, admin.password);
  await page.getByRole("navigation").getByRole("link", { name: en.users.title }).click();
  await expect(page.getByRole("heading", { name: en.users.title, level: 1 })).toBeVisible();
}

test("an admin creates a user, who can log in until the admin deactivates the account", async ({ page, browser }, testInfo) => {
  const username = newUsername(testInfo, "created");
  const password = "created-password-1";
  await openUsersAsAdmin(page);

  // The admin's own account: listed, with nothing to deactivate or take away.
  await expect(row(page, admin.username)).toContainText(en.users.you);
  await expect(row(page, admin.username).getByRole("button")).toHaveCount(0);

  const create = async () => {
    // Typed the way a phone keyboard would: with capitals and a space.
    await page.getByLabel(en.users.username, { exact: true }).fill(` ${username.toUpperCase()}`);
    await page.getByLabel(en.users.name, { exact: true }).fill("Created Tester");
    await page.getByLabel(en.users.password, { exact: true }).fill(password);
    await page.getByRole("button", { name: en.users.create }).click();
  };
  await create();
  await expect(row(page, username)).toContainText("Created Tester");
  await expect(row(page, username).getByRole("button", { name: en.users.deactivate })).toBeVisible();
  await expect(row(page, username)).not.toContainText(en.users.admin);
  // The same username again is refused at its field.
  await create();
  await expect(page.getByLabel(en.users.username, { exact: true })).toHaveAccessibleDescription(en.errors.username_taken);
  await expect(row(page, username)).toHaveCount(1);
  await expectNoSidewaysScroll(page);

  // The new user logs in, in a browser of their own, and gets no user administration.
  const other = await browser.newContext({ locale: "en-GB" });
  try {
    const userPage = await other.newPage();
    // The second browser is the same device as the first: phone-sized in the phone project.
    expect(userPage.viewportSize()).toEqual(page.viewportSize());
    expect(await userPage.evaluate(() => navigator.userAgent)).toBe(await page.evaluate(() => navigator.userAgent));
    await logIn(userPage, username, password);
    await expect(userPage).toHaveURL("/");
    await expect(userPage.getByRole("navigation").getByRole("link", { name: en.profile.title })).toBeVisible();
    await expect(userPage.getByRole("navigation").getByRole("link", { name: en.users.title })).toHaveCount(0);
    await userPage.goto("/users");
    await expect(userPage.getByRole("main").getByRole("alert")).toHaveText(en.errors.forbidden);
    await expect(userPage.getByRole("main").getByRole("listitem")).toHaveCount(0);
    await expect(userPage.getByRole("main")).not.toContainText(admin.username);
    const asked = await userPage.request.get("/api/users");
    expect(asked.status()).toBe(403);
    expect(await asked.json()).toEqual({ code: "forbidden" });
    await expectNoSidewaysScroll(userPage);

    // Deactivated: the session the user had stops at once, and a new login is refused like a wrong password.
    await row(page, username).getByRole("button", { name: en.users.deactivate }).click();
    await expect(row(page, username)).toContainText(en.users.inactive);
    await userPage.goto("/");
    await expect(userPage).toHaveURL("/login");
    await logIn(userPage, username, password);
    await expect(userPage.getByRole("main").getByRole("alert")).toHaveText(en.errors.invalid_login);
    await expect(userPage).toHaveURL("/login");

    // The list still holds the user after a reload, and reactivating restores the login.
    await page.reload();
    await expect(row(page, username)).toContainText(en.users.inactive);
    await row(page, username).getByRole("button", { name: en.users.reactivate }).click();
    await expect(row(page, username).getByRole("button", { name: en.users.deactivate })).toBeVisible();
    await logIn(userPage, username, password);
    await expect(userPage).toHaveURL("/");
  } finally {
    await other.close();
  }
});

// This and the next test are two on purpose: every test before them adds a user to the list, and on a small
// machine WebKit takes seconds for each click next to a list of hundreds. As one test they ran out of time.
test("an admin resets a user's password", async ({ page, browser, request }, testInfo) => {
  const user = await createUser(request, testInfo, "reset");
  const other = await browser.newContext({ locale: "en-GB" });
  try {
    const userPage = await other.newPage();
    // The second browser is the same device as the first: phone-sized in the phone project.
    expect(userPage.viewportSize()).toEqual(page.viewportSize());
    expect(await userPage.evaluate(() => navigator.userAgent)).toBe(await page.evaluate(() => navigator.userAgent));
    await logIn(userPage, user.username, user.password);
    await expect(userPage).toHaveURL("/");

    await openUsersAsAdmin(page);
    const entry = row(page, user.username);
    await entry.getByRole("button", { name: en.users.resetPassword }).click();
    const newPassword = entry.getByLabel(en.users.newPassword);
    await newPassword.fill("only-nine");
    await entry.getByRole("button", { name: en.users.save }).click();
    await expect(newPassword).toHaveAccessibleDescription(en.users.invalid.password);
    await newPassword.fill("a-reset-password-1");
    await entry.getByRole("button", { name: en.users.save }).click();
    await expect(entry.getByRole("status")).toHaveText(en.users.passwordReset);
    await expectNoSidewaysScroll(page);

    // The user is logged out, the old password is gone and the new one works.
    await userPage.goto("/");
    await expect(userPage).toHaveURL("/login");
    await logIn(userPage, user.username, user.password);
    await expect(userPage.getByRole("main").getByRole("alert")).toHaveText(en.errors.invalid_login);
    await logIn(userPage, user.username, "a-reset-password-1");
    await expect(userPage).toHaveURL("/");
  } finally {
    await other.close();
  }
});

test("an admin makes a user an admin, and takes that away again", async ({ page, browser, request }, testInfo) => {
  const user = await createUser(request, testInfo, "flag");
  const other = await browser.newContext({ locale: "en-GB" });
  try {
    const userPage = await other.newPage();
    await logIn(userPage, user.username, user.password);
    await expect(userPage).toHaveURL("/");
    await expect(userPage.getByRole("navigation").getByRole("link", { name: en.profile.title })).toBeVisible();
    await expect(userPage.getByRole("navigation").getByRole("link", { name: en.users.title })).toHaveCount(0);

    await openUsersAsAdmin(page);
    const entry = row(page, user.username);
    // Made admin, the user gets the user administration; with the flag removed, no longer.
    await entry.getByRole("button", { name: en.users.makeAdmin }).click();
    await expect(entry.getByRole("button", { name: en.users.removeAdmin })).toBeVisible();
    await userPage.reload();
    await userPage.getByRole("navigation").getByRole("link", { name: en.users.title }).click();
    await expect(row(userPage, user.username)).toContainText(en.users.you);
    await entry.getByRole("button", { name: en.users.removeAdmin }).click();
    await expect(entry.getByRole("button", { name: en.users.makeAdmin })).toBeVisible();
    await userPage.reload();
    await expect(userPage.getByRole("main").getByRole("alert")).toHaveText(en.errors.forbidden);
  } finally {
    await other.close();
  }
});
