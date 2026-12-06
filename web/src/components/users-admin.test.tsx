import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { User } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import { Provider } from "./provider.tsx";
import { UsersAdmin } from "./users-admin.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const boss: User = { id: "1", username: "boss", name: "The Boss", isAdmin: true, active: true, isSelf: true };
const member: User = { id: "2", username: "member", name: "Mem Ber", isAdmin: false, active: true, isSelf: false };
const gone: User = { id: "3", username: "gone", name: "Gone Away", isAdmin: true, active: false, isSelf: false };

function open(answer: () => Promise<Response> = async () => Response.json(member)) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <UsersAdmin users={[boss, gone, member]} messages={en.users} errors={en.errors} />
    </Provider>,
  );
  return fetchMock;
}

const row = (username: string) => within(screen.getByText(username, { selector: "li *" }).closest("li")!);
const buttons = (username: string) => row(username).queryAllByRole("button").map((button) => button.textContent);
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** What request `index` sent to the API. */
const sent = (fetchMock: ReturnType<typeof open>, index = 0) => {
  const [url, init] = fetchMock.mock.calls[index];
  return {
    url,
    method: init?.method,
    contentType: new Headers(init?.headers).get("content-type"),
    body: JSON.parse(String(init?.body)),
  };
};
const refused = (error: object, status = 400) => async () => Response.json(error, { status });

/** The message that belongs to the field `label`, and whether the field is marked as wrong. */
function messageAt(label: string) {
  const input = screen.getByLabelText(label);
  const ids = (input.getAttribute("aria-describedby") ?? "").split(" ");
  const text = ids.map((id) => document.getElementById(id)?.textContent ?? "").join("");
  return { invalid: input.getAttribute("aria-invalid") === "true", text };
}

test("lists every user with username, name, admin flag and active state", () => {
  open();
  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    expect.stringMatching(/^bossThe BossAdminYou/),
    expect.stringMatching(/^goneGone AwayAdminDeactivated/),
    expect.stringMatching(/^memberMem Ber(?!Admin|Deactivated|You)/),
  ]);
});

test("offers per user what can be done, and nothing for the admin's own account", () => {
  open();
  expect(buttons("boss")).toEqual([]);
  expect(buttons("member")).toEqual(["Reset password", "Make admin", "Deactivate"]);
  expect(buttons("gone")).toEqual(["Reset password", "Remove admin", "Reactivate"]);
});

test("the admin's new-user form is not saved by a password manager as the admin's own account", () => {
  open();
  expect(screen.getByLabelText("Username", { exact: true }).getAttribute("autocomplete")).toBe("off");
  expect(screen.getByLabelText("Name", { exact: true }).getAttribute("autocomplete")).toBe("off");
  expect(screen.getByLabelText("Password", { exact: true }).getAttribute("autocomplete")).toBe("new-password");
});

test("creating a user sends it to the API as JSON, adds it to the list in order and empties the form", async () => {
  const created = { id: "4", username: "friend", name: "A Friend", isAdmin: false, active: true, isSelf: false };
  const fetchMock = open(async () => Response.json(created, { status: 201 }));
  fill("Username", "Friend");
  fill("Name", "A Friend");
  fill("Password", "friend-password-1");
  fireEvent.click(screen.getByRole("button", { name: "Create user" }));
  await waitFor(() => expect(buttons("friend")).toEqual(["Reset password", "Make admin", "Deactivate"]));
  expect(sent(fetchMock)).toEqual({
    url: "/api/users",
    method: "POST",
    contentType: "application/json",
    body: { username: "Friend", name: "A Friend", password: "friend-password-1" },
  });
  expect(screen.getAllByRole("listitem").map((item) => item.textContent?.slice(0, 4))).toEqual(["boss", "frie", "gone", "memb"]);
  expect((screen.getByLabelText("Username") as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
});

test.each([
  [{ code: "validation_failed", field: "username", reason: "invalid_characters" }, "Username", en.users.invalid.username],
  [{ code: "username_taken" }, "Username", "This username is already taken."],
  [{ code: "validation_failed", field: "name", reason: "required" }, "Name", "Enter a name of 1 to 100 characters."],
  [{ code: "validation_failed", field: "password", reason: "too_short" }, "Password", "Use a password of 10 to 200 characters."],
])("a refused new user (%j) shows the message at the field %s and keeps what was typed", async (error, label, text) => {
  open(refused(error));
  fill("Username", "friend");
  fireEvent.click(screen.getByRole("button", { name: "Create user" }));
  await waitFor(() => expect(messageAt(label)).toEqual({ invalid: true, text }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect((screen.getByLabelText("Username") as HTMLInputElement).value).toBe("friend");
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
});

test("any other failure to create shows the translated message for its code, or the general one", async () => {
  open(refused({ code: "forbidden" }, 403));
  fireEvent.click(screen.getByRole("button", { name: "Create user" }));
  expect((await screen.findByRole("alert")).textContent).toBe("You are not allowed to do this.");
  cleanup();
  open(() => Promise.reject(new TypeError("fetch failed")));
  fireEvent.click(screen.getByRole("button", { name: "Create user" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
});

test("deactivating and reactivating tell the API and show the user as the API answers", async () => {
  const fetchMock = open(async () => Response.json({ ...member, active: false }));
  fireEvent.click(row("member").getByRole("button", { name: "Deactivate" }));
  await waitFor(() => expect(buttons("member")).toEqual(["Reset password", "Make admin", "Reactivate"]));
  expect(row("member").getByText("Deactivated")).toBeTruthy();
  expect(sent(fetchMock)).toEqual({ url: "/api/users/2", method: "PUT", contentType: "application/json", body: { active: false } });

  fetchMock.mockImplementation(async () => Response.json(member));
  fireEvent.click(row("member").getByRole("button", { name: "Reactivate" }));
  await waitFor(() => expect(buttons("member")).toEqual(["Reset password", "Make admin", "Deactivate"]));
  expect(sent(fetchMock, 1).body).toEqual({ active: true });
});

test("granting and removing the admin flag tell the API", async () => {
  const fetchMock = open(async () => Response.json({ ...member, isAdmin: true }));
  fireEvent.click(row("member").getByRole("button", { name: "Make admin" }));
  await waitFor(() => expect(buttons("member")).toContain("Remove admin"));
  expect(sent(fetchMock)).toMatchObject({ url: "/api/users/2", method: "PUT", body: { isAdmin: true } });

  fetchMock.mockImplementation(async () => Response.json(member));
  fireEvent.click(row("member").getByRole("button", { name: "Remove admin" }));
  await waitFor(() => expect(buttons("member")).toContain("Make admin"));
  expect(sent(fetchMock, 1).body).toEqual({ isAdmin: false });
});

test("resetting a password asks for the new one, sends it and says the user is logged out", async () => {
  const fetchMock = open();
  expect(screen.queryByLabelText("New password")).toBeNull();
  fireEvent.click(row("member").getByRole("button", { name: "Reset password" }));
  fill("New password", "member-password-2");
  fireEvent.click(row("member").getByRole("button", { name: "Save" }));
  expect((await row("member").findByRole("status")).textContent).toBe("Password changed. This user is logged out everywhere.");
  expect(sent(fetchMock)).toEqual({
    url: "/api/users/2",
    method: "PUT",
    contentType: "application/json",
    body: { password: "member-password-2" },
  });
  expect(screen.queryByLabelText("New password")).toBeNull();
});

test("a refused new password shows the message at its field; cancelling sends nothing", async () => {
  const fetchMock = open(refused({ code: "validation_failed", field: "password", reason: "too_short" }));
  fireEvent.click(row("member").getByRole("button", { name: "Reset password" }));
  fireEvent.click(row("member").getByRole("button", { name: "Cancel" }));
  expect(screen.queryByLabelText("New password")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();

  fireEvent.click(row("member").getByRole("button", { name: "Reset password" }));
  fill("New password", "short");
  fireEvent.click(row("member").getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(messageAt("New password")).toEqual({ invalid: true, text: "Use a password of 10 to 200 characters." }),
  );
  expect(row("member").queryByRole("status")).toBeNull();
});

test("a change the API refuses shows its message at that user and changes nothing in the list", async () => {
  open(refused({ code: "forbidden" }, 403));
  fireEvent.click(row("member").getByRole("button", { name: "Deactivate" }));
  expect((await row("member").findByRole("alert")).textContent).toBe("You are not allowed to do this.");
  expect(buttons("member")).toEqual(["Reset password", "Make admin", "Deactivate"]);
  expect(row("gone").queryByRole("alert")).toBeNull();
});

/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");

test("the users are a section card, each the shared row with the user's icon first and the admin flag, the active state and 'you' as chips; the new user form is a titled section card", () => {
  open();
  const list = screen.getAllByRole("list")[0]!;
  expect(list.closest("section")!.dataset.block).toBe("section-card");
  for (const item of within(list).getAllByRole("listitem")) {
    expect(item.dataset.block).toBe("row");
    expect(item.firstElementChild!.querySelector("svg")).toBeTruthy();
  }
  expect([block(row("boss").getByText(en.users.admin)), block(row("boss").getByText(en.users.you)), block(row("gone").getByText(en.users.inactive))]).toEqual(["chip", "chip", "chip"]);
  const form = screen.getByRole("region", { name: en.users.newUser });
  expect(form.dataset.block).toBe("section-card");
  expect(within(form).getByLabelText(en.users.username)).toBeTruthy();
});
