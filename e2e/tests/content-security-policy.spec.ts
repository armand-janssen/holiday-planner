import { expect } from "@playwright/test";
import { test } from "../helpers.ts";

test("the server's pages come with a CSP that allows only scripts with the page's nonce", async ({ page }) => {
  const response = await page.goto("/login");
  expect(response?.headers()["content-security-policy"]).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
});

// The guard of helpers.ts: a test whose page refuses something by its CSP fails (#179).
// Nothing else is checked here: test.fail() would hide another failing check.
test("a page with a script without the nonce fails the test", async ({ page }) => {
  // Expected to fail: when the guard stops working, this test passes, and that is reported as a failure.
  test.fail();
  // As injected HTML would: an inline script in the server's page, without the nonce.
  await page.route("**/login", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace("</body>", "<script>window.injected = true</script></body>");
    await route.fulfill({ response, body });
  });
  await page.goto("/login");
  // The page is in use, so the refusal of its scripts has been logged.
  await page.getByRole("button").first().waitFor();
});
