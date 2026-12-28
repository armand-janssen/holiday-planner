import { cleanup, render, screen, within } from "@testing-library/react";
import { redirect } from "next/navigation";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../locales/en.json";
import nl from "../../../../locales/nl.json";
import { Provider } from "../../components/provider.tsx";
import { requestLocale, requestUser } from "../../request-locale.ts";
import ChangelogPage from "./page.tsx";

// Next.js's redirect ends the page by throwing; which address it is given is what counts here.
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: vi.fn(() => {
    throw new Error("redirected");
  }),
}));
vi.mock("../../request-locale.ts", () => ({ requestLocale: vi.fn(async () => "en"), requestUser: vi.fn() }));

const { entries } = vi.hoisted(() => ({ entries: [] as { date?: string; hash?: string; nl: string; en: string }[] }));
vi.mock("../../../../changelog.json", () => ({ default: entries }));

const older = [
  { date: "2026-05-04", hash: "bbbbbbb", nl: "Twee", en: "Two" },
  { date: "2026-05-04", hash: "aaaaaaa", nl: "Een", en: "One" },
  { date: "2026-05-01", hash: "0000000", nl: "Nul", en: "Zero" },
];
const published = [{ date: "2026-05-06", hash: "ccccccc", nl: "Drie", en: "Three" }, ...older];
const unpublished = [{ nl: "Drie", en: "Three" }, ...older];
const version = "dddddddddddddddddddddddddddddddddddddddd";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

const minutes = { "driving-car": 60, "cycling-regular": 60, "foot-walking": 60 };

async function show(list: typeof entries, { isAdmin = true, version = "" } = {}) {
  entries.splice(0, entries.length, ...list);
  vi.stubEnv("APP_VERSION", version);
  vi.mocked(requestUser).mockResolvedValue({ name: "Sanne", isAdmin, language: "en", colorMode: null, theme: "default", isochroneMaxMinutes: minutes });
  render(<Provider>{await ChangelogPage()}</Provider>);
}

/** Each day's heading with the text of its rows. */
const days = () =>
  screen.getAllByRole("region").map((day) => [within(day).getByRole("heading").textContent, ...within(day).getAllByRole("listitem").map((row) => row.textContent)]);

test("a visitor without a session goes to the login page", async () => {
  vi.mocked(requestUser).mockResolvedValue(null);
  await expect(ChangelogPage()).rejects.toThrow("redirected");
  expect(redirect).toHaveBeenCalledExactlyOnceWith("/login");
});

test("a user who is not an admin is refused, and sees no entry and no version", async () => {
  await show(published, { isAdmin: false, version });
  expect(screen.getByRole("alert").textContent).toBe(en.errors.forbidden);
  expect(screen.queryByRole("listitem")).toBeNull();
  expect(document.body.textContent).not.toContain(version);
});

test("when the API cannot say who the visitor is, the page says it is unavailable", async () => {
  vi.mocked(requestUser).mockResolvedValue("unavailable");
  render(<Provider>{await ChangelogPage()}</Provider>);
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
});

test("an admin sees the entries per day, and which is the newest in the version that runs", async () => {
  await show(published, { version });
  expect(days()).toEqual([
    ["May 6, 2026", `Threeccccccc${en.changelog.newest}`],
    ["May 4, 2026", "Twobbbbbbb", "Oneaaaaaaa"],
    ["May 1, 2026", "Zero0000000"],
  ]);
  expect(screen.getByText(en.status.version.replace("{version}", version))).toBeTruthy();
});

test("in a local build an entry without a hash is not published yet, and none is the newest of the version", async () => {
  await show(unpublished);
  expect(days()[0]).toEqual([en.changelog.unpublished, "Three"]);
  expect(screen.queryByText(en.changelog.newest)).toBeNull();
  expect(screen.getByText(en.status.versionUnknown)).toBeTruthy();
});

test("shows the texts and dates in Dutch", async () => {
  vi.mocked(requestLocale).mockResolvedValueOnce("nl");
  await show(unpublished);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(nl.changelog.title);
  expect(days()).toEqual([
    [nl.changelog.unpublished, "Drie"],
    ["4 mei 2026", "Tweebbbbbbb", "Eenaaaaaaa"],
    ["1 mei 2026", "Nul0000000"],
  ]);
});
