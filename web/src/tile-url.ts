/**
 * Where the browser loads the map tiles from, with {z}, {x} and {y} for the tile. Read when a
 * page is requested, not when the app is built, so one image serves any tile server; the test
 * stack points it at the fake.
 */
export const tileUrl = () => process.env.TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
