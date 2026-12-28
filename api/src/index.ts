import { access, constants } from "node:fs/promises";
import { createServer } from "node:http";
import type { TravelFactors } from "@holiday-planner/shared";
import { Pool } from "pg";
import { createApp } from "./app.ts";
import { cleanUp, loginSettings, seedAdmin, type LoginSettings } from "./auth.ts";
import { createClock } from "./clock.ts";
import { createGeocoder } from "./geocoding.ts";
import { travelFactors } from "./legs.ts";
import { migrate } from "./migrate.ts";
import { commonsSettings } from "./commons.ts";
import { createPhotoSearch, examplePhotoSettings } from "./example-photos.ts";
import { createDetailsCache, createDetailsGateway, detailsSettings } from "./place-details.ts";
import { limitPasswordChecks, passwordCheckSettings } from "./password.ts";
import { sweepPictures } from "./picture-sweep.ts";
import { createPictureStore, picturesMaxBytes } from "./pictures.ts";
import { createAreaCache, createRouteCache, createRouter, isochroneMaxMinutes, routingSettings } from "./routing.ts";
import { travelLimits } from "./travel-times.ts";

// Connection settings come from the standard PG* environment variables.
const pool = new Pool({ connectionTimeoutMillis: 2000 });
// Without a listener, a dropped idle connection would crash the process.
pool.on("error", (error) => console.error("database connection lost:", error.message));

await migrate(pool);
let settings: LoginSettings & { travelFactors: TravelFactors; isochroneMaxMinutes: ReturnType<typeof isochroneMaxMinutes>; travelLimits: ReturnType<typeof travelLimits> };
let routing: ReturnType<typeof routingSettings>;
let picturesBudget: number;
let photoSettings: ReturnType<typeof examplePhotoSettings>;
try {
  settings = { ...loginSettings(), travelFactors: travelFactors(), isochroneMaxMinutes: isochroneMaxMinutes(), travelLimits: travelLimits() };
  routing = routingSettings();
  picturesBudget = picturesMaxBytes();
  photoSettings = examplePhotoSettings();
  limitPasswordChecks(passwordCheckSettings());
  await seedAdmin(pool);
} catch (error) {
  console.error("the API cannot start:", error instanceof Error ? error.message : error);
  process.exit(1);
}

const clock = createClock();

// The picture folder, mounted from PICTURES_DIR on the host (docker-compose.yml). Without write
// access the app works, without pictures: said once here, and in the log of each failed store.
const picturesDir = "/data/pictures";
await access(picturesDir, constants.W_OK).catch(() => console.error(`place pictures: ${picturesDir} cannot be written: places get no picture`));
const pictures = createPictureStore(picturesDir, undefined, picturesBudget);
// Counted once here; from then on the store keeps count of what it stores and removes.
await pictures.measure().catch((error: unknown) => console.error("place pictures: not counted:", error instanceof Error ? error.message : error));

// At startup and then daily. A failed run only waits for the next one. The picture sweep goes by
// the real time, not the API's clock: it compares file times.
const failed = (what: string) => (error: unknown) => console.error(`${what} failed:`, error instanceof Error ? error.message : error);
const dailyCleanUp = () => {
  cleanUp(pool, clock.now(), settings).catch(failed("clean-up"));
  sweepPictures(pool, pictures)
    .then((removed) => removed.length > 0 && console.log(`pictures: removed ${removed.length} files no row names`))
    .catch(failed("picture sweep"));
};
dailyCleanUp();
setInterval(dailyCleanUp, 24 * 60 * 60 * 1000).unref();

const port = Number(process.env.PORT ?? 3001);
const server = createServer(
  createApp(pool, {
    ...settings,
    clock,
    testControls: process.env.TEST_CONTROLS === "true",
    secureCookie: process.env.SESSION_COOKIE_SECURE === "true",
    geocoder: createGeocoder(process.env.PHOTON_URL || "https://photon.komoot.io"),
    router: createRouter(
      {
        baseUrl: process.env.ORS_URL || "https://api.heigit.org/openrouteservice",
        apiKey: process.env.ORS_API_KEY ?? "",
        ...routing,
        // The API's clock, so the test stack can move the minute on.
        now: () => clock.now().getTime(),
      },
      createRouteCache(pool),
      createAreaCache(pool),
    ),
    // The API's clock, so the test stack can make cached details old.
    placeDetails: createDetailsGateway(
      { ...detailsSettings(), commons: commonsSettings(), pictures, now: () => clock.now().getTime() },
      createDetailsCache(pool),
    ),
    // Off without PIXABAY_API_KEY. The API's clock, so the test stack can make cached searches old.
    photoSearch: createPhotoSearch({ ...photoSettings, now: () => clock.now().getTime() }),
    pictures,
  }),
);
// Never close an idle connection: the web app's proxy never does either, so after Node's default of
// 5 seconds it could reuse one just as it closes here, and that request failed (ECONNRESET).
server.keepAliveTimeout = 0;
server.listen(port, () => console.log(`api listening on ${port}`));
process.on("SIGTERM", () => {
  // close() ends only the connections that are idle now: one that is still answering closes soon after its answer.
  server.keepAliveTimeout = 1;
  server.close(() => process.exit(0));
});
