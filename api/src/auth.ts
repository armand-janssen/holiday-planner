import { createHash, randomBytes, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { CurrentUser } from "@holiday-planner/shared";
import type { Pool, PoolClient } from "pg";
import { hashPassword, PasswordChecksBusy, passwordCheckTurn, verifyPassword } from "./password.ts";

/** The part of the database connection that the API uses. */
export type Db = Pick<Pool, "query" | "connect">;

/** One connection inside a transaction (`inTransaction`). */
export type Transaction = Pick<PoolClient, "query">;

/**
 * Runs `work` in one transaction on one connection: what it changes is saved together when it
 * answers, and not at all when it throws.
 */
export async function inTransaction<T>(db: Db, work: (transaction: Transaction) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("begin");
    const answer = await work(client);
    await client.query("commit");
    return answer;
  } catch (error) {
    // A failing rollback must not hide why the work failed.
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

type UserRow = {
  id: string;
  name: string;
  password_hash: string;
  is_admin: boolean;
  active: boolean;
  language: string | null;
  color_mode: string | null;
  theme: string;
};

/** `Armand ` and `armand` are the same account. */
export const normalizeUsername = (username: string) => username.trim().toLowerCase();

// Checked when the username is unknown, so that answer takes as long as a wrong password.
const dummyHash = hashPassword(randomBytes(16).toString("hex"));

// The database holds only this hash of the value in the cookie.
const sessionId = (token: string) => createHash("sha256").update(token).digest("hex");

/** The columns the current-user answer is made from. */
type CurrentUserRow = Pick<UserRow, "name" | "is_admin" | "language" | "color_mode" | "theme">;

const toCurrentUser = (row: CurrentUserRow): CurrentUser => ({
  name: row.name,
  isAdmin: row.is_admin,
  language: row.language,
  colorMode: row.color_mode,
  theme: row.theme,
});

/**
 * How many failed logins lock a username and client address, how many lock a username from all
 * addresses together, for how long, and how long a session lasts.
 */
export type LoginSettings = { maxAttempts: number; maxUsernameAttempts: number; attemptWindowMs: number; sessionMs: number };

/**
 * The login settings from LOGIN_MAX_ATTEMPTS, LOGIN_MAX_USERNAME_ATTEMPTS,
 * LOGIN_ATTEMPT_WINDOW_MINUTES and SESSION_DAYS, by default 10 attempts, 10 times those per
 * username, 15 minutes and 30 days. Throws, naming the setting, when one is not a whole number
 * above zero, or when the attempts per username are fewer than those per address.
 */
export function loginSettings(env: Record<string, string | undefined> = process.env): LoginSettings {
  const setting = (name: string, fallback: number) => {
    const value = Number(env[name] || fallback);
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`${name} must be a whole number above zero`);
    }
    return value;
  };
  const maxAttempts = setting("LOGIN_MAX_ATTEMPTS", 10);
  const maxUsernameAttempts = setting("LOGIN_MAX_USERNAME_ATTEMPTS", 10 * maxAttempts);
  if (maxUsernameAttempts < maxAttempts) {
    throw new Error("LOGIN_MAX_USERNAME_ATTEMPTS must not be below LOGIN_MAX_ATTEMPTS");
  }
  return {
    maxAttempts,
    maxUsernameAttempts,
    attemptWindowMs: setting("LOGIN_ATTEMPT_WINDOW_MINUTES", 15) * 60 * 1000,
    sessionMs: setting("SESSION_DAYS", 30) * 24 * 60 * 60 * 1000,
  };
}

export const defaultLoginSettings = loginSettings({});

/**
 * The address the login lock counts a visitor by: an IPv6 address by its /64 network (as
 * "2001:db8:1:2::/64"), since anyone with IPv6 has a whole /64 of addresses to try from; an IPv4
 * address as it is, also one mapped into IPv6 (::ffff:203.0.113.1 is 203.0.113.1); anything else
 * as it is.
 */
export function lockAddress(address: string): string {
  const bare = address.split("%")[0];
  if (isIP(bare) !== 6) return address;
  // A dotted IPv4 tail is the last two of the eight groups.
  const [head, tail] = bare.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) =>
    `${((+a << 8) | +b).toString(16)}:${((+c << 8) | +d).toString(16)}`,
  ).split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  const numbers = groups.map((group) => parseInt(group, 16));
  if (numbers.slice(0, 5).every((n) => n === 0) && numbers[5] === 0xffff) {
    return [numbers[6] >> 8, numbers[6] & 255, numbers[7] >> 8, numbers[7] & 255].join(".");
  }
  return `${numbers.slice(0, 4).map((n) => n.toString(16)).join(":")}::/64`;
}

/**
 * Counts a password attempt for a username and client address, before the password is checked.
 * Answers false, whatever the password will turn out to be, while the last `attemptWindowMs`
 * hold `maxAttempts` or more failed attempts for the combination, or `maxUsernameAttempts` or more
 * for the username from all addresses together. After a wrong password the attempt stays, as the
 * stored failed one; after a correct one the caller clears the count of the combination only, so
 * the username's count from other addresses stays until it is `attemptWindowMs` old.
 */
async function countAttempt(
  db: Db,
  combination: string[],
  now: Date,
  { maxAttempts, maxUsernameAttempts, attemptWindowMs }: Pick<LoginSettings, "maxAttempts" | "maxUsernameAttempts" | "attemptWindowMs">,
): Promise<boolean> {
  const windowStart = new Date(now.getTime() - attemptWindowMs);
  await db.query(
    "delete from login_attempts where username = $1 and client_address = $2 and attempted_at <= $3",
    [...combination, windowStart],
  );
  // Stored before the password is checked, so attempts sent at the same moment count each other
  // and cannot all slip past the lock. Taken back when the combination is locked.
  const attempt = randomUUID();
  await db.query(
    "insert into login_attempts (id, username, client_address, attempted_at) values ($1, $2, $3, $4)",
    [attempt, ...combination, now],
  );
  const overTheLimit = await db.query(
    "select 1 from login_attempts where username = $1 and client_address = $2 offset $3 limit 1",
    [...combination, maxAttempts],
  );
  // Other addresses' attempts are deleted only by the clean-up, so the window is asked here.
  const overTheUsernameLimit = await db.query(
    "select 1 from login_attempts where username = $1 and attempted_at > $2 offset $3 limit 1",
    [combination[0], windowStart, maxUsernameAttempts],
  );
  if (overTheLimit.rows.length === 0 && overTheUsernameLimit.rows.length === 0) return true;
  await db.query("delete from login_attempts where id = $1", [attempt]);
  return false;
}

const clearAttempts = (db: Db, combination: string[]) =>
  db.query("delete from login_attempts where username = $1 and client_address = $2", combination);

/**
 * Starts a session. Answers null for an unknown username, a wrong password and a
 * deactivated account alike; otherwise the user and the value for the session cookie.
 * Answers "locked", whatever the password, while the last `attemptWindowMs` hold `maxAttempts`
 * or more failed logins for this username from this client address (an IPv6 one: its /64), or
 * `maxUsernameAttempts` or more for this username from all addresses together. Answers "busy",
 * without counting an attempt, when as many password checks run and wait as their limits allow.
 */
export async function login(
  db: Db,
  username: string,
  password: string,
  address: string,
  now: Date,
  settings: LoginSettings,
): Promise<{ token: string; user: CurrentUser } | "locked" | "busy" | null> {
  // The unknown username's hash is made before a turn is taken: made in it, it would wait for itself.
  const unknownHash = await dummyHash;
  // Reserved before the attempt is counted: a full queue is no failed login.
  const turn = passwordCheckTurn();
  if (!turn) return "busy";
  const combination = [normalizeUsername(username), lockAddress(address)];
  let correct = false;
  let row: UserRow | undefined;
  try {
    if (!(await countAttempt(db, combination, now, settings))) return "locked";
    const found = await db.query<UserRow>(
      "select id, name, password_hash, is_admin, active, language, color_mode, theme from users where username = $1",
      [combination[0]],
    );
    row = found.rows.at(0);
    correct = await verifyPassword(password, row?.password_hash ?? unknownHash, turn);
  } finally {
    // Ends the turn when the check did not run; a second end does nothing.
    void turn.then((end) => end());
  }
  if (!row || !row.active || !correct) return null;
  const token = randomBytes(32).toString("base64url");
  // Only while what was checked still holds: a password reset or deactivation that landed in
  // the meantime ended the user's sessions, and this one must not outlive it. The share lock
  // makes one that is under way wait for this insert, or this insert wait for it and re-check.
  const started = await db.query(
    `insert into sessions (id, user_id, expires_at)
     select $1, id, $3 from users where id = $2 and active and password_hash = $4 for share
     returning 1`,
    [sessionId(token), row.id, new Date(now.getTime() + settings.sessionMs), row.password_hash],
  );
  if (started.rows.length === 0) return null;
  await clearAttempts(db, combination);
  return { token, user: toCurrentUser(row) };
}

/** Starts a session of the user with the id `userId`, lasting `sessionMs` from `now`. Answers the value for the session cookie. */
export async function startSession(db: Pick<Db, "query">, userId: string, now: Date, sessionMs: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.query("insert into sessions (id, user_id, expires_at) values ($1, $2, $3)", [
    sessionId(token),
    userId,
    new Date(now.getTime() + sessionMs),
  ]);
  return token;
}

/**
 * The user of a session cookie's value and that user's id, or null when that is not a session
 * of an active user or it has expired. Being used makes the session last `sessionMs` from
 * `now` again.
 */
export async function sessionUser(
  db: Db,
  token: string,
  now: Date,
  sessionMs: number,
): Promise<{ id: string; user: CurrentUser } | null> {
  const found = await db.query<CurrentUserRow & Pick<UserRow, "id">>(
    `update sessions s set expires_at = $3
       from users u
      where s.id = $1 and u.id = s.user_id and u.active and s.expires_at > $2
      returning u.id, u.name, u.is_admin, u.language, u.color_mode, u.theme`,
    [sessionId(token), now, new Date(now.getTime() + sessionMs)],
  );
  const row = found.rows.at(0);
  return row ? { id: row.id, user: toCurrentUser(row) } : null;
}

/** The user of a session cookie's value: see `sessionUser`. */
export const currentUser = async (db: Db, token: string, now: Date, sessionMs: number) =>
  (await sessionUser(db, token, now, sessionMs))?.user ?? null;

/** What a user changes about themselves. A key that is left out stays as it is. */
export type ProfileChanges = {
  name?: string;
  language?: string | null;
  colorMode?: string | null;
  theme?: string;
  password?: { current: string; next: string };
};

/**
 * Changes the user of a session cookie's value, and nobody else. A new password needs the
 * current one and ends all other sessions of the user. Answers the user as it is now, null
 * when the session does not exist, and "wrong_password" (nothing changed) when the current
 * password is not right. Wrong current passwords count as failed logins of the user from the
 * client address `address`: while those lock the combination the answer is "locked", whatever
 * the current password. Throws PasswordChecksBusy, without counting an attempt, when the
 * password checks' queue is full.
 */
export async function updateProfile(
  db: Db,
  token: string,
  changes: ProfileChanges,
  address: string,
  now: Date,
  settings: LoginSettings,
): Promise<CurrentUser | "wrong_password" | "locked" | null> {
  const id = sessionId(token);
  let passwordHash: string | null = null;
  if (changes.password) {
    const found = await db.query<Pick<UserRow, "password_hash"> & { username: string }>(
      "select u.username, u.password_hash from sessions s join users u on u.id = s.user_id where s.id = $1",
      [id],
    );
    const row = found.rows.at(0);
    if (!row) return null;
    const combination = [row.username, lockAddress(address)];
    // Reserved before the attempt is counted, as at a login: a full queue is no wrong password.
    const turn = passwordCheckTurn();
    if (!turn) throw new PasswordChecksBusy();
    let correct = false;
    try {
      if (!(await countAttempt(db, combination, now, settings))) return "locked";
      correct = await verifyPassword(changes.password.current, row.password_hash, turn);
    } finally {
      void turn.then((end) => end());
    }
    if (!correct) return "wrong_password";
    await clearAttempts(db, combination);
    passwordHash = await hashPassword(changes.password.next);
  }
  const updated = await inTransaction(db, async (transaction) => {
    // The user first, as a login locks it: a login under way ends before the sessions are read.
    await transaction.query(
      "select from sessions s join users u on u.id = s.user_id where s.id = $1 for no key update of u",
      [id],
    );
    // One statement, so the new password and the end of the other sessions come together or not at all.
    return transaction.query<CurrentUserRow>(
      `with ended as (
         delete from sessions
          where $8::text is not null and id <> $1
            and user_id = (select user_id from sessions where id = $1)
       )
       update users u set
         name = coalesce($2, u.name),
         language = case when $3 then $4 else u.language end,
         color_mode = case when $5 then $6 else u.color_mode end,
         theme = coalesce($7, u.theme),
         password_hash = coalesce($8, u.password_hash)
         from sessions s
        where s.id = $1 and u.id = s.user_id
        returning u.name, u.is_admin, u.language, u.color_mode, u.theme`,
      [
        id,
        changes.name ?? null,
        changes.language !== undefined,
        changes.language ?? null,
        changes.colorMode !== undefined,
        changes.colorMode ?? null,
        changes.theme ?? null,
        passwordHash,
      ],
    );
  });
  const row = updated.rows.at(0);
  return row ? toCurrentUser(row) : null;
}

export async function logout(db: Db, token: string): Promise<void> {
  await db.query("delete from sessions where id = $1", [sessionId(token)]);
}

/**
 * Deletes what no longer counts at `now`: expired sessions, failed logins older than the window,
 * and invitation links that expired or were revoked more than 30 days ago.
 */
export async function cleanUp(db: Db, now: Date, { attemptWindowMs }: LoginSettings): Promise<void> {
  await db.query("delete from sessions where expires_at <= $1", [now]);
  await db.query("delete from login_attempts where attempted_at <= $1", [
    new Date(now.getTime() - attemptWindowMs),
  ]);
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  await db.query("delete from invites where expires_at <= $1 or revoked_at <= $1", [monthAgo]);
}

/** For the test controls: nobody is locked any more. */
export async function clearLoginAttempts(db: Db): Promise<void> {
  await db.query("delete from login_attempts");
}

/**
 * Makes sure an active admin exists. When there is none, the admin comes from ADMIN_USERNAME
 * and ADMIN_PASSWORD; an existing user with that username is reactivated and made admin and
 * keeps its password. Throws, naming the setting, when one is missing or the password is too short.
 */
export async function seedAdmin(
  db: Db,
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  const admins = await db.query("select 1 from users where is_admin and active limit 1");
  if (admins.rows.length > 0) return;
  const username = normalizeUsername(env.ADMIN_USERNAME ?? "");
  const password = env.ADMIN_PASSWORD ?? "";
  if (!username) throw new Error("there is no active admin and ADMIN_USERNAME is not set");
  if (!password) throw new Error("there is no active admin and ADMIN_PASSWORD is not set");
  if (password.length < 10) {
    throw new Error("there is no active admin and ADMIN_PASSWORD is shorter than 10 characters");
  }
  await db.query(
    `insert into users (username, name, password_hash, is_admin) values ($1, $1, $2, true)
     on conflict (username) do update set is_admin = true, active = true`,
    [username, await hashPassword(password)],
  );
  console.log(`admin account ready: ${username}`);
}
