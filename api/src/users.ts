import type { User } from "@holiday-planner/shared";
import { inTransaction, type Db } from "./auth.ts";
import { hashPassword } from "./password.ts";

type Row = { id: string; username: string; name: string; is_admin: boolean; active: boolean };

// Never the password hash: it does not leave the API.
const columns = "id, username, name, is_admin, active";

const toUser = (row: Row, adminId: string): User => ({
  id: row.id,
  username: row.username,
  name: row.name,
  isAdmin: row.is_admin,
  active: row.active,
  isSelf: row.id === adminId,
});

/** All users, by username, for the admin with the id `adminId`. */
export async function listUsers(db: Db, adminId: string): Promise<User[]> {
  const found = await db.query<Row>(`select ${columns} from users order by username`);
  return found.rows.map((row) => toUser(row, adminId));
}

/** Creates an active user who is not an admin. Answers null when the username is taken. */
export async function createUser(db: Pick<Db, "query">, username: string, name: string, password: string): Promise<User | null> {
  return insertUser(db, username, name, await hashPassword(password));
}

/** `createUser` with the password already hashed, so a transaction need not wait for the hash. */
export async function insertUser(db: Pick<Db, "query">, username: string, name: string, passwordHash: string): Promise<User | null> {
  const created = await db.query<Row>(
    `insert into users (username, name, password_hash) values ($1, $2, $3)
     on conflict (username) do nothing returning ${columns}`,
    [username, name, passwordHash],
  );
  const row = created.rows.at(0);
  return row ? toUser(row, "") : null;
}

/** What an admin changes about a user. A key that is left out stays as it is. */
export type UserChanges = { password?: string; active?: boolean; isAdmin?: boolean };

/**
 * Changes the user with the id `id`, for the admin with the id `adminId`, at `now`. A new password and a
 * deactivation end all sessions of the user. A deactivation also revokes every open invitation link
 * the user made, and removing their admin flag the ones on trips they do not own (FR-65): a link
 * does not outlive the right to share that made it. Answers the user as it is now, null when there
 * is no such user, or "forbidden" (nothing changed) when `adminId` is no longer an active admin.
 */
export async function updateUser(db: Db, id: string, changes: UserChanges, adminId: string, now: Date): Promise<User | null | "forbidden"> {
  const passwordHash = changes.password === undefined ? null : await hashPassword(changes.password);
  return inTransaction(db, async (transaction) => {
    // Both users first, in id order so two admins changing each other wait instead of deadlocking:
    // a login under way ends before the sessions are read, and the admin cannot be demoted meanwhile.
    // An admin never changes their own admin status, so an active admin always remains.
    const locked = await transaction.query<{ id: string; admin: boolean }>(
      "select id, is_admin and active as admin from users where id in ($1, $2) order by id for no key update",
      [id, adminId],
    );
    if (!locked.rows.find((row) => row.id === adminId)?.admin) return "forbidden";
    // One statement, so the change, the end of the sessions and of the links come together or not at all.
    // Deleting the sessions (not only refusing them while inactive) keeps them ended after a reactivation;
    // revoking the links (not only refusing them) does the same, and shows them as revoked in the list.
    const updated = await transaction.query<Row>(
      `with ended as (
         delete from sessions where user_id = $1 and ($2::text is not null or $3::boolean = false)
       ), revoked as (
         update invites i set revoked_at = $5
          where i.created_by = $1 and i.revoked_at is null and i.expires_at > $5
            and ($3::boolean = false
              or ($4::boolean = false and not exists (select from trips t where t.id = i.trip_id and t.owner_id = $1)))
       )
       update users set
         password_hash = coalesce($2, password_hash),
         active = coalesce($3, active),
         is_admin = coalesce($4::boolean, is_admin)
        where id = $1
        returning ${columns}`,
      [id, passwordHash, changes.active ?? null, changes.isAdmin ?? null, now],
    );
    const row = updated.rows.at(0);
    return row ? toUser(row, adminId) : null;
  });
}
