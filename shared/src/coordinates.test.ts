import { expect, test } from "vitest";
import {
  coordinatesName,
  distanceKm,
  fromLatLon,
  fromLonLat,
  googleMapsUrl,
  parseCoordinates,
  roundCoordinates,
  toLatLon,
  toLonLat,
  validCoordinates,
  type Coordinates,
} from "./index.ts";

test("pasted coordinates are latitude then longitude, separated by a comma, whitespace or both", () => {
  expect(parseCoordinates("52.3600, 4.8852")).toEqual({ lat: 52.36, lon: 4.8852 });
  expect(parseCoordinates("52.36 4.8852")).toEqual({ lat: 52.36, lon: 4.8852 });
  expect(parseCoordinates("52.36,4.8852")).toEqual({ lat: 52.36, lon: 4.8852 });
  expect(parseCoordinates("  52.36 ,\t4.8852\n")).toEqual({ lat: 52.36, lon: 4.8852 });
  expect(parseCoordinates("-33.8568 151.2153")).toEqual({ lat: -33.8568, lon: 151.2153 });
  expect(parseCoordinates("52, -4")).toEqual({ lat: 52, lon: -4 });
});

test("anything that is not two decimal numbers with a decimal point is refused", () => {
  for (const text of [
    "",
    "52.36",
    "52.36, 4.8852, 7",
    "52,36 4,8852",
    "52,36, 4,8852",
    "52°22'N 4°53'E",
    "52.36N, 4.8852E",
    "52.36; 4.8852",
    "+52.36, 4.8852",
    "52., 4.8852",
    ".5, 4.8852",
    "5e1, 4.8852",
    "0x10, 4",
    "--52.36, 4.8852",
    "52.36,, 4.8852",
    "Amsterdam",
  ]) {
    expect(parseCoordinates(text), text).toBeNull();
  }
});

test("the latitude lies between -90 and 90 and the longitude between -180 and 180", () => {
  expect(parseCoordinates("90, 180")).toEqual({ lat: 90, lon: 180 });
  expect(parseCoordinates("-90, -180")).toEqual({ lat: -90, lon: -180 });
  expect(parseCoordinates("90.0001, 4")).toBeNull();
  expect(parseCoordinates("-90.0001, 4")).toBeNull();
  expect(parseCoordinates("52, 180.0001")).toBeNull();
  expect(parseCoordinates("52, -180.0001")).toBeNull();
  // Longitude first: a mistake that only shows when the first number cannot be a latitude.
  expect(parseCoordinates("151.2153, -33.8568")).toBeNull();
});

test("valid coordinates are two finite numbers within the ranges, nothing else", () => {
  expect(validCoordinates(52.36, 4.8852)).toBe(true);
  expect(validCoordinates(-90, 180)).toBe(true);
  expect(validCoordinates(0, 0)).toBe(true);
  expect(validCoordinates(91, 0)).toBe(false);
  expect(validCoordinates(0, -181)).toBe(false);
  for (const value of [undefined, null, "52.36", NaN, Infinity, true, [52], {}]) {
    expect(validCoordinates(value, 4)).toBe(false);
    expect(validCoordinates(52, value)).toBe(false);
  }
});

// Amsterdam: latitude 52.36 (north), longitude 4.8852 (east).
test("Leaflet's order is latitude first, GeoJSON's and OpenRouteService's is longitude first", () => {
  const amsterdam = { lat: 52.36, lon: 4.8852 };
  expect(toLatLon(amsterdam)).toEqual([52.36, 4.8852]);
  expect(toLonLat(amsterdam)).toEqual([4.8852, 52.36]);
  expect(fromLatLon([52.36, 4.8852])).toEqual(amsterdam);
  expect(fromLonLat([4.8852, 52.36])).toEqual(amsterdam);
});

test("converting takes only the location of a place, not its other fields", () => {
  expect(toLatLon({ name: "Thuis", lat: -33.8568, lon: 151.2153 } as Coordinates)).toEqual([-33.8568, 151.2153]);
  expect(toLonLat({ name: "Thuis", lat: -33.8568, lon: 151.2153 } as Coordinates)).toEqual([151.2153, -33.8568]);
});

test("the name of a place without one is its coordinates, in the form that can be pasted back", () => {
  expect(coordinatesName({ lat: 52.36, lon: 4.8852 })).toBe("52.36000, 4.88520");
  expect(coordinatesName({ lat: -33.856789123, lon: 151.215296 })).toBe("-33.85679, 151.21530");
  expect(parseCoordinates(coordinatesName({ lat: -33.856789123, lon: 151.215296 }))).toEqual({ lat: -33.85679, lon: 151.2153 });
});

test("the straight-line distance between known places, in km", () => {
  const amsterdam = { lat: 52.3676, lon: 4.9041 };
  const paris = { lat: 48.8566, lon: 2.3522 };
  expect(distanceKm(amsterdam, paris)).toBeCloseTo(429.9, 1);
  expect(distanceKm(paris, amsterdam)).toBe(distanceKm(amsterdam, paris));
  // London to New York.
  expect(distanceKm({ lat: 51.5074, lon: -0.1278 }, { lat: 40.7128, lon: -74.006 })).toBeCloseTo(5570, -1);
  // One degree along a meridian, and one along the equator: 2π × 6371 / 360.
  expect(distanceKm({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(111.19, 1);
  expect(distanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })).toBeCloseTo(111.19, 1);
  // A degree of longitude is half as long at 60° north.
  expect(distanceKm({ lat: 60, lon: 0 }, { lat: 60, lon: 1 })).toBeCloseTo(55.6, 0);
});

test("the distance from a place to itself is 0, across the date line it is the short way, and to the other side of the earth half its circumference", () => {
  expect(distanceKm({ lat: 52.36, lon: 4.8852 }, { lat: 52.36, lon: 4.8852 })).toBe(0);
  expect(distanceKm({ lat: 0, lon: 179.5 }, { lat: 0, lon: -179.5 })).toBeCloseTo(111.19, 1);
  expect(distanceKm({ lat: 90, lon: 0 }, { lat: -90, lon: 0 })).toBeCloseTo(20015.1, 0);
  expect(distanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 180 })).toBeCloseTo(20015.1, 0);
});

test("the Google Maps link shows the place itself, without a route: latitude, then longitude, with 5 decimals", () => {
  expect(googleMapsUrl({ lat: 52.36, lon: 4.8852 })).toBe("https://www.google.com/maps/search/?api=1&query=52.36000,4.88520");
  expect(googleMapsUrl({ lat: -33.856789123, lon: -151.215296 })).toBe("https://www.google.com/maps/search/?api=1&query=-33.85679,-151.21530");
  // Only the location of a place counts, not its name.
  expect(googleMapsUrl({ name: "Thuis & zo", lat: 0, lon: 180 } as Coordinates)).toBe("https://www.google.com/maps/search/?api=1&query=0.00000,180.00000");
});

test("the Google Maps link of a place with a text to look it up by searches for that text, whole and encoded", () => {
  const rijksmuseum = { lat: 52.36, lon: 4.8852, mapsQuery: "Rijksmuseum, Museumstraat 1, 1071 XX Amsterdam, Netherlands" };
  expect(googleMapsUrl(rijksmuseum)).toBe("https://www.google.com/maps/search/?api=1&query=Rijksmuseum%2C+Museumstraat+1%2C+1071+XX+Amsterdam%2C+Netherlands");
  expect(googleMapsUrl({ ...rijksmuseum, mapsQuery: null })).toBe("https://www.google.com/maps/search/?api=1&query=52.36000,4.88520");
  for (const text of [`Café "Zon" & 'Zee' #1 + 50%?`, "&query=x#y", "https://evil.test/", "//evil.test", "../../evil", "@evil.test:80", "javascript:alert(1)"]) {
    const url = new URL(googleMapsUrl({ ...rijksmuseum, mapsQuery: text }));
    expect([url.origin, url.pathname, url.hash]).toEqual(["https://www.google.com", "/maps/search/", ""]);
    expect([...url.searchParams]).toEqual([["api", "1"], ["query", text]]);
  }
  // Half a character pair, which encodeURIComponent would throw on.
  expect(googleMapsUrl({ ...rijksmuseum, mapsQuery: "a\ud83c" })).toBe("https://www.google.com/maps/search/?api=1&query=a%EF%BF%BD");
});

test("in the Google Maps link, coordinates that round to zero are written as 0.00000: no exponent notation and no minus sign", () => {
  expect(googleMapsUrl({ lat: 1e-7, lon: -1e-7 })).toBe("https://www.google.com/maps/search/?api=1&query=0.00000,0.00000");
  expect(googleMapsUrl({ lat: 89.99999999999999, lon: -0.000004 })).toBe("https://www.google.com/maps/search/?api=1&query=90.00000,0.00000");
});

test("a location rounded for the route cache has 5 decimals (about 1 m), and never a negative zero", () => {
  expect(roundCoordinates({ lat: 52.3600049, lon: 4.8852051 })).toEqual({ lat: 52.36, lon: 4.88521 });
  expect(roundCoordinates({ lat: -33.856789123, lon: -151.215296 })).toEqual({ lat: -33.85679, lon: -151.2153 });
  expect(roundCoordinates({ lat: 52.36, lon: 4.8852 })).toEqual({ lat: 52.36, lon: 4.8852 });
  const zero = roundCoordinates({ lat: -1e-7, lon: 1e-7 });
  expect(Object.is(zero.lat, 0) && Object.is(zero.lon, 0)).toBe(true);
  // Only the location: a place's name is no part of it.
  expect(roundCoordinates({ name: "Thuis", lat: 1, lon: 2 } as Coordinates)).toEqual({ lat: 1, lon: 2 });
});
