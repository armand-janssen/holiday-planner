import { expect } from "@playwright/test";
import { test } from "../helpers.ts";

// A page, a file of Next.js itself and an answer of the API (#178).
test("every kind of answer carries the security headers and does not name Next.js", async ({ page, request }) => {
  const scripts: string[] = [];
  page.on("response", (response) => {
    if (response.url().includes("/_next/static/")) scripts.push(response.url());
  });
  await page.goto("/login");
  await expect.poll(() => scripts.length).toBeGreaterThan(0);
  for (const path of ["/login", new URL(scripts[0]).pathname, "/api/auth/me"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(headers["x-powered-by"], path).toBeUndefined();
  }
});
