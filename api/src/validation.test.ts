import { expect, test } from "vitest";
import { mappedPlaceInput, newUserInput, osmInput, placeInput } from "./validation.ts";

const home = { name: "Thuis", lat: 52.36, lon: 4.8852 };
const invalidCoordinates = { code: "invalid_coordinates" };

test("a place is a name, a latitude and a longitude; the name is trimmed and the rest of the body left out", () => {
  expect(placeInput({ ...home, name: "  Thuis ", id: "9", tripId: "1" })).toEqual(home);
  expect(placeInput({ name: "Sydney", lat: -33.8568, lon: 151.2153 })).toEqual({ name: "Sydney", lat: -33.8568, lon: 151.2153 });
  expect(placeInput({ name: "Edge", lat: -90, lon: 180 })).toEqual({ name: "Edge", lat: -90, lon: 180 });
  expect(placeInput({ name: "Null Island", lat: 0, lon: 0 })).toEqual({ name: "Null Island", lat: 0, lon: 0 });
});

test.each(["lat", "lon"])("a missing, mistyped or out-of-range %s gives invalid_coordinates", (field) => {
  for (const value of [undefined, null, "52.36", "", NaN, Infinity, true, [4], {}, 180.0001, -180.0001, 1e9]) {
    expect(placeInput({ ...home, [field]: value }), String(value)).toEqual(invalidCoordinates);
  }
});

test("the latitude ends at 90, the longitude at 180", () => {
  expect(placeInput({ ...home, lat: 90.0001 })).toEqual(invalidCoordinates);
  expect(placeInput({ ...home, lat: -91 })).toEqual(invalidCoordinates);
  expect(placeInput({ ...home, lat: 90, lon: -180 })).toMatchObject({ lat: 90, lon: -180 });
  // Latitude and longitude swapped.
  expect(placeInput({ ...home, lat: 151.2153, lon: -33.8568 })).toEqual(invalidCoordinates);
});

test("the name has 1 to 100 characters and no control characters", () => {
  const refused = (reason: string) => ({ code: "validation_failed", field: "name", reason });
  expect(placeInput({ ...home, name: undefined })).toEqual(refused("required"));
  expect(placeInput({ ...home, name: 7 })).toEqual(refused("required"));
  expect(placeInput({ ...home, name: "   " })).toEqual(refused("required"));
  expect(placeInput({ ...home, name: "x".repeat(101) })).toEqual(refused("too_long"));
  expect(placeInput({ ...home, name: "a\u0000b" })).toEqual(refused("invalid_characters"));
  expect(placeInput({ ...home, name: "x".repeat(100) })).toMatchObject({ name: "x".repeat(100) });
  expect(placeInput({ ...home, name: "52.36000, 4.88520" })).toMatchObject({ name: "52.36000, 4.88520" });
});

test("a place's OpenStreetMap object is a node, way or relation with a positive whole id, or none", () => {
  expect(osmInput({ type: "W", id: 29989787 })).toEqual({ type: "W", id: 29989787 });
  expect(osmInput({ type: "N", id: 1, extra: "dropped" })).toEqual({ type: "N", id: 1 });
  expect(osmInput({ type: "R", id: 9007199254740991 })).toEqual({ type: "R", id: 9007199254740991 });
  expect(osmInput(undefined)).toBeNull();
  expect(osmInput(null)).toBeNull();
  const refused = { code: "validation_failed", field: "osm", reason: "invalid" };
  for (const value of [
    { type: "W" },
    { id: 29989787 },
    { type: "w", id: 1 },
    { type: "X", id: 1 },
    { type: "W", id: 0 },
    { type: "W", id: -5 },
    { type: "W", id: 1.5 },
    { type: "W", id: "29989787" },
    { type: "W", id: 9007199254740992 },
    "W29989787",
    [],
    7,
  ]) {
    expect(osmInput(value), JSON.stringify(value)).toEqual(refused);
  }
});

const found = { ...home, osm: { type: "W", id: 29989787 }, address: "Museumstraat 1, 1071 XX Amsterdam", mapsQuery: "Rijksmuseum, Museumstraat 1, 1071 XX Amsterdam" };

test("a stay's or POI's place may have an address and, with its OpenStreetMap object, a text for Google Maps; both trimmed, and none when left out, null or empty", () => {
  expect(mappedPlaceInput({ ...found, address: ` ${found.address}\n`, mapsQuery: ` ${found.mapsQuery} ` })).toEqual(found);
  expect(mappedPlaceInput(home)).toEqual({ ...home, osm: null, address: null, mapsQuery: null });
  for (const none of [null, "", "  "]) expect(mappedPlaceInput({ ...found, address: none, mapsQuery: none })).toEqual({ ...found, address: null, mapsQuery: null });
  // The user's own address needs no object.
  expect(mappedPlaceInput({ ...home, address: "Dorpsstraat 1" })).toMatchObject({ osm: null, address: "Dorpsstraat 1" });
});

test.each(["address", "mapsQuery"])("a place's %s is text of at most 200 characters without control characters", (field) => {
  const refused = (reason: string) => ({ code: "validation_failed", field, reason });
  expect(mappedPlaceInput({ ...found, [field]: "x".repeat(200) })).toMatchObject({ [field]: "x".repeat(200) });
  expect(mappedPlaceInput({ ...found, [field]: "x".repeat(201) })).toEqual(refused("too_long"));
  for (const text of ["a\u0000b", "a\nb", "a\tb", "a\u007fb"]) expect(mappedPlaceInput({ ...found, [field]: text })).toEqual(refused("invalid_characters"));
  for (const value of [1, true, {}, ["x"]]) expect(mappedPlaceInput({ ...found, [field]: value })).toEqual(refused("invalid"));
});

test("a text for Google Maps without an OpenStreetMap object is refused: a moved place has neither", () => {
  expect(mappedPlaceInput({ ...found, osm: null })).toEqual({ code: "validation_failed", field: "mapsQuery", reason: "invalid" });
});

// For an admin's new user and for a sign-up through an invitation link alike.
const newcomer = { username: "newcomer", name: "New Comer", password: "long-enough-1" };
const userRefused = (field: string, reason: string) => ({ field, reason });

test("a new user is a username, a name and a password; username and name are trimmed, the username lowercased", () => {
  expect(newUserInput({ username: "  New.Comer_9- ", name: " New Comer ", password: " spaces kept ", isAdmin: true })).toEqual({
    username: "new.comer_9-",
    name: "New Comer",
    password: " spaces kept ",
  });
  expect(newUserInput({ ...newcomer, username: "abc" })).toMatchObject({ username: "abc" });
  expect(newUserInput({ ...newcomer, username: "a".repeat(30) })).toMatchObject({ username: "a".repeat(30) });
  expect(newUserInput({ ...newcomer, name: "n".repeat(100) })).toMatchObject({ name: "n".repeat(100) });
  expect(newUserInput({ ...newcomer, password: "exactly-10" })).toMatchObject({ password: "exactly-10" });
  expect(newUserInput({ ...newcomer, password: "p".repeat(200) })).toMatchObject({ password: "p".repeat(200) });
});

test("the username has 3 to 30 lowercase letters, digits, dots, dashes and underscores", () => {
  expect(newUserInput({ ...newcomer, username: undefined })).toEqual(userRefused("username", "required"));
  expect(newUserInput({ ...newcomer, username: 7 })).toEqual(userRefused("username", "required"));
  expect(newUserInput({ ...newcomer, username: "   " })).toEqual(userRefused("username", "required"));
  expect(newUserInput({ ...newcomer, username: "ab" })).toEqual(userRefused("username", "too_short"));
  expect(newUserInput({ ...newcomer, username: "a".repeat(31) })).toEqual(userRefused("username", "too_long"));
  for (const username of ["new comer", "new@comer", "nieuwkomer\u00e9", "new\u0000comer", "new+comer"]) {
    expect(newUserInput({ ...newcomer, username }), username).toEqual(userRefused("username", "invalid_characters"));
  }
});

test("the name has 1 to 100 characters, the password 10 to 200", () => {
  expect(newUserInput({ ...newcomer, name: undefined })).toEqual(userRefused("name", "required"));
  expect(newUserInput({ ...newcomer, name: " " })).toEqual(userRefused("name", "required"));
  expect(newUserInput({ ...newcomer, name: "n".repeat(101) })).toEqual(userRefused("name", "too_long"));
  expect(newUserInput({ ...newcomer, password: undefined })).toEqual(userRefused("password", "required"));
  expect(newUserInput({ ...newcomer, password: "" })).toEqual(userRefused("password", "required"));
  expect(newUserInput({ ...newcomer, password: "123456789" })).toEqual(userRefused("password", "too_short"));
  expect(newUserInput({ ...newcomer, password: "p".repeat(201) })).toEqual(userRefused("password", "too_long"));
});

test("the fields are checked in the order username, name, password", () => {
  expect(newUserInput({})).toEqual(userRefused("username", "required"));
  expect(newUserInput({ username: "newcomer" })).toEqual(userRefused("name", "required"));
});
