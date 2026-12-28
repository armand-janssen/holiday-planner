import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { migrate } from "./migrate.ts";

// scripts/backup.sh for real: the script in the backup service's own image, on the test stack's
// database. Its heartbeat (NFR-29) calls a local https listener, never a real host.
const script = fileURLToPath(new URL("../../scripts/backup.sh", import.meta.url));
const compose = readFileSync(fileURLToPath(new URL("../../docker-compose.yml", import.meta.url)), "utf8");
const image = (() => {
  // The backup service's lines, up to the next service or top-level key.
  const backupService = /\n {2}backup:\n((?: {4}.*\n| *#.*\n|\s*\n)*)/.exec(compose)?.[1] ?? "";
  const found = /^ {4}image: (\S+)$/m.exec(backupService)?.[1];
  if (!found) throw new Error("docker-compose.yml: the backup service has no image line");
  return found;
})();

const temp = mkdtempSync(join(tmpdir(), "backup-heartbeat-"));
const certs = join(temp, "certs");

/**
 * A self-signed certificate for host.docker.internal, valid from a day ago: the container's clock
 * may be behind this machine's (Docker Desktop after a sleep). `openssl ca -startdate` works alike
 * in OpenSSL 3.0 and later and in macOS' LibreSSL; `req -x509` has no portable start date. The name
 * comes from the config's x509_extensions, so every one of them makes an X.509 version 3 certificate.
 */
function makeCertificate() {
  const run = (...args: string[]) => execFileSync("openssl", args, { cwd: certs, stdio: ["ignore", "ignore", "pipe"] });
  mkdirSync(certs);
  writeFileSync(join(certs, "index.txt"), "");
  writeFileSync(join(certs, "serial"), "01\n");
  writeFileSync(
    join(certs, "ca.cnf"),
    "[ca]\ndefault_ca = d\n[d]\ndatabase = index.txt\nnew_certs_dir = .\nserial = serial\ndefault_md = sha256\npolicy = p\nunique_subject = no\nx509_extensions = e\n[p]\ncommonName = supplied\n" +
      "[e]\nsubjectAltName = DNS:host.docker.internal\n",
  );
  run("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=host.docker.internal", "-keyout", "key.pem", "-out", "request.pem");
  const start = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().replace(/[-:T]|\.\d+/g, "");
  run("ca", "-batch", "-selfsign", "-notext", "-config", "ca.cnf", "-keyfile", "key.pem", "-in", "request.pem",
    "-out", "cert.pem", "-startdate", start, "-days", "2");
}
makeCertificate();

/** What the listener does with a call: answer 200, answer 500, or never answer. */
let answer: "ok" | "error" | "none" = "ok";
const calls: string[] = [];
let server: Server;
let url: string;
let container = "";
// The test stack's compose project: another copy of it runs under another name (see CLAUDE.md).
const project = process.env.COMPOSE_PROJECT_NAME || "holiday-planner-test";

beforeAll(async () => {
  server = createServer({ key: readFileSync(join(certs, "key.pem")), cert: readFileSync(join(certs, "cert.pem")) }, (request, response) => {
    calls.push(`${request.method} ${request.url}`);
    if (answer === "ok") response.end("OK");
    else if (answer === "error") response.writeHead(500).end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  url = `https://host.docker.internal:${(server.address() as AddressInfo).port}/ping/check-id`;
});

// Also when a test timed out while its container still ran.
afterEach(() => {
  if (container) spawnSync("docker", ["rm", "-f", container], { stdio: "ignore" });
  container = "";
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
  rmSync(temp, { recursive: true, force: true });
});

/**
 * `backup.sh now`, or another `command`, in a throw-away container on the test stack's network. Not as the backup service's
 * user (uid 1000) but as this machine's, which owns the temporary folders, so on a Linux host the
 * container may write them and the test may remove what it wrote. `trusted`: the listener's
 * certificate is the container's only trusted one; otherwise the image's own bundle is used.
 */
function backupNow(env: Record<string, string>, trusted = true, command = ["now"], dir = mkdtempSync(join(temp, "backups-"))) {
  const pictures = mkdtempSync(join(temp, "pictures-"));
  container = `${project}-backup-${randomBytes(4).toString("hex")}`;
  const args = [
    "run", "--rm", "--name", container, "--user", `${process.getuid!()}:${process.getgid!()}`,
    "--network", `${project}_default`, "--add-host", "host.docker.internal:host-gateway",
    "-v", `${script}:/backup.sh:ro`, "-v", `${dir}:/backups`, "-v", `${pictures}:/pictures`,
    ...(trusted ? ["-v", `${join(certs, "cert.pem")}:/etc/ssl/certs/ca-certificates.crt:ro`] : []),
    ...Object.entries({ PGHOST: "db", PGUSER: "test", PGPASSWORD: "test", PGDATABASE: "test", ...env }).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
    image, "sh", "/backup.sh", ...command,
  ];
  // Asynchronous, so the listener in this process can answer.
  return new Promise<{ status: number | null; stderr: string; files: string[]; seconds: number }>((resolve, reject) => {
    const started = Date.now();
    const child = spawn("docker", args);
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stderr, files: readdirSync(dir), seconds: (Date.now() - started) / 1000 }));
  });
}

describe("backup heartbeat", () => {
  it("calls the address once after a backup that was written", async () => {
    calls.length = 0;
    answer = "ok";
    const result = await backupNow({ BACKUP_HEARTBEAT_URL: url });
    expect(result.status).toBe(0);
    expect(result.files).toHaveLength(2);
    expect(calls).toEqual(["GET /ping/check-id"]);
  }, 60_000);

  it("calls nothing when the backup failed", async () => {
    calls.length = 0;
    const result = await backupNow({ BACKUP_HEARTBEAT_URL: url, PICTURES_DIR: "/missing" });
    expect(result.status).toBe(1);
    expect(result.files).toEqual([]);
    expect(calls).toEqual([]);
  }, 60_000);

  it("calls nothing and logs nothing about it without an address", async () => {
    calls.length = 0;
    const result = await backupNow({ BACKUP_HEARTBEAT_URL: "" });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(calls).toEqual([]);
  }, 60_000);

  it("logs an address that answers with an error, and keeps the backup", async () => {
    calls.length = 0;
    answer = "error";
    const result = await backupNow({ BACKUP_HEARTBEAT_URL: url });
    expect(result.status).toBe(0);
    expect(result.files).toHaveLength(2);
    expect(calls).toHaveLength(1);
    expect(result.stderr).toContain("could not report the backup to BACKUP_HEARTBEAT_URL");
  }, 60_000);

  it("gives up on an address that does not answer after 10 seconds, logs it, and keeps the backup", async () => {
    calls.length = 0;
    answer = "none";
    const result = await backupNow({ BACKUP_HEARTBEAT_URL: url });
    expect(result.status).toBe(0);
    expect(result.files).toHaveLength(2);
    expect(calls).toHaveLength(1);
    expect(result.stderr).toContain("ended with 143");
    expect(result.seconds).toBeLessThan(30);
  }, 60_000);

  it("refuses an address whose certificate it does not trust, logs it, and keeps the backup", async () => {
    calls.length = 0;
    answer = "ok";
    const result = await backupNow({ BACKUP_HEARTBEAT_URL: url }, false);
    expect(result.status).toBe(0);
    expect(result.files).toHaveLength(2);
    expect(calls).toEqual([]);
    expect(result.stderr).toContain("could not report the backup to BACKUP_HEARTBEAT_URL");
  }, 60_000);
});

describe("restoring a backup from before the POI categories (#207) and the options of a stay (#223) had a table", () => {
  const connection = { host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 3723), user: "test", password: "test" };
  const names = ["before", "after", "again"].map((part) => `t_${randomBytes(8).toString("hex")}_${part}`) as [string, string, string];
  const server = new Pool({ ...connection, database: "test" });

  afterAll(async () => {
    for (const name of names) await server.query(`drop database if exists ${name}`);
    await server.end();
  });

  it("keeps every POI and its category, and every stay with its place and photo, once the API has started on it", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const [before, after, again] = names;
    for (const name of names) await server.query(`create database ${name}`);
    // The database as the version before left it, with a POI of each category it had and a stay with a photo.
    const migrations = new URL("../migrations/", import.meta.url);
    const old = join(temp, "migrations");
    mkdirSync(old);
    for (const file of readdirSync(migrations)) if (file < "021") copyFileSync(new URL(file, migrations), join(old, file));
    const saved = new Pool({ ...connection, database: before });
    await migrate(saved, pathToFileURL(`${old}/`));
    await saved.query("insert into users (username, name, password_hash) values ('early', 'Early', 'x')");
    await saved.query("insert into trips (owner_id, name, start_date, end_date, travel_mode) select id, 'Zomer', '2026-07-04', '2026-07-18', 'car' from users");
    await saved.query(
      `insert into pois (trip_id, name, lat, lon, category, source)
       select trips.id, 'POI ' || code, 52.36, 4.9, code, 'search' from trips, unnest(array['museum', 'parking', 'restaurant', 'viewpoint', 'shop', 'other']) as code`,
    );
    await saved.query("insert into stays (trip_id, type, name, lat, lon, arrival_date, departure_date) select id, 'camping', 'De Berk', 52.36, 4.8852, '2026-07-05', '2026-07-08' from trips");
    await saved.query("insert into example_photos (stay_id, file, type, photographer, pixabay_id) select id, 'a.jpg', 'image/jpeg', 'Sanne', 1 from stays");
    await saved.query("update pois set stay_id = stays.id from stays where category = 'museum'");
    const pois = "select id::text, trip_id::text, name, category from pois order by id";
    const expected = (await saved.query(pois)).rows;
    expect(expected).toHaveLength(6);
    await saved.end();

    const dir = mkdtempSync(join(temp, "backups-"));
    const written = await backupNow({ PGDATABASE: before }, true, ["now"], dir);
    expect(written.status, written.stderr).toBe(0);
    const restored = await backupNow({ PGDATABASE: after }, true, ["restore", written.files.find((file) => file.endsWith(".sql.gz"))!], dir);
    expect(restored.status, restored.stderr).toBe(0);

    // What the API does when it starts.
    const db = new Pool({ ...connection, database: after });
    try {
      await migrate(db);
      expect((await db.query(pois)).rows).toEqual(expected);
      expect((await db.query("select count(*)::int as count from poi_categories")).rows).toEqual([{ count: 14 }]);
      await expect(db.query("update pois set category = 'casino'")).rejects.toMatchObject({ constraint: "pois_category_fkey" });
      const stays = `select stays.id::text, o.type, name, lat, lon, arrival_date::text, departure_date::text, file, (select count(*)::int from pois where stay_id = stays.id) as pois
        from stays join stay_options o on o.id = chosen_option_id left join example_photos on option_id = o.id`;
      const stay = { id: "1", type: "camping", name: "De Berk", lat: 52.36, lon: 4.8852, arrival_date: "2026-07-05", departure_date: "2026-07-08", file: "a.jpg", pois: 1 };
      expect((await db.query(stays)).rows).toEqual([stay]);

      // A backup of the database as it is now can be restored too: a stay and its chosen option name each other.
      const current = mkdtempSync(join(temp, "backups-"));
      const now = await backupNow({ PGDATABASE: after }, true, ["now"], current);
      expect(now.status, now.stderr).toBe(0);
      const back = await backupNow({ PGDATABASE: again }, true, ["restore", now.files.find((file) => file.endsWith(".sql.gz"))!], current);
      expect(back.status, back.stderr).toBe(0);
      const restoredAgain = new Pool({ ...connection, database: again });
      try {
        expect((await restoredAgain.query(stays)).rows).toEqual([stay]);
      } finally {
        await restoredAgain.end();
      }
    } finally {
      await db.end();
    }
  }, 60_000);
});
