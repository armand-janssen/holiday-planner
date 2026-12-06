import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { loadPage } from "../navigate.ts";
import { LogoutButton } from "./logout-button.tsx";
import { Provider } from "./provider.tsx";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function logOutWith(answer: () => Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <LogoutButton label="Log out" errorMessage="Something went wrong. Try again." />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Log out" }));
  return fetchMock;
}

test("asks the API as JSON to end the session and then opens the login page", async () => {
  const fetchMock = logOutWith(async () => new Response(null, { status: 204 }));
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/login"));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/auth/logout");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("stays on the page and shows the message when the API refuses the logout", async () => {
  logOutWith(async () => Response.json({ code: "internal_error" }, { status: 500 }));
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
  expect(loadPage).not.toHaveBeenCalled();
});

test("stays on the page and shows the message when the API does not answer", async () => {
  logOutWith(() => Promise.reject(new TypeError("fetch failed")));
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
  expect(loadPage).not.toHaveBeenCalled();
});
