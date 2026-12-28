import { expect } from "@playwright/test";
import { test } from "../helpers.ts";

// A server that closes an idle connection just as its client reuses it makes that request fail with ECONNRESET.
// Node announces in Keep-Alive after how long it closes one, and leaves the header out when it never does.
test("the servers keep an idle connection open for longer than their clients do", async ({ request }) => {
  // The web app's proxy never closes its connections to the API.
  const api = (await request.get(`http://localhost:${process.env.TEST_API_PORT ?? 3721}/health`)).headers();
  expect(api.connection).toBe("keep-alive");
  expect(api["keep-alive"]).toBeUndefined();

  // Caddy, in front of the web app, closes after 2 minutes.
  expect((await request.get("/login")).headers()["keep-alive"]).toBe("timeout=600");
});
