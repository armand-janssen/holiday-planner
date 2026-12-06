import { expect } from "@playwright/test";
import pg from "pg";
import en from "../../locales/en.json" with { type: "json" };
import { createTrip, createUser, logIn, test } from "../helpers.ts";

test("a logged-in user whose API answers too slowly is told to try again, not sent to log in", async ({
  page,
  request,
}, testInfo) => {
  const user = await createUser(request, testInfo, "slow");
  await logIn(page, user.username, user.password);
  await expect(page.getByRole("heading", { name: en.trips.title })).toBeVisible();

  // The API's who-am-I extends the session, so while the test holds that row it waits, as on a busy
  // server. Only this user's sessions: the other tests go on.
  const db = new pg.Client({
    host: "127.0.0.1",
    port: Number(process.env.TEST_DB_PORT ?? 3723),
    user: "test",
    password: "test",
    database: "test",
  });
  await db.connect();
  try {
    await db.query("begin");
    await db.query("select from sessions s join users u on u.id = s.user_id where u.username = $1 for update of s", [
      user.username,
    ]);
    await page.reload();
  } finally {
    // The page has been served by now. Waiting requests hold the API's database connections, so they go at once.
    await db.query("rollback");
    await db.end();
  }
  await expect(page.getByRole("heading", { name: en.unavailable.title })).toBeVisible();
  await expect(page).toHaveURL("/");
  await expect(page.getByLabel(en.login.password)).toHaveCount(0);

  await page.getByRole("button", { name: en.unavailable.retry }).click();
  await expect(page.getByRole("heading", { name: en.trips.title })).toBeVisible();
});

test("a trip page whose data the API gives too slowly says to try again, and trying again shows the trip", async ({
  page,
  request,
}, testInfo) => {
  const user = await createUser(request, testInfo, "slow-data");
  await logIn(page, user.username, user.password);
  await expect(page.getByRole("heading", { name: en.trips.title })).toBeVisible();
  const address = await createTrip(page, "Kustroute");

  // Who the user is comes at once; the trip's data only after the web app stopped waiting. Only this session waits.
  const delay = (ms: number) => page.request.post("/api/test/trips/delay", { data: { ms } });
  expect((await delay(5000)).status()).toBe(204);
  try {
    await page.goto(address);
    await expect(page.getByRole("heading", { name: en.unavailable.title })).toBeVisible();
  } finally {
    expect((await delay(0)).status()).toBe(204);
  }
  await expect(page).toHaveURL(address);
  await expect(page.getByLabel(en.login.password)).toHaveCount(0);
  await expect(page.getByText(en.errors.unknown)).toHaveCount(0);

  const retry = page.getByRole("button", { name: en.unavailable.retry });
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(page.getByRole("heading", { name: "Kustroute" })).toBeVisible();
});
