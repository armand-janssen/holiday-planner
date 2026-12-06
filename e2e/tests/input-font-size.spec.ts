import { expect, type Locator } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, expectNoSidewaysScroll, logIn, test } from "../helpers.ts";

// Safari on an iPhone zooms in on a focused field whose text is smaller than 16 px (issue #34).
async function expectAtLeast16px(field: Locator) {
  const size = await field.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
  expect(size).toBeGreaterThanOrEqual(16);
}

test("the text of every kind of field is at least 16 px", async ({ page, request }, testInfo) => {
  await page.goto("/login");
  await expectAtLeast16px(page.getByLabel(en.login.username));
  await expectAtLeast16px(page.getByLabel(en.login.password));

  const user = await createUser(request, testInfo, "fontsize");
  await logIn(page, user.username, user.password);
  await expect(page).toHaveURL("/");
  await page.goto(`${await createTrip(page, "Zomer")}/pois/new`);
  const field = (label: string) => page.getByLabel(label, { exact: true });
  await expectAtLeast16px(field(en.pois.url));
  await expectAtLeast16px(field(en.pois.notes));
  await expectAtLeast16px(field(en.pois.category));
  await expectNoSidewaysScroll(page);
});
