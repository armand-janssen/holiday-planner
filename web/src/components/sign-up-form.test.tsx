import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { loadPage } from "../navigate.ts";
import { Provider } from "./provider.tsx";
import { SignUpForm } from "./sign-up-form.tsx";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function open(answer: () => Promise<Response>, messages = en) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <SignUpForm token="abc_-1" label={messages.invite.signUp} messages={messages.users} errors={messages.errors} />
    </Provider>,
  );
  return fetchMock;
}
const field = (label: string) => screen.getByLabelText(label, { exact: true });
function signUp(messages = en) {
  fireEvent.change(field(messages.users.username), { target: { value: "Kim" } });
  fireEvent.change(field(messages.users.name), { target: { value: "Kim de Vries" } });
  fireEvent.change(field(messages.users.password), { target: { value: "kims-password-1" } });
  fireEvent.click(screen.getByRole("button", { name: messages.invite.signUp }));
}
/** The message that belongs to the field `label`, and whether the field is marked as wrong. */
function messageAt(label: string) {
  const input = field(label);
  const ids = (input.getAttribute("aria-describedby") ?? "").split(" ");
  return { invalid: input.getAttribute("aria-invalid") === "true", text: ids.map((id) => document.getElementById(id)?.textContent ?? "").join("") };
}

test("a form to post, with what a password manager needs to save the new account", () => {
  open(async () => Response.json({}));
  expect(screen.getByRole("button", { name: "Create account and join" }).closest("form")?.getAttribute("method")).toBe("post");
  expect(field("Username").getAttribute("autocomplete")).toBe("username");
  expect(field("Name").getAttribute("autocomplete")).toBe("name");
  expect(field("Password").getAttribute("type")).toBe("password");
  expect(field("Password").getAttribute("autocomplete")).toBe("new-password");
});

test("signing up sends the fields as JSON to the link's accept, and opens the trip", async () => {
  const fetchMock = open(async () => Response.json({ tripId: "12" }, { status: 201 }));
  signUp();
  await waitFor(() => expect(loadPage).toHaveBeenCalledExactlyOnceWith("/trips/12"));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/invites/abc_-1/accept");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  expect(JSON.parse(String(init?.body))).toEqual({ username: "Kim", name: "Kim de Vries", password: "kims-password-1" });
});

test.each([
  ["username", "Username", en.users.invalid.username],
  ["name", "Name", en.users.invalid.name],
  ["password", "Password", en.users.invalid.password],
])("a refused %s shows the rule at that field", async (name, label, text) => {
  open(async () => Response.json({ code: "validation_failed", field: name, reason: "too_short" }, { status: 400 }));
  signUp();
  await waitFor(() => expect(messageAt(label)).toEqual({ invalid: true, text }));
  expect(loadPage).not.toHaveBeenCalled();
});

test("a taken username says so at the username, in both languages", async () => {
  open(async () => Response.json({ code: "username_taken" }, { status: 409 }));
  signUp();
  await waitFor(() => expect(messageAt("Username")).toEqual({ invalid: true, text: "This username is already taken." }));
  cleanup();
  open(async () => Response.json({ code: "username_taken" }, { status: 409 }), nl);
  signUp(nl);
  await waitFor(() => expect(messageAt("Gebruikersnaam")).toEqual({ invalid: true, text: nl.errors.username_taken }));
});

test("a link that is no longer valid, or a failure, shows the general message for it, not at a field", async () => {
  open(async () => Response.json({ code: "invite_invalid" }, { status: 404 }));
  signUp();
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(en.errors.invite_invalid));
  cleanup();
  open(async () => {
    throw new TypeError("offline");
  });
  signUp();
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(en.errors.unknown));
  expect(loadPage).not.toHaveBeenCalled();
});
