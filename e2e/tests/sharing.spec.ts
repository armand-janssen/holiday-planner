import { expect, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import nl from "../../locales/nl.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, newUsername, openTab, test } from "../helpers.ts";

test.use({ locale: "en-GB" });

const main = (page: Page) => page.getByRole("main");
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const maps = (page: Page) => main(page).getByRole("region", { name: en.map.label });
const marker = (page: Page, name: string) => maps(page).getByRole("button", { name, exact: true });
// The invitation page has two forms without a session: logging in and creating an account.
const logInSection = (page: Page) => main(page).getByRole("region", { name: en.login.title });
const signUpSection = (page: Page) => main(page).getByRole("region", { name: en.invite.signUpTitle });

const berk = { type: "camping", place: { name: "Camping De Berk", lat: 52.36, lon: 4.8852 }, arrivalDate: "2026-07-05", departureDate: "2026-07-08" };
const museum = { place: { name: "Rijksmuseum", lat: 52.3, lon: 4.88 }, category: "museum", source: "search" };

/**
 * No button or link on the page offers to change anything in the trip. On the trip's page in
 * every one of its five tabs, opened one by one; a stay's or a POI's page has no tabs.
 */
async function expectNothingToEdit(page: Page, onTripPage: boolean) {
  if (!onTripPage) {
    await expect(main(page).getByRole("tablist")).toHaveCount(0);
    return expectNothingToEditHere(page);
  }
  const tabs = [en.timeline.title, en.route.title, en.stays.title, en.pois.title, en.sharing.title];
  await expect(main(page).getByRole("tab")).toHaveText(tabs);
  for (const name of tabs) {
    await openTab(page, name);
    await expectNothingToEditHere(page);
  }
}
async function expectNothingToEditHere(page: Page) {
  for (const name of [en.trips.edit, en.trips.delete, en.home.set, en.home.change, en.home.remove, en.stays.edit, en.stays.remove, en.pois.edit, en.pois.delete, en.sharing.createLink]) {
    await expect(main(page).getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  for (const name of [en.stays.add, en.stays.addFirst, en.pois.add, en.pois.addFirst, en.timeline.addHere]) {
    await expect(main(page).getByRole("link", { name, exact: true })).toHaveCount(0);
  }
  await expect(main(page).locator(".leaflet-marker-draggable")).toHaveCount(0);
}

test("the owner invites, an existing user logs in from the invitation page, joins as reader and sees the trip read-only", async ({ page, browser, request }, testInfo) => {
  const owner = await createUser(request, testInfo, "owner");
  const reader = await createUser(request, testInfo, "reader");
  await logIn(page, owner.username, owner.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Gedeelde zomer");
  expect((await page.request.put(`/api${tripUrl}/home`, { data: { name: "Thuis", lat: 52.0907, lon: 5.1214 } })).status()).toBe(200);
  const stayId = (await (await page.request.post(`/api${tripUrl}/stays`, { data: berk })).json()).id;
  const poiId = (await (await page.request.post(`/api${tripUrl}/pois`, { data: { ...museum, stayId } })).json()).id;

  // The owner creates a link and gets it to copy, made from the app's own address.
  await page.goto(tripUrl);
  await openTab(page, en.sharing.title);
  await expect(main(page).getByRole("list", { name: en.sharing.members }).getByRole("listitem")).toHaveText([`${owner.name}${en.sharing.permissions.owner}`]);
  await main(page).getByRole("button", { name: en.sharing.createLink }).click();
  const linkField = main(page).getByRole("textbox", { name: en.sharing.link });
  await expect(linkField).toHaveValue(/\/invite\/[A-Za-z0-9_-]{43}$/);
  const link = await linkField.inputValue();
  expect(new URL(link).origin).toBe(new URL(page.url()).origin);
  await expect(main(page).getByRole("button", { name: en.sharing.copy })).toBeVisible();
  await expectNoSidewaysScroll(page);
  // The owner's POI markers can be dragged, so the reader's check below means something.
  await expect(marker(page, museum.place.name)).toHaveClass(/leaflet-marker-draggable/);

  // The invitee opens the link without a session: the trip name, the permission and who invites, and the login.
  const context = await browser.newContext();
  try {
    const guest = await context.newPage();
    await guest.goto(link);
    await expect(heading(guest)).toHaveText(en.invite.title);
    await expect(main(guest)).toContainText(`${en.invite.trip}:Gedeelde zomer`);
    await expect(main(guest)).toContainText(`${en.invite.permission}:${en.sharing.permissions.reader}`);
    await expect(main(guest)).toContainText(`${en.invite.inviter}:${owner.name}`);
    await expect(logInSection(guest).getByText(en.invite.logInToJoin)).toBeVisible();
    await expect(signUpSection(guest).getByText(en.invite.signUpToJoin)).toBeVisible();
    await expectNoSidewaysScroll(guest);
    await logInSection(guest).getByLabel(en.login.username).fill(reader.username);
    await logInSection(guest).getByLabel(en.login.password).fill(reader.password);
    await logInSection(guest).getByRole("button", { name: en.login.submit }).click();

    // Back on the same page, now logged in: join, and the trip opens.
    await expect(main(guest).getByRole("button", { name: en.invite.join })).toBeVisible();
    expect(guest.url()).toBe(link);
    await main(guest).getByRole("button", { name: en.invite.join }).click();
    await expect(guest).toHaveURL(tripUrl);
    await expect(heading(guest)).toHaveText("Gedeelde zomer");
    await openTab(guest, en.sharing.title);
    await expect(main(guest).getByRole("list", { name: en.sharing.members }).getByRole("listitem")).toHaveText([
      `${owner.name}${en.sharing.permissions.owner}`,
      `${reader.name}${en.sharing.permissions.reader}`,
    ]);
    // Everything is there to see, nothing to change.
    await expect(marker(guest, museum.place.name)).toBeVisible();
    await openTab(guest, en.route.title);
    await expect(main(guest).getByRole("list", { name: en.legs.title }).getByRole("listitem")).toHaveCount(2);
    await expectNothingToEdit(guest, true);
    await openTab(guest, en.sharing.title);
    await expect(main(guest).getByRole("textbox", { name: en.sharing.link })).toHaveCount(0);
    await expectNoSidewaysScroll(guest);

    await guest.goto(`${tripUrl}/stays/${stayId}`);
    await expect(heading(guest)).toHaveText(berk.place.name);
    await expect(marker(guest, museum.place.name)).toBeVisible();
    await expectNothingToEdit(guest, false);
    // The day plan is shown, without the choice of a day or the buttons that order it.
    await expect(main(guest).getByRole("list", { name: en.days.withoutDay })).toContainText(museum.place.name);
    await expect(main(guest).getByRole("combobox", { name: en.days.dayOf.replace("{name}", museum.place.name) })).toHaveCount(0);
    await expect(main(guest).getByRole("button", { name: en.days.moveUp.replace("{name}", museum.place.name) })).toHaveCount(0);
    await expectNoSidewaysScroll(guest);

    await guest.goto(`${tripUrl}/pois/${poiId}`);
    await expect(heading(guest)).toHaveText(museum.place.name);
    await expect(marker(guest, museum.place.name)).toBeVisible();
    await expectNothingToEdit(guest, false);

    // The forms are not offered either.
    for (const path of ["stays/new", "pois/new"]) {
      await guest.goto(`${tripUrl}/${path}`);
      await expect(main(guest).getByRole("alert")).toHaveText(en.errors.forbidden);
      await expect(main(guest).getByRole("button")).toHaveCount(0);
    }

    // The trip list holds the trip, with the role.
    await guest.goto("/");
    await expect(main(guest).getByRole("listitem")).toHaveCount(1);
    await expect(main(guest).getByRole("listitem")).toContainText(en.sharing.role.replace("{role}", en.sharing.permissions.reader));
    await expectNoSidewaysScroll(guest);
  } finally {
    await context.close();
  }
});

test("someone without an account signs up through a writer link, edits the trip, and is offered no deleting or sharing", async ({ page, browser, request }, testInfo) => {
  const owner = await createUser(request, testInfo, "owner");
  await logIn(page, owner.username, owner.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Schrijversreis");

  // The owner chooses writer for the link.
  await page.goto(tripUrl);
  await openTab(page, en.sharing.title);
  await main(page).getByRole("combobox", { name: en.sharing.linkPermission }).selectOption({ label: en.sharing.permissions.writer });
  await main(page).getByRole("button", { name: en.sharing.createLink }).click();
  const linkField = main(page).getByRole("textbox", { name: en.sharing.link });
  await expect(linkField).toHaveValue(/\/invite\/[A-Za-z0-9_-]{43}$/);
  await expect(main(page).getByText(en.sharing.linkHints.writer)).toBeVisible();
  const link = await linkField.inputValue();
  await expectNoSidewaysScroll(page);

  const context = await browser.newContext();
  try {
    const guest = await context.newPage();
    await guest.goto(link);
    await expect(main(guest)).toContainText(`${en.invite.permission}:${en.sharing.permissions.writer}`);
    const form = signUpSection(guest);
    await expect(form.getByLabel(en.users.username, { exact: true })).toHaveAttribute("autocomplete", "username");
    await expect(form.getByLabel(en.users.password, { exact: true })).toHaveAttribute("autocomplete", "new-password");
    await expectNoSidewaysScroll(guest);

    // A taken username is refused at the field, and nothing happens.
    await form.getByLabel(en.users.username, { exact: true }).fill(owner.username);
    await form.getByLabel(en.users.name, { exact: true }).fill("Tester writer");
    await form.getByLabel(en.users.password, { exact: true }).fill("writer-password-1");
    await form.getByRole("button", { name: en.invite.signUp }).click();
    await expect(form.getByLabel(en.users.username, { exact: true })).toHaveAccessibleDescription(en.errors.username_taken);
    expect(guest.url()).toBe(link);
    await expectNoSidewaysScroll(guest);

    // A free one: the account is made, logged in, and the trip opens.
    const username = newUsername(testInfo, "writer");
    await form.getByLabel(en.users.username, { exact: true }).fill(username.toUpperCase());
    await form.getByRole("button", { name: en.invite.signUp }).click();
    await expect(guest).toHaveURL(tripUrl);
    await expect(heading(guest)).toHaveText("Schrijversreis");
    await openTab(guest, en.sharing.title);
    await expect(main(guest).getByRole("list", { name: en.sharing.members }).getByRole("listitem")).toHaveText([
      `${owner.name}${en.sharing.permissions.owner}`,
      `Tester writer${en.sharing.permissions.writer}`,
    ]);

    // Editing is offered; deleting the trip and managing links are not.
    await expect(main(guest).getByRole("button", { name: en.trips.delete, exact: true })).toHaveCount(0);
    await expect(main(guest).getByRole("button", { name: en.sharing.createLink })).toHaveCount(0);
    await expect(main(guest).getByRole("combobox", { name: en.sharing.linkPermission })).toHaveCount(0);
    await openTab(guest, en.stays.title);
    await expect(main(guest).getByRole("link", { name: en.stays.addFirst })).toBeVisible();
    await openTab(guest, en.pois.title);
    await expect(main(guest).getByRole("link", { name: en.pois.addFirst })).toBeVisible();
    await expectNoSidewaysScroll(guest);
    await main(guest).getByRole("button", { name: en.trips.edit }).click();
    await guest.getByLabel(en.trips.name).fill("Hernoemd door de schrijver");
    await guest.getByRole("button", { name: en.trips.save }).click();
    await expect(heading(guest)).toHaveText("Hernoemd door de schrijver");
    await expect(main(guest).getByRole("button", { name: en.trips.delete, exact: true })).toHaveCount(0);

    // The writer adds a stay through the form, and it is saved.
    await openTab(guest, en.stays.title);
    await main(guest).getByRole("link", { name: en.stays.addFirst }).click();
    await expect(guest).toHaveURL(`${tripUrl}/stays/new`);
    const stayField = (label: string) => guest.getByLabel(label, { exact: true });
    await stayField(en.places.coordinates).fill("52.36, 4.8852");
    await stayField(en.places.name).fill("Camping van de schrijver");
    await stayField(en.stays.type).selectOption({ label: en.stays.types.camping });
    await stayField(en.stays.arrivalDate).fill("2026-07-05");
    await stayField(en.stays.departureDate).fill("2026-07-08");
    await main(guest).getByRole("button", { name: en.places.save, exact: true }).click();
    await expect(guest).toHaveURL(`${tripUrl}?tab=stays`);
    const stays = (on: Page) => main(on).getByRole("list", { name: en.stays.title }).getByRole("listitem");
    await guest.reload();
    await expect(stays(guest)).toHaveCount(1);
    await expect(stays(guest)).toContainText("Camping van de schrijver");

    // The trip list holds the trip, with the role; the owner sees the new name.
    await guest.goto("/");
    await expect(main(guest).getByRole("listitem")).toContainText(en.sharing.role.replace("{role}", en.sharing.permissions.writer));
    await page.reload();
    await expect(heading(page)).toHaveText("Hernoemd door de schrijver");
    await openTab(page, en.stays.title);
    await expect(stays(page)).toContainText("Camping van de schrijver");

    // The new account logs in with its username, which was lowercased.
    const again = await browser.newContext();
    try {
      const fresh = await again.newPage();
      await logIn(fresh, username, "writer-password-1");
      await expect(fresh).toHaveURL("/");
      await expect(main(fresh).getByRole("listitem")).toContainText("Hernoemd door de schrijver");
    } finally {
      await again.close();
    }
  } finally {
    await context.close();
  }
});

test("an unknown link shows a page that says to ask for a new link, in the device's language", async ({ page, browser }) => {
  const unknown = `/invite/${"A".repeat(43)}`;
  await page.goto(unknown);
  await expect(heading(page)).toHaveText(en.invite.invalidTitle);
  await expect(main(page).getByText(en.invite.invalid)).toBeVisible();
  await expect(main(page).getByRole("button")).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  const dutch = await browser.newContext({ locale: "nl-NL" });
  try {
    const dutchPage = await dutch.newPage();
    await dutchPage.goto(unknown);
    await expect(heading(dutchPage)).toHaveText(nl.invite.invalidTitle);
    await expect(main(dutchPage).getByText(nl.invite.invalid)).toBeVisible();
  } finally {
    await dutch.close();
  }
});

test("the owner changes a member's permission, revokes a link and removes the member, who then no longer sees the trip", async ({ page, browser, request }, testInfo) => {
  const owner = await createUser(request, testInfo, "owner");
  const member = await createUser(request, testInfo, "member");
  await logIn(page, owner.username, owner.password);
  await expect(page).toHaveURL("/");
  const tripUrl = await createTrip(page, "Beheerde reis");
  const token = (await (await page.request.post(`/api${tripUrl}/invites`, { data: { permission: "reader" } })).json()).token as string;

  const context = await browser.newContext();
  try {
    const guest = await context.newPage();
    await logIn(guest, member.username, member.password);
    await expect(guest).toHaveURL("/");
    expect((await guest.request.post(`/api/invites/${token}/accept`, { data: {} })).status()).toBe(200);
    await guest.goto(tripUrl);
    await expect(main(guest).getByRole("button", { name: en.trips.edit })).toHaveCount(0);
    // A member sees the members read-only and no links.
    await openTab(guest, en.sharing.title);
    await expect(main(guest).getByRole("combobox")).toHaveCount(0);
    await expect(main(guest).getByRole("heading", { name: en.sharing.links })).toHaveCount(0);

    // The owner sees the link with its permission, expiry and state, and the member with a permission to change.
    await page.goto(tripUrl);
    await openTab(page, en.sharing.title);
    const links = main(page).getByRole("list", { name: en.sharing.links }).getByRole("listitem");
    await expect(links).toHaveCount(1);
    await expect(links).toContainText(`${en.sharing.permissions.reader}`);
    await expect(links).toContainText(en.sharing.states.active);
    await expectNoSidewaysScroll(page);
    const permission = main(page).getByRole("combobox", { name: en.sharing.memberPermission.replace("{name}", member.name) });
    await expect(permission).toHaveValue("reader");
    await permission.selectOption({ label: en.sharing.permissions.writer });
    await expect(permission).toBeEnabled();
    await expect(permission).toHaveValue("writer");

    // The member may edit from the next request on.
    await guest.reload();
    await expect(main(guest).getByRole("button", { name: en.trips.edit })).toBeVisible();

    // The owner revokes the link: opening it shows the page for an invalid link.
    await links.getByRole("button", { name: new RegExp(`^${en.sharing.revoke}`) }).click();
    await expect(links).toContainText(en.sharing.states.revoked);
    await expect(links.getByRole("button")).toHaveCount(0);
    await guest.goto(`/invite/${token}`);
    await expect(heading(guest)).toHaveText(en.invite.invalidTitle);

    // A new link is open; removing the member says it is revoked too.
    await main(page).getByRole("button", { name: en.sharing.createLink }).click();
    await expect(links).toHaveCount(2);
    await main(page).getByRole("button", { name: en.sharing.removeLabel.replace("{name}", member.name) }).click();
    await expect(main(page).getByText(en.sharing.removeConfirm.replace("{name}", member.name).replace("{count}", "1"))).toBeVisible();
    await expectNoSidewaysScroll(page);
    await main(page).getByRole("button", { name: en.sharing.removeConfirmed }).click();
    await expect(main(page).getByRole("list", { name: en.sharing.members }).getByRole("listitem")).toHaveText([`${owner.name}${en.sharing.permissions.owner}`]);
    await expect(main(page).getByText(en.sharing.noMembers)).toBeVisible();
    await expect(links.getByRole("button")).toHaveCount(0);
    await expect(links.filter({ hasText: en.sharing.states.active })).toHaveCount(0);

    // The removed member no longer sees the trip.
    await guest.goto(tripUrl);
    await expect(main(guest).getByRole("alert")).toHaveText(en.errors.not_found);
    await guest.goto("/");
    await expect(main(guest).getByRole("listitem")).toHaveCount(0);
    await expectNoSidewaysScroll(guest);
  } finally {
    await context.close();
  }
});
