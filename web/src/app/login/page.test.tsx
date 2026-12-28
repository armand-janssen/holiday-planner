import { cleanup, render, screen } from "@testing-library/react";
import { redirect } from "next/navigation";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../locales/en.json";
import { Provider } from "../../components/provider.tsx";
import { requestUser } from "../../request-locale.ts";
import LoginPage from "./page.tsx";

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

test("a visitor without a session gets the login form", async () => {
  vi.mocked(requestUser).mockResolvedValue(null);
  render(<Provider>{await LoginPage()}</Provider>);
  expect(screen.getByRole("button", { name: en.login.submit })).toBeTruthy();
});

test("the pin mark, not read out, and the app name are above the page title and the form", async () => {
  vi.mocked(requestUser).mockResolvedValue(null);
  const { container } = render(<Provider>{await LoginPage()}</Provider>);
  const mark = container.querySelector('svg[data-block="app-logo"][aria-hidden="true"]')!;
  const inOrder = [mark, screen.getByText(en.app.name), screen.getByRole("heading", { level: 1, name: en.login.title }), screen.getByRole("button", { name: en.login.submit })];
  for (const [index, element] of inOrder.slice(1).entries()) expect(inOrder[index]!.compareDocumentPosition(element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

test("a logged-in user goes to the trip list", async () => {
  vi.mocked(requestUser).mockResolvedValue({ name: "Someone", isAdmin: false, language: null, colorMode: null } as never);
  await expect(LoginPage()).rejects.toThrow("redirected");
  expect(redirect).toHaveBeenCalledExactlyOnceWith("/");
});

test("when the API cannot say who the visitor is, the page says so instead of showing the login form", async () => {
  vi.mocked(requestUser).mockResolvedValue("unavailable");
  render(<Provider>{await LoginPage()}</Provider>);
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
  expect(redirect).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: en.login.submit })).toBeNull();
});
