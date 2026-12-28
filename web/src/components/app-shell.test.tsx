import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import { AppShell } from "./app-shell.tsx";
import { Provider } from "./provider.tsx";

// The address of the page the frame is around.
let pathname = "/";
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), usePathname: () => pathname }));

afterEach(() => {
  cleanup();
  pathname = "/";
});

const show = (user: { isAdmin: boolean } | null) =>
  render(
    <Provider>
      <AppShell messages={en} user={user && { name: "Someone", language: null, colorMode: null, theme: "default", ...user }}>
        page
      </AppShell>
    </Provider>,
  );

const links = (user: { isAdmin: boolean } | null) => {
  show(user);
  const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
  cleanup();
  return hrefs;
};

test("only an admin gets the navigation entries for the users, categories, status and changelog pages", () => {
  expect(links({ isAdmin: true })).toEqual(["/", "/", "/profile", "/users", "/categories", "/status", "/changelog"]);
  expect(links({ isAdmin: false })).toEqual(["/", "/", "/profile"]);
  expect(links(null)).toEqual(["/"]);
});

test("the menu starts with Trips and a house that is not read out, marked as the current page on the trip list only", () => {
  for (const [address, current] of [["/", "page"], ["/trips/7", null], ["/profile", null]] as const) {
    pathname = address;
    show({ isAdmin: false });
    const [first] = within(screen.getByRole("navigation")).getAllByRole("link");
    expect(first!.textContent).toBe("Trips");
    expect(first!.getAttribute("href")).toBe("/");
    expect(first!.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(first!.getAttribute("aria-current"), address).toBe(current);
    cleanup();
  }
});

test("the header's link to the start page has the pin mark, not read out, in front of the app name", () => {
  for (const user of [null, { isAdmin: false }]) {
    show(user);
    const link = within(screen.getByRole("banner")).getByRole("link", { name: en.app.name });
    expect(link.getAttribute("href")).toBe("/");
    expect(link.firstElementChild!.matches('svg[data-block="app-logo"][aria-hidden="true"]')).toBe(true);
    cleanup();
  }
});
