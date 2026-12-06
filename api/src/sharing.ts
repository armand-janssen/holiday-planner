import { createHash, randomBytes } from "node:crypto";
import type { Invite, InviteInfo, Member, NewInvite, Permission } from "@holiday-planner/shared";
import { inTransaction, startSession, type Db } from "./auth.ts";
import { hashPassword } from "./password.ts";
import { insertUser } from "./users.ts";
import type { NewUser } from "./validation.ts";

/** How long an invitation link can be used. */
export const INVITE_MS = 7 * 24 * 60 * 60 * 1000;

// The database holds only this hash of the token in the link, as it does for session cookies.
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** A token as `createInvite` makes them: 32 random bytes, base64url. Anything else is no link. */
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

/** Makes an invitation link to the trip `tripId` (one `accessTrip` allowed to share), valid for 7 days from `now`. */
export async function createInvite(db: Db, tripId: string, userId: string, permission: Permission, now: Date): Promise<NewInvite> {
  // 256 bits from the operating system's random source.
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + INVITE_MS);
  await db.query(
    "insert into invites (token_hash, trip_id, permission, created_by, expires_at) values ($1, $2, $3, $4, $5)",
    [tokenHash(token), tripId, permission, userId, expiresAt],
  );
  return { token, permission, expiresAt: expiresAt.toISOString() };
}

// A link that is valid at $2: known, not expired and not revoked. A deleted trip took its links with it.
const validInvite = `select i.trip_id, i.permission, t.owner_id, t.name as trip_name, u.name as inviter_name
  from invites i join trips t on t.id = i.trip_id join users u on u.id = i.created_by
  where i.token_hash = $1 and i.expires_at > $2 and i.revoked_at is null`;

/**
 * What a link tells anyone who has it: the trip's name, the permission and who made the link.
 * Null for an unknown, expired or revoked link alike.
 */
export async function inviteInfo(db: Db, token: string, now: Date): Promise<InviteInfo | null> {
  if (!tokenPattern.test(token)) return null;
  const found = await db.query<{ trip_name: string; permission: Permission; inviter_name: string }>(validInvite, [tokenHash(token), now]);
  const row = found.rows.at(0);
  return row ? { tripName: row.trip_name, permission: row.permission, inviterName: row.inviter_name } : null;
}

/**
 * Makes the user with the id `userId` a member of the link's trip, with the link's permission.
 * Someone who already is a member, the owner or an admin stays as they are. Answers the trip's id, or
 * null for an unknown, expired or revoked link alike.
 */
export async function acceptInvite(db: Pick<Db, "query">, token: string, userId: string, now: Date): Promise<string | null> {
  if (!tokenPattern.test(token)) return null;
  // One statement, and the primary key decides: accepts sent at the same moment add the user once.
  // Locks in the order a trip delete and a removal take them, so they wait for each other and never
  // deadlock: the trip first (in the filter, before the row is locked), then the link. Behind a removal
  // that revokes the link, or a delete that takes the trip, the link is then not valid.
  const accepted = await db.query<{ trip_id: string }>(
    `with invite as (${validInvite} and exists (select from trips where id = i.trip_id for key share) for share of i),
     added as (
       insert into trip_members (trip_id, user_id, permission)
       select trip_id, $3, permission from invite
        where owner_id <> $3 and not (select is_admin from users where id = $3)
       on conflict (trip_id, user_id) do nothing
     )
     select trip_id from invite`,
    [tokenHash(token), now, userId],
  ).catch((error: unknown) => {
    // The trip was deleted between reading the link and adding the member: its link is gone with it.
    if ((error as { constraint?: unknown } | null)?.constraint === "trip_members_trip_id_fkey") return { rows: [] };
    throw error;
  });
  return accepted.rows.at(0)?.trip_id ?? null;
}

/**
 * Creates the user `user`, never an admin, makes them a member of the link's trip with the link's
 * permission and starts their session: all of it or nothing. Answers the trip's id and the value
 * for the session cookie, "username_taken", or "invite_invalid" for a link that is not valid (any
 * more) as `acceptInvite` decides.
 */
export async function signUp(
  db: Db,
  token: string,
  user: NewUser,
  now: Date,
  sessionMs: number,
): Promise<{ tripId: string; session: string } | "username_taken" | "invite_invalid"> {
  const invalid = new Error("invite_invalid");
  // Before the transaction: a connection is not held for the slow hash, so many sign-ups at once cannot starve the pool.
  const passwordHash = await hashPassword(user.password);
  try {
    return await inTransaction(db, async (transaction) => {
      // Sign-ups with the same username at the same moment wait here for each other: one account.
      const created = await insertUser(transaction, user.username, user.name, passwordHash);
      if (!created) return "username_taken";
      const tripId = await acceptInvite(transaction, token, created.id, now);
      // Thrown, so the transaction takes the new user back with it.
      if (!tripId) throw invalid;
      return { tripId, session: await startSession(transaction, created.id, now, sessionMs) };
    });
  } catch (error) {
    if (error === invalid) return "invite_invalid";
    throw error;
  }
}

/**
 * The member list of a trip that `accessTrip` allowed: the owner first, then the members by name.
 * With `withIds` (for whoever may share the trip) each member also has the user's id.
 */
export async function listMembers(db: Db, tripId: string, withIds: boolean): Promise<Member[]> {
  const found = await db.query<Member & { user_id: string | null }>(
    `select u.name, 'owner' as permission, null as user_id, 0 as rank from trips t join users u on u.id = t.owner_id where t.id = $1
     union all
     select u.name, m.permission, u.id, 1 from trip_members m join users u on u.id = m.user_id where m.trip_id = $1
     order by rank, name`,
    [tripId],
  );
  return found.rows.map(({ name, permission, user_id }) => (withIds && user_id ? { name, permission, userId: user_id } : { name, permission }));
}

/** The links of a trip that `accessTrip` allowed to share, newest first, each with its state at `now`. */
export async function listInvites(db: Db, tripId: string, now: Date): Promise<Invite[]> {
  const found = await db.query<{ id: string; permission: Permission; expires_at: Date; state: Invite["state"] }>(
    `select id, permission, expires_at,
            case when revoked_at is not null then 'revoked' when expires_at <= $2 then 'expired' else 'active' end as state
       from invites where trip_id = $1 order by id desc`,
    [tripId, now],
  );
  return found.rows.map(({ id, permission, expires_at, state }) => ({ id, permission, expiresAt: expires_at.toISOString(), state }));
}

/** Revokes the link `inviteId` of the trip `tripId` at `now`; a revoked link keeps its time. False when the trip has no such link. */
export async function revokeInvite(db: Db, tripId: string, inviteId: string, now: Date): Promise<boolean> {
  const revoked = await db.query("update invites set revoked_at = coalesce(revoked_at, $3) where trip_id = $1 and id = $2", [tripId, inviteId, now]);
  return revoked.rowCount === 1;
}

/** Gives the member `userId` of the trip `tripId` the permission `permission`. False when they are no member. */
export async function changeMember(db: Db, tripId: string, userId: string, permission: Permission): Promise<boolean> {
  const changed = await db.query("update trip_members set permission = $3 where trip_id = $1 and user_id = $2", [tripId, userId, permission]);
  return changed.rowCount === 1;
}

/**
 * Removes the member `userId` from the trip `tripId` and revokes the trip's open links at `now`,
 * so the removed member cannot join again with a link they still have: both or neither. False,
 * and nothing revoked, when they are no member.
 */
export async function removeMember(db: Db, tripId: string, userId: string, now: Date): Promise<boolean> {
  const noMember = new Error("no member");
  try {
    return await inTransaction(db, async (transaction) => {
      // The trip, then the links, as `acceptInvite` and a trip delete lock them: they wait for each other, never deadlock.
      const trip = await transaction.query("select from trips where id = $1 for key share", [tripId]);
      if (trip.rowCount !== 1) throw noMember;
      await transaction.query("update invites set revoked_at = $2 where trip_id = $1 and revoked_at is null and expires_at > $2", [tripId, now]);
      const removed = await transaction.query("delete from trip_members where trip_id = $1 and user_id = $2", [tripId, userId]);
      // Thrown, so the transaction takes the revoked links back with it.
      if (removed.rowCount !== 1) throw noMember;
      return true;
    });
  } catch (error) {
    if (error === noMember) return false;
    throw error;
  }
}
