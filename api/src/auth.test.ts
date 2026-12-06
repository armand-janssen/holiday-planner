import { expect, test, vi } from "vitest";
import { inTransaction, lockAddress, type Db } from "./auth.ts";

// A connection that keeps what it is asked, in order.
function connection(fail?: (sql: string) => boolean) {
  const asked: string[] = [];
  const client = {
    query: vi.fn(async (sql: string) => {
      asked.push(sql);
      if (fail?.(sql)) throw new Error(`${sql} failed`);
      return { rows: [] };
    }),
    release: vi.fn(() => asked.push("release")),
  };
  return { asked, db: { connect: async () => client } as unknown as Db };
}

test("the work of a transaction is committed when it answers, and the connection given back", async () => {
  const { asked, db } = connection();
  const answer = await inTransaction(db, async (transaction) => {
    await transaction.query("select 1");
    return "done";
  });
  expect(answer).toBe("done");
  expect(asked).toEqual(["begin", "select 1", "commit", "release"]);
});

test("work that throws is rolled back, the connection given back and the error passed on", async () => {
  const { asked, db } = connection();
  const failure = new Error("no such stay");
  await expect(
    inTransaction(db, async (transaction) => {
      await transaction.query("select 1");
      throw failure;
    }),
  ).rejects.toBe(failure);
  expect(asked).toEqual(["begin", "select 1", "rollback", "release"]);
});

test("a rollback that fails too does not hide why the work failed", async () => {
  const { asked, db } = connection((sql) => sql === "select 1" || sql === "rollback");
  await expect(inTransaction(db, (transaction) => transaction.query("select 1"))).rejects.toThrow("select 1 failed");
  expect(asked).toEqual(["begin", "select 1", "rollback", "release"]);
});

test("the lock counts an IPv6 address by its /64 network, and any other address as it is", () => {
  expect(lockAddress("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
  expect(lockAddress("2001:0DB8:0001:0002::1")).toBe("2001:db8:1:2::/64");
  expect(lockAddress("2001:db8::1")).toBe("2001:db8:0:0::/64");
  expect(lockAddress("2001:db8:1:2:3::")).toBe("2001:db8:1:2::/64");
  expect(lockAddress("::1")).toBe("0:0:0:0::/64");
  expect(lockAddress("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  expect(lockAddress("64:ff9b::192.0.2.1")).toBe("64:ff9b:0:0::/64");
  expect(lockAddress("::")).toBe("0:0:0:0::/64");
  expect(lockAddress("1:2:3:4:5:6:7::")).toBe("1:2:3:4::/64");
  // An IPv4 address is one visitor, however IPv6 spells it.
  expect(lockAddress("203.0.113.1")).toBe("203.0.113.1");
  expect(lockAddress("::ffff:203.0.113.1")).toBe("203.0.113.1");
  expect(lockAddress("::ffff:cb00:7101")).toBe("203.0.113.1");
  expect(lockAddress("0:0:0:0:0:ffff:203.0.113.1")).toBe("203.0.113.1");
  expect(lockAddress("::FFFF:CB00:7101")).toBe("203.0.113.1");
  expect(lockAddress("")).toBe("");
});
