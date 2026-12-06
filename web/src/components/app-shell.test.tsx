import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import en from "../../../locales/en.json";
import { AppShell } from "./app-shell.tsx";
import { Provider } from "./provider.tsx";

afterEach(cleanup);

const links = (user: { isAdmin: boolean } | null) => {
  render(
    <Provider>
      <AppShell messages={en} user={user && { name: "Someone", language: null, colorMode: null, theme: "default", ...user }}>
        page
      </AppShell>
    </Provider>,
  );
  const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
  cleanup();
  return hrefs;
};

test("only an admin gets the navigation entries for the users page and the status page", () => {
  expect(links({ isAdmin: true })).toEqual(["/", "/profile", "/users", "/status"]);
  expect(links({ isAdmin: false })).toEqual(["/", "/profile"]);
  expect(links(null)).toEqual(["/"]);
});
