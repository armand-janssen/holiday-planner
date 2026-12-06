import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

// scripts/backup.sh, run with stand-ins for pg_isready, pg_dump and psql first on the PATH.
const script = fileURLToPath(new URL("../../scripts/backup.sh", import.meta.url));
const day = 24 * 60 * 60 * 1000;

function folderWith(files: Record<string, number>): string {
  const dir = mkdtempSync(join(tmpdir(), "backup-test-"));
  for (const [name, daysOld] of Object.entries(files)) {
    writeFileSync(join(dir, name), "x");
    const time = new Date(Date.now() - daysOld * day);
    utimesSync(join(dir, name), time, time);
  }
  return dir;
}

// pg_dump writes to its --file and exits with STUB_DUMP_STATUS; psql answers the table count
// with STUB_TABLES and logs every load (what arrives on stdin) to calls.log; wget logs its call
// to heartbeats.log and exits with STUB_WGET_STATUS (the real call: backup.dbtest.ts).
function stubs(): string {
  const bin = mkdtempSync(join(tmpdir(), "backup-bin-"));
  const write = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  write("pg_isready", "exit 0");
  write("timeout", 'shift\nexec "$@"');
  write("wget", `echo "$*" >> "${bin}/heartbeats.log"\nexit "\${STUB_WGET_STATUS:-0}"`);
  // Ends the daily loop after its first round: a failing command stops the script (set -e).
  write("sleep", "exit 1");
  write(
    "pg_dump",
    'for a in "$@"; do case "$a" in --file=*) echo "-- dump" > "${a#--file=}" ;; esac; done\nexit "${STUB_DUMP_STATUS:-0}"',
  );
  write(
    "psql",
    `case "$*" in *-tAc*) echo "$STUB_TABLES"; exit 0 ;; esac\necho "load: $(cat)" >> "${bin}/calls.log"\nexit "\${STUB_LOAD_STATUS:-0}"`,
  );
  return bin;
}

/** A picture folder with these files and contents. */
function picturesWith(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "backup-pictures-"));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content, { mode: 0o600 });
  return dir;
}

/** The files in a folder with their contents, nested folders left out. */
const contents = (dir: string) =>
  Object.fromEntries(readdirSync(dir).filter((name) => statSync(join(dir, name)).isFile()).sort().map((name) => [name, readFileSync(join(dir, name), "utf8")]));

function run(dir: string, args: string[], env: Record<string, string> = {}) {
  const bin = stubs();
  const result = spawnSync("sh", [script, ...args], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PGHOST: "db", BACKUP_DIR: dir, BACKUP_KEEP_DAYS: "7", PICTURES_DIR: picturesWith(), ...env },
    encoding: "utf8",
  });
  const read = (name: string) => (existsSync(join(bin, name)) ? readFileSync(join(bin, name), "utf8") : "");
  return { ...result, loads: read("calls.log"), heartbeats: read("heartbeats.log") };
}

describe("backup retention", () => {
  it("deletes only dumps older than the days kept, each with its pictures", () => {
    const dir = folderWith({
      "holiday-planner-old.sql.gz": 7.1,
      // A moment younger than its dump: it goes with it all the same.
      "holiday-planner-old.pictures.tar.gz": 6.9,
      "holiday-planner-recent.sql.gz": 6.9,
      // Older than the days kept, but its dump is not.
      "holiday-planner-recent.pictures.tar.gz": 7.1,
      "holiday-planner-orphan.pictures.tar.gz": 1,
      ".holiday-planner-failed.sql.gz.partial": 30,
      "notes.txt": 30,
    });
    const result = run(dir, ["prune"]);
    expect(result.status).toBe(0);
    expect(readdirSync(dir).sort()).toEqual([
      ".holiday-planner-failed.sql.gz.partial",
      "holiday-planner-recent.pictures.tar.gz",
      "holiday-planner-recent.sql.gz",
      "notes.txt",
    ]);
  });

  it.each(["0", "seven", "-1", "1.5"])("refuses %j as the days kept and deletes nothing", (keepDays) => {
    const dir = folderWith({ "holiday-planner-old.sql.gz": 30 });
    const result = run(dir, ["prune"], { BACKUP_KEEP_DAYS: keepDays });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("BACKUP_KEEP_DAYS");
    expect(readdirSync(dir)).toEqual(["holiday-planner-old.sql.gz"]);
  });
});

const dumpName = /^holiday-planner-\d{4}-\d\d-\d\dT\d{6}Z\.sql\.gz$/;
const archiveName = /^holiday-planner-\d{4}-\d\d-\d\dT\d{6}Z\.pictures\.tar\.gz$/;

/** The files in a pictures archive, with their contents. */
function unpacked(archive: string) {
  const dir = mkdtempSync(join(tmpdir(), "backup-unpacked-"));
  spawnSync("tar", ["-xzf", archive, "-C", dir]);
  return contents(dir);
}

describe("backup by hand", () => {
  // The first step of a restore: it must never delete the old dump that is about to be restored.
  it("writes a dump and the pictures under one name, only their owner can read them, and keeps the old ones", () => {
    const dir = folderWith({ "holiday-planner-old.sql.gz": 30 });
    const pictures = picturesWith({ "a.jpg": "picture a", "b.webp": "picture b", ".c.jpg.partial": "half" });
    const result = run(dir, ["now"], { PICTURES_DIR: pictures });
    expect(result.status).toBe(0);
    const files = readdirSync(dir).sort();
    expect(files).toEqual([expect.stringMatching(archiveName), expect.stringMatching(dumpName), "holiday-planner-old.sql.gz"]);
    expect(files[0]!.replace(".pictures.tar.gz", "")).toBe(files[1]!.replace(".sql.gz", ""));
    for (const file of files.slice(0, 2)) expect(statSync(join(dir, file!)).mode & 0o777).toBe(0o600);
    // A picture still being written is not one.
    expect(unpacked(join(dir, files[0]!))).toEqual({ "a.jpg": "picture a", "b.webp": "picture b" });
  });

  it("leaves no backup when pg_dump fails", () => {
    const dir = folderWith({ "holiday-planner-old.sql.gz": 30 });
    const result = run(dir, ["now"], { STUB_DUMP_STATUS: "1" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("the backup failed");
    expect(readdirSync(dir)).toEqual(["holiday-planner-old.sql.gz"]);
  });

  it("leaves no backup when the pictures cannot be read", () => {
    const dir = folderWith({ "holiday-planner-old.sql.gz": 30 });
    const result = run(dir, ["now"], { PICTURES_DIR: join(dir, "missing") });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no picture folder");
    expect(readdirSync(dir)).toEqual(["holiday-planner-old.sql.gz"]);
  });

  // An existing installation on Linux, whose backup folder root owns: the service no longer runs as root.
  // Root may write anyway, so the case cannot be made as root.
  it.skipIf(process.getuid?.() === 0)("says so, with its user, when it may not write the backup folder", () => {
    const dir = folderWith({ "holiday-planner-old.sql.gz": 30 });
    chmodSync(dir, 0o500);
    const result = (() => {
      try {
        return run(dir, ["now"]);
      } finally {
        chmodSync(dir, 0o700);
      }
    })();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`backup: may not write ${dir} as uid ${process.getuid!()}: see the README`);
    expect(readdirSync(dir)).toEqual(["holiday-planner-old.sql.gz"]);
  });
});

describe("daily backup", () => {
  it("writes a backup and then deletes the old ones", () => {
    const dir = folderWith({ "holiday-planner-old.sql.gz": 30, "holiday-planner-old.pictures.tar.gz": 30, "holiday-planner-recent.sql.gz": 1 });
    run(dir, []);
    expect(readdirSync(dir).sort()).toEqual([expect.stringMatching(archiveName), expect.stringMatching(dumpName), "holiday-planner-recent.sql.gz"]);
  });

  it("deletes no old dump when the dump fails", () => {
    const dir = folderWith({ "holiday-planner-old.sql.gz": 30 });
    const result = run(dir, [], { STUB_DUMP_STATUS: "1" });
    expect(result.stderr).toContain("the backup failed");
    expect(readdirSync(dir)).toEqual(["holiday-planner-old.sql.gz"]);
  });
});

describe("backup restore", () => {
  const dump = gzipSync("create table trips ();\n".repeat(200));

  function folderWithDump(content: Buffer): string {
    const dir = mkdtempSync(join(tmpdir(), "backup-test-"));
    writeFileSync(join(dir, "holiday-planner-x.sql.gz"), content);
    return dir;
  }

  it("loads a dump into an empty database", () => {
    const result = run(folderWithDump(dump), ["restore", "holiday-planner-x.sql.gz"], { STUB_TABLES: "0" });
    expect(result.status).toBe(0);
    expect(result.loads).toContain("load: create table trips ();");
  });

  it("refuses a database that has tables and loads nothing", () => {
    const result = run(folderWithDump(dump), ["restore", "holiday-planner-x.sql.gz"], { STUB_TABLES: "3" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not empty");
    expect(result.loads).toBe("");
  });

  it("refuses a truncated dump and loads nothing", () => {
    const truncated = dump.subarray(0, dump.length - 10);
    const result = run(folderWithDump(truncated), ["restore", "holiday-planner-x.sql.gz"], { STUB_TABLES: "0" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("damaged or incomplete");
    expect(result.loads).toBe("");
  });

  // A dump or archive from when the service ran as root, after a chown of the folder without -R.
  it.skipIf(process.getuid?.() === 0)("says so, with its user, when it may not read the dump or its pictures, and loads nothing", () => {
    for (const name of ["holiday-planner-x.sql.gz", "holiday-planner-x.pictures.tar.gz"]) {
      const { dir, pictures } = backupWithPictures({ "a.jpg": "picture a" });
      chmodSync(join(dir, name), 0o000);
      const result = run(dir, ["restore", "holiday-planner-x.sql.gz"], { STUB_TABLES: "0", PICTURES_DIR: pictures });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`backup: may not read ${join(dir, name)} as uid ${process.getuid!()}: see the README`);
      expect(result.loads).toBe("");
    }
  });

  /** A backup folder with the dump and a pictures archive of `files`, and a picture folder with its own pictures. */
  function backupWithPictures(files: Record<string, string>, archive?: Buffer) {
    const dir = folderWithDump(dump);
    const packed = join(dir, "holiday-planner-x.pictures.tar.gz");
    if (archive) writeFileSync(packed, archive);
    else spawnSync("tar", ["-czf", packed, "-C", picturesWith(files), "."]);
    const pictures = picturesWith({ "current.jpg": "the current picture", "notes.txt": "not a picture" });
    return { dir, pictures };
  }

  it("puts the backup's pictures back in place of the folder's, once the database is in", () => {
    const { dir, pictures } = backupWithPictures({ "a.jpg": "picture a", "b.png": "picture b" });
    const result = run(dir, ["restore", "holiday-planner-x.sql.gz"], { STUB_TABLES: "0", PICTURES_DIR: pictures });
    expect(result.status).toBe(0);
    expect(result.loads).toContain("load: create table trips ();");
    // Only pictures are replaced; no unpacking folder is left.
    expect(contents(pictures)).toEqual({ "a.jpg": "picture a", "b.png": "picture b", "notes.txt": "not a picture" });
    expect(readdirSync(pictures).sort()).toEqual(["a.jpg", "b.png", "notes.txt"]);
    expect(statSync(join(pictures, "a.jpg")).mode & 0o777).toBe(0o600);
  });

  it("leaves the pictures as they were when the database cannot be loaded", () => {
    const { dir, pictures } = backupWithPictures({ "a.jpg": "picture a" });
    const result = run(dir, ["restore", "holiday-planner-x.sql.gz"], { STUB_TABLES: "0", STUB_LOAD_STATUS: "3", PICTURES_DIR: pictures });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("nothing restored");
    expect(readdirSync(pictures).sort()).toEqual(["current.jpg", "notes.txt"]);
  });

  it("refuses a damaged pictures archive and loads nothing", () => {
    const good = (() => {
      const dir = mkdtempSync(join(tmpdir(), "backup-archive-"));
      spawnSync("tar", ["-czf", join(dir, "a.tar.gz"), "-C", picturesWith({ "a.jpg": "x".repeat(50_000) }), "."]);
      return readFileSync(join(dir, "a.tar.gz"));
    })();
    const { dir, pictures } = backupWithPictures({}, good.subarray(0, good.length - 20));
    const result = run(dir, ["restore", "holiday-planner-x.sql.gz"], { STUB_TABLES: "0", PICTURES_DIR: pictures });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("damaged or incomplete");
    expect(result.loads).toBe("");
    expect(readdirSync(pictures).sort()).toEqual(["current.jpg", "notes.txt"]);
  });

  it("restores a dump from before pictures were backed up, and leaves the picture folder as it is", () => {
    const pictures = picturesWith({ "current.jpg": "the current picture" });
    const result = run(folderWithDump(dump), ["restore", "holiday-planner-x.sql.gz"], { STUB_TABLES: "0", PICTURES_DIR: pictures });
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("no pictures archive");
    expect(readdirSync(pictures)).toEqual(["current.jpg"]);
  });

  it("refuses a pictures archive in place of the dump", () => {
    const { dir, pictures } = backupWithPictures({ "a.jpg": "picture a" });
    const result = run(dir, ["restore", "holiday-planner-x.pictures.tar.gz"], { STUB_TABLES: "0", PICTURES_DIR: pictures });
    expect(result.status).toBe(1);
    expect(result.loads).toBe("");
  });

  it("restores even when the days kept is invalid", () => {
    const result = run(folderWithDump(dump), ["restore", "holiday-planner-x.sql.gz"], {
      STUB_TABLES: "0",
      BACKUP_KEEP_DAYS: "0",
    });
    expect(result.status).toBe(0);
  });
});

describe("backup heartbeat", () => {
  const url = "https://hc-ping.example/check-id";

  it("reports a written backup once to the address", () => {
    const result = run(folderWith({}), ["now"], { BACKUP_HEARTBEAT_URL: url });
    expect(result.status).toBe(0);
    expect(result.heartbeats.trim().split("\n")).toEqual([expect.stringMatching(/ https:\/\/hc-ping\.example\/check-id$/)]);
  });

  it("reports nothing when the backup failed", () => {
    const result = run(folderWith({}), ["now"], { BACKUP_HEARTBEAT_URL: url, STUB_DUMP_STATUS: "1" });
    expect(result.status).toBe(1);
    expect(result.heartbeats).toBe("");
  });

  it("reports nothing, and logs nothing about it, without an address", () => {
    const result = run(folderWith({}), ["now"], { BACKUP_HEARTBEAT_URL: "" });
    expect(result.status).toBe(0);
    expect(result.heartbeats).toBe("");
    expect(result.stderr).toBe("");
  });

  it("logs a failed report, and the daily round goes on to delete the old backups", () => {
    const dir = folderWith({ "holiday-planner-old.sql.gz": 30 });
    const result = run(dir, [], { BACKUP_HEARTBEAT_URL: url, STUB_WGET_STATUS: "1" });
    expect(result.heartbeats).not.toBe("");
    expect(result.stderr).toContain("could not report");
    expect(readdirSync(dir).sort()).toEqual([expect.stringMatching(archiveName), expect.stringMatching(dumpName)]);
  });

  it("reports nothing on a restore or a prune", () => {
    const dir = folderWith({ "holiday-planner-old.sql.gz": 30 });
    expect(run(dir, ["prune"], { BACKUP_HEARTBEAT_URL: url }).heartbeats).toBe("");
    writeFileSync(join(dir, "holiday-planner-x.sql.gz"), gzipSync("select 1;\n"));
    const restore = run(dir, ["restore", "holiday-planner-x.sql.gz"], { BACKUP_HEARTBEAT_URL: url, STUB_TABLES: "0" });
    expect(restore.status).toBe(0);
    expect(restore.heartbeats).toBe("");
  });

  it.each([
    ["daily", []],
    ["now", ["now"]],
  ])("refuses an address that is not https at the start of %s, and writes nothing", (_, args) => {
    for (const bad of ["http://hc-ping.example/check-id", "hc-ping.example/check-id", "https://"]) {
      const dir = folderWith({});
      const result = run(dir, args, { BACKUP_HEARTBEAT_URL: bad });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("BACKUP_HEARTBEAT_URL");
      expect(readdirSync(dir)).toEqual([]);
      expect(result.heartbeats).toBe("");
    }
  });
});
