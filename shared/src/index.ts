import type { Place } from "./coordinates.ts";
import type { TravelProfile } from "./travel-times.ts";
import type { CrossingDates } from "./crossings.ts";
import type { StayDates } from "./stays.ts";

export * from "./coordinates.ts";
export * from "./crossings.ts";
export * from "./dates.ts";
export * from "./days.ts";
export * from "./example-photos.ts";
export * from "./legs.ts";
export * from "./place-details.ts";
export * from "./pois.ts";
export * from "./price.ts";
export * from "./stays.ts";
export * from "./strip.ts";
export * from "./timeline.ts";
export * from "./travel-times.ts";

/** Path of the API's health endpoint. */
export const HEALTH_PATH = "/health";

/** Body of every error answer of the API. `field` and `reason` come with `validation_failed`. */
export type ApiError = { code: string; field?: string; reason?: string };

/**
 * Answer of the API's current-user endpoint. Language and colour mode are null until the user
 * chooses: follow the device. The theme is one of THEMES, "default" until the user chooses.
 */
export type CurrentUser = {
  name: string;
  isAdmin: boolean;
  language: string | null;
  colorMode: string | null;
  theme: string;
};

/** Answer of GET /auth/me: the current user, with the most minutes of a reachability area per travel profile (5 up to these, in steps of 5). */
export type Me = CurrentUser & { isochroneMaxMinutes: Record<TravelProfile, number> };

/** A user in the admin's user list. `isSelf` marks the admin who asked. */
export type User = {
  id: string;
  username: string;
  name: string;
  isAdmin: boolean;
  active: boolean;
  isSelf: boolean;
};

/** The codes of the UI languages a user can choose. */
export const LANGUAGES = ["nl", "en"] as const;

/** The codes of the colour modes a user can choose. */
export const COLOR_MODES = ["light", "dark"] as const;

/** The codes of the themes a user can choose; "default" is the standard look. */
export const THEMES = ["default", "beach", "forest", "mountains", "sunset", "camping", "river", "desert", "coast", "vineyard", "safari", "city", "winter", "night", "roadtrip", "aurora"] as const;

/** The codes of the ways to travel between home and the stays of a trip. */
export const TRAVEL_MODES = ["car", "caravan", "camper"] as const;

export type TravelMode = (typeof TRAVEL_MODES)[number];

/** A trip as the API gives it. The dates are calendar dates (`2026-07-04`), without time or time zone. */
export type Trip = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  travelMode: TravelMode;
  /** Where the journey starts and ends. Null when the trip starts at the first stay. */
  home: Place | null;
};

/** The permissions a member of a trip can have. The owner is not a member. */
export const PERMISSIONS = ["reader", "writer"] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * What a user is in a trip: owner, a member's permission, or nothing. `admin`: an admin in
 * someone else's trip, who may do what its owner may.
 */
export type TripRole = "owner" | "admin" | Permission | "none";

/** A trip as the API gives it to one user, with what that user is in it. */
export type TripWithRole = Trip & { role: TripRole };

/**
 * A trip in the trip list: with whether it has a header photo of its own (FR-82), the dates of its
 * stays that have them and of its crossings in date order for its timeline strip (FR-83), and its owner's name in an admin's list of all trips.
 */
export type ListedTrip = TripWithRole & { headerPhoto: boolean; stays: StayDates[]; crossings: CrossingDates[]; ownerName?: string };

/**
 * What can be done with a trip and everything in it. `share`: see, create and revoke its
 * invitation links, and change and remove its members.
 */
export type TripAction = "view" | "edit" | "delete" | "share";

// The spec's table "Who may do what".
const tripActions: Record<TripRole, readonly TripAction[]> = {
  owner: ["view", "edit", "delete", "share"],
  admin: ["view", "edit", "delete", "share"],
  writer: ["view", "edit"],
  reader: ["view"],
  none: [],
};

/**
 * The role of `user` in a trip, from its owner and that user's member permission (null when not
 * a member). An admin is admin in every trip they do not own, above any permission they have.
 * A permission this code does not know gives no role.
 */
export function tripRole(user: { id: string; isAdmin: boolean }, trip: { ownerId: string; permission: string | null }): TripRole {
  if (trip.ownerId === user.id) return "owner";
  if (user.isAdmin) return "admin";
  return PERMISSIONS.find((code) => code === trip.permission) ?? "none";
}

/**
 * A member of a trip as its member list shows them: the display name and the permission, or
 * `owner`. Only to whoever may share the trip, a member (not the owner) also has the user's id, to
 * change or remove them by.
 */
export type Member = { name: string; permission: Permission | "owner"; userId?: string };

/** What the public invitation endpoint tells about a valid link, and nothing else. */
export type InviteInfo = { tripName: string; permission: Permission; inviterName: string };

/** What a link is now, on the API's clock: a revoked link stays revoked, whatever its expiry. */
export type InviteState = "active" | "expired" | "revoked";

/** An invitation link in the owner's list: named by its id, never by its token. */
export type Invite = { id: string; permission: Permission; expiresAt: string; state: InviteState };

/** A new invitation link: the token is shown once, the API keeps only its hash. */
export type NewInvite = { token: string; permission: Permission; expiresAt: string };

/**
 * Whether someone with `role` in a trip may do `action` with it. Without a role the trip does
 * not exist for them (`not_found`), so nobody learns that it does. A member without the right
 * gets `forbidden`.
 */
export function tripAccess(role: TripRole, action: TripAction): "allowed" | "forbidden" | "not_found" {
  if (role === "none") return "not_found";
  return tripActions[role].includes(action) ? "allowed" : "forbidden";
}
