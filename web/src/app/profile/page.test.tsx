import { cleanup, render, screen } from "@testing-library/react";
import { redirect } from "next/navigation";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../locales/en.json";
import { Provider } from "../../components/provider.tsx";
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

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const open = () => Page({ searchParams: Promise.resolve({}) });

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

test("the profile links to the credits of the themes' photos", async () => {
  vi.mocked(requestUser).mockResolvedValue({ name: "Armand", isAdmin: false, language: null, colorMode: null, theme: "forest", isochroneMaxMinutes: { "driving-car": 60, "cycling-regular": 60, "foot-walking": 60 } });
  render(<Provider>{await open()}</Provider>);
  expect(screen.getByRole("link", { name: en.credits.link }).getAttribute("href")).toBe("/credits");
});
