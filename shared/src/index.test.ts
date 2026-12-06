import { expect, test } from "vitest";
import { THEMES, tripAccess, tripRole } from "./index.ts";

test("the themes a user can choose: the standard look first, then the seven holiday themes, then the eight of #105", () => {
  expect(THEMES).toEqual(["default", "beach", "forest", "mountains", "sunset", "camping", "river", "desert", "coast", "vineyard", "safari", "city", "winter", "night", "roadtrip", "aurora"]);
});

const user = (id: string, isAdmin = false) => ({ id, isAdmin });

test("the role of a user in a trip: owner, the member's permission, or none", () => {
  expect(tripRole(user("7"), { ownerId: "7", permission: null })).toBe("owner");
  expect(tripRole(user("8"), { ownerId: "7", permission: "reader" })).toBe("reader");
  expect(tripRole(user("8"), { ownerId: "7", permission: "writer" })).toBe("writer");
  expect(tripRole(user("8"), { ownerId: "7", permission: null })).toBe("none");
  // A permission this app does not know gives no access rather than some.
  expect(tripRole(user("8"), { ownerId: "7", permission: "editor" })).toBe("none");
});

test("an admin is admin in every trip but their own, also where they are a member", () => {
  expect(tripRole(user("9", true), { ownerId: "7", permission: null })).toBe("admin");
  expect(tripRole(user("9", true), { ownerId: "7", permission: "reader" })).toBe("admin");
  expect(tripRole(user("9", true), { ownerId: "7", permission: "writer" })).toBe("admin");
  expect(tripRole(user("9", true), { ownerId: "9", permission: null })).toBe("owner");
});

// The spec's table "Who may do what": what each role gets for each action.
test.each([
  ["owner", "view", "allowed"],
  ["owner", "edit", "allowed"],
  ["owner", "delete", "allowed"],
  ["owner", "share", "allowed"],
  // An admin may do what the owner may, in every trip.
  ["admin", "view", "allowed"],
  ["admin", "edit", "allowed"],
  ["admin", "delete", "allowed"],
  ["admin", "share", "allowed"],
  // A writer edits what is in the trip, but does not delete it or manage its sharing.
  ["writer", "view", "allowed"],
  ["writer", "edit", "allowed"],
  ["writer", "delete", "forbidden"],
  ["writer", "share", "forbidden"],
  ["reader", "view", "allowed"],
  ["reader", "edit", "forbidden"],
  ["reader", "delete", "forbidden"],
  ["reader", "share", "forbidden"],
  // For anyone else a trip does not exist, whatever they try.
  ["none", "view", "not_found"],
  ["none", "edit", "not_found"],
  ["none", "delete", "not_found"],
  ["none", "share", "not_found"],
] as const)("%s may %s: %s", (role, action, answer) => {
  expect(tripAccess(role, action)).toBe(answer);
});
