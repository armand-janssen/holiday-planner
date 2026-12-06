import { afterEach, describe, expect, test } from "vitest";
import { hashPassword, limitPasswordChecks, PasswordChecksBusy, passwordCheckSettings, passwordCheckTurn, verifyPassword } from "./password.ts";

test("a password is stored as an argon2id hash that does not contain the password", async () => {
  const hash = await hashPassword("correct horse battery");
  expect(hash).toMatch(/^\$argon2id\$v=19\$m=\d+,t=\d+,p=\d+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/);
  expect(hash).not.toContain("correct horse battery");
});

test("the right password matches its hash and a wrong one does not", async () => {
  const hash = await hashPassword("correct horse battery");
  expect(await verifyPassword("correct horse battery", hash)).toBe(true);
  expect(await verifyPassword("correct horse batterx", hash)).toBe(false);
});

test("the same password gives a different hash every time", async () => {
  expect(await hashPassword("correct horse battery")).not.toBe(await hashPassword("correct horse battery"));
});

test("a hash made elsewhere with other argon2id settings is still verified", async () => {
  // Made with the argon2 command line tool: echo -n password | argon2 somesalt -id -t 2 -m 16 -p 4 -e
  const reference =
    "$argon2id$v=19$m=65536,t=2,p=4$c29tZXNhbHQ$GpZ3sK/oH9p7VIiV56G/64Zo/8GaUw434IimaPqxwCo";
  expect(await verifyPassword("password", reference)).toBe(true);
  expect(await verifyPassword("passwore", reference)).toBe(false);
});

test("nothing matches a stored value that is not an argon2id hash", async () => {
  expect(await verifyPassword("password", "password")).toBe(false);
  expect(await verifyPassword("", "")).toBe(false);
});

describe("the limit of password checks", () => {
  afterEach(() => limitPasswordChecks(passwordCheckSettings({})));

  test("at most `atOnce` run, the next ones get their turn in order, and past `waiting` none is reserved", async () => {
    limitPasswordChecks({ atOnce: 2, waiting: 2 });
    const turns = [1, 2, 3, 4].map(() => passwordCheckTurn()!);
    expect(passwordCheckTurn()).toBeNull();
    const started: number[] = [];
    turns.forEach((turn, index) => void turn.then(() => started.push(index + 1)));
    await new Promise((resolve) => setTimeout(resolve));
    expect(started).toEqual([1, 2]);
    const second = await turns[1]!;
    second();
    // Ending a turn twice gives away no second one.
    second();
    await new Promise((resolve) => setTimeout(resolve));
    expect(started).toEqual([1, 2, 3]);
    (await turns[0]!)();
    (await turns[2]!)();
    (await turns[3]!)();
    // All ended: two run at once again.
    const again = [passwordCheckTurn(), passwordCheckTurn(), passwordCheckTurn()];
    expect(await Promise.race([again[2], new Promise((resolve) => setTimeout(() => resolve("waits"), 10))])).toBe("waits");
    for (const turn of again) (await turn!)();
  });

  test("a hash or check that finds the queue full is not started, and a reserved turn is used for the check", async () => {
    const hash = await hashPassword("correct horse battery");
    limitPasswordChecks({ atOnce: 1, waiting: 0 });
    const held = passwordCheckTurn()!;
    await expect(hashPassword("correct horse battery")).rejects.toBeInstanceOf(PasswordChecksBusy);
    await expect(verifyPassword("correct horse battery", hash)).rejects.toBeInstanceOf(PasswordChecksBusy);
    expect(await verifyPassword("correct horse battery", hash, held)).toBe(true);
    // The check ended the turn.
    expect(passwordCheckTurn()).not.toBeNull();
  });

  test("the limits come from the settings: 2 at once and 20 waiting when not set", () => {
    expect(passwordCheckSettings({})).toEqual({ atOnce: 2, waiting: 20 });
    expect(passwordCheckSettings({ PASSWORD_CHECKS_AT_ONCE: "4", PASSWORD_CHECKS_WAITING: "0" })).toEqual({ atOnce: 4, waiting: 0 });
    for (const value of ["0", "-1", "1.5", "abc"]) {
      expect(() => passwordCheckSettings({ PASSWORD_CHECKS_AT_ONCE: value })).toThrow("PASSWORD_CHECKS_AT_ONCE must be a whole number of 1 or more");
    }
    for (const value of ["-1", "1.5", "abc"]) {
      expect(() => passwordCheckSettings({ PASSWORD_CHECKS_WAITING: value })).toThrow("PASSWORD_CHECKS_WAITING must be a whole number of 0 or more");
    }
  });
});
