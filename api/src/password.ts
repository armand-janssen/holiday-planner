import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const argon2Async = promisify(argon2);

// The first of OWASP's recommended argon2id settings: 19 MiB of memory, 2 passes, 1 lane.
const memory = 19456;
const passes = 2;
const parallelism = 1;

// The PHC string format writes base64 without padding.
const base64 = (bytes: Buffer) => bytes.toString("base64").replace(/=+$/, "");

/** Too many password checks run and wait already: this one is not started. */
export class PasswordChecksBusy extends Error {
  constructor() {
    super("too many password checks at once");
  }
}

// Each check takes 19 MiB and a thread of Node's shared pool, which also reads files and looks up names.
let atOnce = 2;
let mostWaiting = 20;
let running = 0;
const waiting: (() => void)[] = [];

/**
 * The limits of the password checks from PASSWORD_CHECKS_AT_ONCE and PASSWORD_CHECKS_WAITING: 2
 * and 20 when not set. Throws, naming the setting, when the first is not a whole number above
 * zero or the second not one of 0 or more.
 */
export function passwordCheckSettings(env: Record<string, string | undefined> = process.env) {
  const setting = (name: string, fallback: number, least: number) => {
    const value = Number(env[name] || fallback);
    if (!Number.isInteger(value) || value < least) throw new Error(`${name} must be a whole number of ${least} or more`);
    return value;
  };
  return { atOnce: setting("PASSWORD_CHECKS_AT_ONCE", 2, 1), waiting: setting("PASSWORD_CHECKS_WAITING", 20, 0) };
}

/** Sets how many password checks run at once and how many more may wait their turn. */
export function limitPasswordChecks(limits: { atOnce: number; waiting: number }) {
  atOnce = limits.atOnce;
  mostWaiting = limits.waiting;
}

/**
 * A turn for one password check, reserved now: null when as many checks run and wait as the
 * limits allow. The promise gives, when it is this check's turn, the function that ends the turn.
 */
export function passwordCheckTurn(): Promise<() => void> | null {
  if (running >= atOnce && waiting.length >= mostWaiting) return null;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    // The turn goes to the one waiting longest.
    const next = waiting.shift();
    if (next) next();
    else running--;
  };
  if (running < atOnce) {
    running++;
    return Promise.resolve(end);
  }
  return new Promise((resolve) => waiting.push(() => resolve(end)));
}

/** Runs `check` in its turn: `turn` when one was reserved already, otherwise a new one. Throws PasswordChecksBusy when there is none. */
async function inTurn<T>(check: () => Promise<T>, turn = passwordCheckTurn()): Promise<T> {
  if (!turn) throw new PasswordChecksBusy();
  const end = await turn;
  try {
    return await check();
  } finally {
    end();
  }
}

const phcFormat = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

/** The argon2id hash of a password in the PHC string format, which carries its own salt and settings. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await inTurn(() =>
    argon2Async("argon2id", {
      message: password,
      nonce: salt,
      memory,
      passes,
      parallelism,
      tagLength: 32,
    }),
  );
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${base64(salt)}$${base64(hash)}`;
}

/**
 * Whether `password` is the one that `stored` (a hash from hashPassword) was made from. Checked
 * in `turn` when one was reserved with passwordCheckTurn, which then ends with the check.
 */
export async function verifyPassword(password: string, stored: string, turn?: Promise<() => void>): Promise<boolean> {
  const match = phcFormat.exec(stored);
  if (!match) {
    (await turn)?.();
    return false;
  }
  const expected = Buffer.from(match[5], "base64");
  const actual = await inTurn(
    () =>
      argon2Async("argon2id", {
        message: password,
        nonce: Buffer.from(match[4], "base64"),
        memory: Number(match[1]),
        passes: Number(match[2]),
        parallelism: Number(match[3]),
        tagLength: expected.length,
      }),
    turn,
  );
  return timingSafeEqual(actual, expected);
}
