import { expect, test, vi } from "vitest";
import type { Db } from "./auth.ts";
import { hashPassword } from "./password.ts";
import { signUp } from "./sharing.ts";

// A hash that finishes only when the test says so.
let finishHash: (hash: string) => void = () => {};
vi.mock("./password.ts", () => ({
  hashPassword: vi.fn(() => new Promise<string>((resolve) => (finishHash = resolve))),
}));

test("a sign-up hashes the password before it takes a connection from the pool", async () => {
  const query = vi.fn(async () => ({ rows: [] }));
  const connect = vi.fn(async () => ({ query, release: () => {} }));
  const signingUp = signUp({ query, connect } as unknown as Db, "A".repeat(43), { username: "newcomer", name: "New", password: "long-enough-1" }, new Date(), 1000);
  await vi.waitFor(() => expect(hashPassword).toHaveBeenCalledWith("long-enough-1"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(connect).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
  finishHash("the-hash");
  // The fake database has no user to answer: the username counts as taken.
  expect(await signingUp).toBe("username_taken");
  expect(connect).toHaveBeenCalledOnce();
  expect(query).toHaveBeenCalledWith(expect.stringContaining("insert into users"), ["newcomer", "New", "the-hash"]);
});
