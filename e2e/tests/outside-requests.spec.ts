import { expect } from "@playwright/test";
import { test } from "../helpers.ts";

// The guard of helpers.ts itself. Nothing leaves this machine here either: the request is answered by the test.
test("a test whose page asks something from another machine fails", async ({ page }) => {
  // Expected to fail: when the guard stops working, this test passes, and that is reported as a failure.
  test.fail();
  await page.route("http://outside.invalid/**", (route) => route.fulfill({ status: 204 }));
  await page.goto("/login");
  expect(await page.evaluate(() => fetch("http://outside.invalid/x", { mode: "no-cors" }).then(() => "asked"))).toBe("asked");
});
