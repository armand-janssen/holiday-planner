import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import { loadPage } from "../navigate.ts";
import { InviteJoin } from "./invite-join.tsx";
import { Provider } from "./provider.tsx";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function join(answer: () => Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <InviteJoin token="abc_-1" label={en.invite.join} errors={en.errors} />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: en.invite.join }));
  return fetchMock;
}

test("joining accepts the invitation as JSON and opens the trip", async () => {
  const fetchMock = join(async () => Response.json({ tripId: "12" }));
  await waitFor(() => expect(loadPage).toHaveBeenCalledExactlyOnceWith("/trips/12"));
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/invites/abc_-1/accept", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
});

test("a link that is no longer valid says to ask for a new one", async () => {
  join(async () => Response.json({ code: "invite_invalid" }, { status: 404 }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(en.errors.invite_invalid));
  expect(loadPage).not.toHaveBeenCalled();
});

test("a session that ended in the meantime loads the invitation page again, which offers logging in and signing up", async () => {
  // Without a session the API takes the accept for a sign-up without fields.
  join(async () => Response.json({ code: "validation_failed", field: "username", reason: "required" }, { status: 400 }));
  await waitFor(() => expect(loadPage).toHaveBeenCalledExactlyOnceWith("/invite/abc_-1"));
  expect(screen.queryByRole("alert")).toBeNull();
});
