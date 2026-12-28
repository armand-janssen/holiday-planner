import { request } from "@playwright/test";
import { admin, poiCategories } from "./helpers.ts";

// Failed logins of an earlier run, or a clock that an interrupted Bruno run left shifted, must
// not lock out or log out this run: both are put back with the API's test controls.
// And the POI categories, which everyone shares, are again those the database starts with: a run that was
// stopped halfway leaves the one it added, which goes with the POIs that have it (as bruno/poi-categories/02).
export default async function globalSetup() {
  const api = await request.newContext({ baseURL: `http://localhost:${process.env.TEST_API_PORT ?? 3721}` });
  const ask = async <T>(method: "GET" | "POST" | "DELETE", path: string, data: object = {}) => {
    const response = await api.fetch(path, { method, ...(method !== "GET" && { data }) });
    if (!response.ok()) throw new Error(`${method} ${path} answered ${response.status()}`);
    return (response.status() === 204 ? null : await response.json()) as T;
  };
  try {
    try {
      for (const control of ["/test/clock/reset", "/test/login-attempts/clear"]) await ask("POST", control);
    } catch (cause) {
      throw new Error("The API's test controls do not answer: is the test stack running?", { cause });
    }
    await ask("POST", "/auth/login", admin);
    const added = (await ask<{ code: string; pois: number }[]>("GET", "/poi-categories/details")).filter(({ code }) => !(code in poiCategories));
    if (added.some(({ pois }) => pois > 0)) {
      for (const trip of await ask<{ id: string }[]>("GET", "/trips?all=true"))
        for (const poi of await ask<{ id: string; category: string }[]>("GET", `/trips/${trip.id}/pois`))
          if (!(poi.category in poiCategories)) await ask("DELETE", `/trips/${trip.id}/pois/${poi.id}`);
    }
    for (const { code } of added) await ask("DELETE", `/poi-categories/${code}`);
    await ask("POST", "/auth/logout");
  } finally {
    await api.dispose();
  }
}
