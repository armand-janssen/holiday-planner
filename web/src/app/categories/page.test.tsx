import { cleanup, render, screen } from "@testing-library/react";
import { redirect } from "next/navigation";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../locales/en.json";
import { Provider } from "../../components/provider.tsx";
import { requestFromApi } from "../../request-api.ts";
import { requestUser } from "../../request-locale.ts";
import Page from "./page.tsx";

// Next.js's redirect ends the page by throwing; which address it is given is what counts here.
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: vi.fn(() => {
    throw new Error("redirected");
  }),
}));
vi.mock("../../request-locale.ts", () => ({ requestLocale: async () => "en", requestUser: vi.fn() }));
vi.mock("../../request-api.ts", () => ({ requestFromApi: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const open = () => Page();

test("a visitor without a session goes to the login page", async () => {
  vi.mocked(requestUser).mockResolvedValue(null);
  await expect(open()).rejects.toThrow("redirected");
  expect(redirect).toHaveBeenCalledExactlyOnceWith("/login");
});

test("when the API cannot say who the visitor is, the page says so instead of sending him to log in", async () => {
  vi.mocked(requestUser).mockResolvedValue("unavailable");
  render(<Provider>{await open()}</Provider>);
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
  expect(redirect).not.toHaveBeenCalled();
});

test("when the API is too slow or fails while giving an admin the categories, the page says it is unavailable, with a way to try again", async () => {
  const minutes = { "driving-car": 60, "cycling-regular": 60, "foot-walking": 60 };
  vi.mocked(requestUser).mockResolvedValue({ name: "Sanne", isAdmin: true, language: "en", colorMode: null, theme: "default", isochroneMaxMinutes: minutes });
  vi.mocked(requestFromApi).mockResolvedValue({ error: "unavailable" });
  render(<Provider>{await open()}</Provider>);
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
  expect(screen.getByRole("button", { name: en.unavailable.retry })).toBeTruthy();
  expect(screen.queryByText(en.errors.unknown)).toBeNull();
});

test("someone who is not an admin is told so, and nothing is asked for them", async () => {
  const minutes = { "driving-car": 60, "cycling-regular": 60, "foot-walking": 60 };
  vi.mocked(requestUser).mockResolvedValue({ name: "Sanne", isAdmin: false, language: "en", colorMode: null, theme: "default", isochroneMaxMinutes: minutes });
  render(<Provider>{await open()}</Provider>);
  expect(screen.getByRole("alert").textContent).toBe(en.errors.forbidden);
  expect(requestFromApi).not.toHaveBeenCalled();
});
