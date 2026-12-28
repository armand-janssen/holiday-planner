import { cleanup, render, screen } from "@testing-library/react";
import { redirect } from "next/navigation";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../locales/en.json";
import nl from "../../../../locales/nl.json";
import { Provider } from "../../components/provider.tsx";
import { requestLocale, requestUser } from "../../request-locale.ts";
import StatusPage from "./page.tsx";

// Next.js's redirect ends the page by throwing; which address it is given is what counts here.
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: vi.fn(() => {
    throw new Error("redirected");
  }),
}));
vi.mock("../../request-locale.ts", () => ({ requestLocale: vi.fn(async () => "en"), requestUser: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const minutes = { "driving-car": 60, "cycling-regular": 60, "foot-walking": 60 };
const someone = (isAdmin: boolean) => ({ name: "Sanne", isAdmin, language: "en", colorMode: null, theme: "default", isochroneMaxMinutes: minutes });

async function renderWithApiAnswering(answer: () => Promise<Response>, isAdmin = true) {
  vi.mocked(requestUser).mockResolvedValue(someone(isAdmin));
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(<Provider>{await StatusPage()}</Provider>);
  return fetchMock;
}

const ok = async () => new Response("ok");

test("a visitor without a session goes to the login page", async () => {
  vi.mocked(requestUser).mockResolvedValue(null);
  await expect(StatusPage()).rejects.toThrow("redirected");
  expect(redirect).toHaveBeenCalledExactlyOnceWith("/login");
});

test("a user who is not an admin is refused, and the API is not asked", async () => {
  const fetchMock = await renderWithApiAnswering(ok, false);
  expect(screen.getByRole("alert").textContent).toBe(en.errors.forbidden);
  expect(screen.queryByText(en.status.apiReachable)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("when the API cannot say who the visitor is, the page says it is unavailable", async () => {
  vi.mocked(requestUser).mockResolvedValue("unavailable");
  render(<Provider>{await StatusPage()}</Provider>);
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
});

test("asks the API at API_URL for its health", async () => {
  vi.stubEnv("API_URL", "http://api.test:3001");
  const fetchMock = await renderWithApiAnswering(ok);
  expect(String(fetchMock.mock.calls[0][0])).toBe("http://api.test:3001/health");
});

test("shows API and database as reachable when the health check answers 200", async () => {
  await renderWithApiAnswering(ok);
  expect(screen.getByText(en.status.apiReachable)).toBeTruthy();
  expect(screen.getByText(en.status.databaseReachable)).toBeTruthy();
});

test("shows the database failure when the health check answers 503", async () => {
  await renderWithApiAnswering(async () => new Response("unavailable", { status: 503 }));
  expect(screen.getByText(en.status.apiReachable)).toBeTruthy();
  expect(screen.getByText(en.status.databaseUnreachable)).toBeTruthy();
});

test("shows the API failure when the API does not answer", async () => {
  await renderWithApiAnswering(() => Promise.reject(new TypeError("fetch failed")));
  expect(screen.getByText(en.status.apiUnreachable)).toBeTruthy();
  expect(screen.getByText(en.status.databaseUnknown)).toBeTruthy();
});

test("shows the API failure when the API answers with another code", async () => {
  await renderWithApiAnswering(async () => Response.json({ code: "not_found" }, { status: 404 }));
  expect(screen.getByText(en.status.apiUnreachable)).toBeTruthy();
});

const commit = "0123456789abcdef0123456789abcdef01234567";

test("shows an admin the running version, also while the API cannot be reached", async () => {
  vi.stubEnv("APP_VERSION", commit);
  await renderWithApiAnswering(() => Promise.reject(new TypeError("fetch failed")));
  expect(screen.getByText(en.status.version.replace("{version}", commit))).toBeTruthy();
});

test("a user who is not an admin does not see the running version", async () => {
  vi.stubEnv("APP_VERSION", commit);
  await renderWithApiAnswering(ok, false);
  expect(document.body.textContent).not.toContain(commit);
});

test("says so when the version is not known, as in a local build", async () => {
  vi.stubEnv("APP_VERSION", "");
  await renderWithApiAnswering(ok);
  expect(screen.getByText(en.status.versionUnknown)).toBeTruthy();
});

test("shows the page in the user's language", async () => {
  vi.mocked(requestLocale).mockResolvedValue("nl");
  await renderWithApiAnswering(ok);
  expect(screen.getByText(nl.status.apiReachable)).toBeTruthy();
  expect(screen.getByText(nl.status.databaseReachable)).toBeTruthy();
  expect(screen.getByText(nl.status.versionUnknown)).toBeTruthy();
  cleanup();
  vi.stubEnv("APP_VERSION", commit);
  await renderWithApiAnswering(ok);
  expect(screen.getByText(`Draaiende versie: ${commit}`)).toBeTruthy();
});
