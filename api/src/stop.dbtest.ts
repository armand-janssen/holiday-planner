import { execFile, execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { afterEach, expect, it } from "vitest";

// `docker stop` of the test stack's own images, in throw-away containers: the stack itself keeps running.
const project = process.env.COMPOSE_PROJECT_NAME || "holiday-planner-test";
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();
let container = "";
afterEach(() => {
  spawnSync("docker", ["rm", "-f", container], { stdio: "ignore" });
});

it.each([
  { service: "api", port: 3001, ready: "/health", path: "/auth/login", exitCode: 0 },
  // Next.js exits with 128 + SIGTERM.
  { service: "web", port: 3000, ready: "/login", path: "/api/auth/login", exitCode: 143 },
])("$service finishes a request that is under way and then stops, without being killed", async ({ service, port, ready, path, exitCode }) => {
  container = `${project}-stop-${randomBytes(4).toString("hex")}`;
  const env = { PGHOST: "db", PGUSER: "test", PGPASSWORD: "test", PGDATABASE: "test", API_URL: "http://api:3001" };
  docker(
    "run", "-d", "--name", container, "--network", `${project}_default`, "-p", `127.0.0.1::${port}`,
    ...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]), `${project}-${service}`,
  );
  const hostPort = Number(docker("port", container, String(port)).split(":").pop());
  await expect.poll(() => fetch(`http://127.0.0.1:${hostPort}${ready}`).then((answer) => answer.status, () => 0), { timeout: 30_000 }).toBe(200);

  const socket = connect(hostPort, "127.0.0.1");
  // A killed server resets the connection: the exit code below tells.
  socket.on("error", () => {});
  // Half of a request; without a username it is refused and counts as no failed login.
  socket.write(`POST ${path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{`);
  await sleep(500);
  const stopped = promisify(execFile)("docker", ["stop", container]);
  await sleep(1000);
  socket.write("}");
  const [answer] = (await once(socket, "data")) as [Buffer];
  expect(answer.toString()).toMatch(/^HTTP\/1\.1 400 /);
  // The client keeps the connection open, as the web app's proxy and Caddy do. After 10 seconds Docker kills (137).
  await stopped;
  expect(docker("inspect", "-f", "{{.State.ExitCode}}", container)).toBe(String(exitCode));
  socket.destroy();
}, 60_000);
