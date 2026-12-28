import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Invite, Member } from "@holiday-planner/shared";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import { Provider } from "./provider.tsx";
import { TripSharing } from "./trip-sharing.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const members: Member[] = [
  { name: "Armand", permission: "owner" },
  { name: `<b>Kim</b> $&`, permission: "reader" },
  { name: "Sam", permission: "writer" },
];

// As the owner sees them: with the members' ids.
const managed: Member[] = [
  { name: "Armand", permission: "owner" },
  { name: `<b>Kim</b> $&`, permission: "reader", userId: "21" },
  { name: "Sam", permission: "writer", userId: "22" },
];

const invites: Invite[] = [
  { id: "3", permission: "writer", expiresAt: "2026-07-11T10:00:00.000Z", state: "active" },
  { id: "2", permission: "reader", expiresAt: "2026-07-09T10:00:00.000Z", state: "revoked" },
  { id: "1", permission: "reader", expiresAt: "2026-07-01T10:00:00.000Z", state: "expired" },
];

/**
 * Renders the section. A change is answered by `answer`; the lists fetched again after it by
 * `lists` (as the API has them then), or refused with `"fail"`.
 */
function open(
  canShare: boolean,
  answer: () => Promise<Response> = async () => Response.json({ token: "abc_-123", permission: "reader", expiresAt: "2026-07-11T00:00:00.000Z" }, { status: 201 }),
  { shown = canShare ? managed : members, links = canShare ? invites : [], lists }: { shown?: Member[]; links?: Invite[]; lists?: { members: Member[]; invites: Invite[] } | "fail" } = {},
) {
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    if (init?.method) return answer();
    if (lists === "fail") return Response.json({ code: "internal_error" }, { status: 500 });
    return Response.json(String(input).endsWith("/members") ? (lists?.members ?? shown) : (lists?.invites ?? links));
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <TripSharing tripId="7" members={shown} invites={links} canShare={canShare} locale="en" messages={en.sharing} errors={en.errors} />
    </Provider>,
  );
  return fetchMock;
}

const copyLink = () => act(async () => void fireEvent.click(screen.getByRole("button", { name: "Copy link" })));

test("every member sees the members with their permission, as entered", () => {
  open(false);
  const items = screen.getByRole("list", { name: "Members" }).querySelectorAll("li");
  expect([...items].map((item) => item.textContent)).toEqual(["ArmandOwner", "<b>Kim</b> $&Reader", "SamWriter"]);
});

test("someone who may not share gets no way to create or see a link", () => {
  const fetchMock = open(false);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("the owner creates a reader link and gets it as the page's own address, to select and copy", async () => {
  const fetchMock = open(true);
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  fireEvent.click(screen.getByRole("button", { name: "Create invitation link" }));
  const link = await screen.findByRole("textbox", { name: "Invitation link" });
  expect(link).toHaveProperty("value", `${window.location.origin}/invite/abc_-123`);
  expect(link).toHaveProperty("readOnly", true);
  expect(fetchMock.mock.calls[0]).toEqual(["/api/trips/7/invites", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ permission: "reader" }),
  }]);
  // Then both lists again, so the new link is in the list.
  expect(fetchMock.mock.calls.slice(1).map(([input]) => input)).toEqual(["/api/trips/7/members", "/api/trips/7/invites"]);
  expect(screen.getByText("Anyone with this link can join as reader for 7 days. Share it yourself, for example in a chat.")).toBeTruthy();
  // There before it has a text, so a screen reader announces the text when it comes.
  const status = screen.getByRole("status");
  expect(status.textContent).toBe("");
  await copyLink();
  expect(status.textContent).toBe("Copied");
  expect(writeText).toHaveBeenCalledExactlyOnceWith(`${window.location.origin}/invite/abc_-123`);
  // A next link has not been copied yet.
  fireEvent.click(screen.getByRole("button", { name: "Create invitation link" }));
  await waitFor(() => expect(status.textContent).toBe(""));
});

test.each([
  ["has no clipboard", {}],
  ["refuses the clipboard", { clipboard: { writeText: async () => Promise.reject(new Error("NotAllowedError")) } }],
])("a browser that %s: the button says that copying failed", async (_what, navigator) => {
  open(true);
  vi.stubGlobal("navigator", navigator);
  fireEvent.click(screen.getByRole("button", { name: "Create invitation link" }));
  await screen.findByRole("textbox", { name: "Invitation link" });
  await copyLink();
  expect(screen.getByRole("status").textContent).toBe("The link could not be copied. Select it to copy it yourself.");
});

test("the owner chooses reader or writer for the link: reader unless changed", async () => {
  const fetchMock = open(true, async () => Response.json({ token: "abc_-123", permission: "writer", expiresAt: "2026-07-11T00:00:00.000Z" }, { status: 201 }));
  const choice = screen.getByRole("combobox", { name: "Permission of the link" });
  expect(choice).toHaveProperty("value", "reader");
  expect([...choice.querySelectorAll("option")].map((option) => [option.value, option.textContent])).toEqual([
    ["reader", "Reader"],
    ["writer", "Writer"],
  ]);
  fireEvent.change(choice, { target: { value: "writer" } });
  fireEvent.click(screen.getByRole("button", { name: "Create invitation link" }));
  await screen.findByRole("textbox", { name: "Invitation link" });
  expect(fetchMock.mock.calls[0][1]?.body).toBe(JSON.stringify({ permission: "writer" }));
  expect(screen.getByText("Anyone with this link can join as writer for 7 days. Share it yourself, for example in a chat.")).toBeTruthy();
});

test("a refused link shows the API's reason, and no link", async () => {
  open(true, async () => Response.json({ code: "forbidden" }, { status: 403 }));
  fireEvent.click(screen.getByRole("button", { name: "Create invitation link" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(en.errors.forbidden));
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("a reader or writer sees the members read-only and no links, even when the members carry ids", () => {
  open(false, undefined, { shown: managed });
  expect([...screen.getByRole("list", { name: "Members" }).querySelectorAll("li")].map((item) => item.textContent)).toEqual(["ArmandOwner", "<b>Kim</b> $&Reader", "SamWriter"]);
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  expect(screen.queryByRole("list", { name: "Invitation links" })).toBeNull();
  expect(screen.queryByText(en.sharing.noLinks)).toBeNull();
  expect(screen.queryByText(en.sharing.noMembers)).toBeNull();
});

test("the owner sees the links with permission, expiry date and state, and may revoke only an active one", () => {
  open(true);
  const items = screen.getByRole("list", { name: "Invitation links" }).querySelectorAll("li");
  expect([...items].map((item) => item.textContent)).toEqual([
    "Writerexpires Jul 11, 2026ActiveRevoke",
    "Readerexpires Jul 9, 2026Revoked",
    "Readerexpires Jul 1, 2026Expired",
  ]);
  expect(screen.getAllByRole("button", { name: /^Revoke/ }).map((button) => button.getAttribute("aria-label"))).toEqual([
    "Revoke link: Writer, expires Jul 11, 2026",
  ]);
});

test("revoking a link sends it to the API and shows the lists as they are then", async () => {
  const revoked = invites.map((invite) => ({ ...invite, state: "revoked" as const }));
  const fetchMock = open(true, async () => new Response(null, { status: 204 }), { lists: { members: managed, invites: revoked } });
  fireEvent.click(screen.getByRole("button", { name: "Revoke link: Writer, expires Jul 11, 2026" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: /^Revoke/ })).toBeNull());
  expect(fetchMock.mock.calls[0]).toEqual(["/api/trips/7/invites/3", { method: "DELETE", headers: { "content-type": "application/json" }, body: undefined }]);
  expect(screen.getByRole("list", { name: "Invitation links" }).querySelectorAll("li")[0].textContent).toBe("Writerexpires Jul 11, 2026Revoked");
});

test("empty member and link lists show one line each", () => {
  open(true, undefined, { shown: [managed[0]], links: [] });
  expect(screen.getByText(en.sharing.noMembers)).toBeTruthy();
  expect(screen.getByText(en.sharing.noLinks)).toBeTruthy();
  expect(screen.queryByRole("list", { name: "Invitation links" })).toBeNull();
});

test("the owner changes a member's permission, saved at once; the owner's own row has no controls", async () => {
  const changed = managed.map((member) => (member.userId === "21" ? { ...member, permission: "writer" as const } : member));
  const fetchMock = open(true, async () => new Response(null, { status: 204 }), { lists: { members: changed, invites } });
  // One per member, and the link's permission.
  expect(screen.getAllByRole("combobox")).toHaveLength(3);
  expect(screen.queryByRole("combobox", { name: "Permission of Armand" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Remove Armand" })).toBeNull();
  const kim = screen.getByRole("combobox", { name: "Permission of <b>Kim</b> $&" });
  expect(kim).toHaveProperty("value", "reader");
  expect(screen.getByRole("combobox", { name: "Permission of Sam" })).toHaveProperty("value", "writer");
  fireEvent.change(kim, { target: { value: "writer" } });
  await waitFor(() => expect(kim).toHaveProperty("value", "writer"));
  expect(fetchMock.mock.calls[0]).toEqual(["/api/trips/7/members/21", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ permission: "writer" }) }]);
});

test("a refused change shows the reason and keeps the permission as it was", async () => {
  open(true, async () => Response.json({ code: "forbidden" }, { status: 403 }));
  const kim = screen.getByRole("combobox", { name: "Permission of <b>Kim</b> $&" });
  fireEvent.change(kim, { target: { value: "writer" } });
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(en.errors.forbidden));
  expect(kim).toHaveProperty("value", "reader");
});

test("removing a member asks first, saying how many open links are revoked too; cancel sends nothing", async () => {
  const fetchMock = open(true, async () => new Response(null, { status: 204 }), { lists: { members: [managed[0], managed[2]], invites } });
  fireEvent.click(screen.getByRole("button", { name: "Remove <b>Kim</b> $&" }));
  const question = "Remove <b>Kim</b> $& from the trip? The trip's open invitation links (1) are revoked too, so no one can rejoin with them.";
  expect(screen.getByText(question)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText(question)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove <b>Kim</b> $&" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove member" }));
  await waitFor(() => expect(screen.queryByText(/Kim/)).toBeNull());
  expect(fetchMock.mock.calls[0]).toEqual(["/api/trips/7/members/21", { method: "DELETE", headers: { "content-type": "application/json" }, body: undefined }]);
  const items = screen.getByRole("list", { name: "Members" }).querySelectorAll("li");
  expect(items).toHaveLength(2);
});

test("a created link is shown even when the lists cannot be refreshed after it, with a message saying so", async () => {
  open(true, undefined, { lists: "fail" });
  fireEvent.click(screen.getByRole("button", { name: "Create invitation link" }));
  const link = await screen.findByRole("textbox", { name: "Invitation link" });
  expect(link).toHaveProperty("value", `${window.location.origin}/invite/abc_-123`);
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(en.sharing.refreshFailed));
});

test("a removal that succeeds closes the confirmation even when the lists cannot be refreshed", async () => {
  open(true, async () => new Response(null, { status: 204 }), { lists: "fail" });
  fireEvent.click(screen.getByRole("button", { name: "Remove <b>Kim</b> $&" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove member" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(en.sharing.refreshFailed));
  expect(screen.queryByRole("button", { name: "Remove member" })).toBeNull();
});

test("a refused removal keeps the confirmation open with the reason, and the member listed", async () => {
  open(true, async () => Response.json({ code: "forbidden" }, { status: 403 }));
  fireEvent.click(screen.getByRole("button", { name: "Remove <b>Kim</b> $&" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove member" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(en.errors.forbidden));
  expect(screen.getByRole("button", { name: "Remove member" })).toBeTruthy();
  expect(screen.getByRole("list", { name: "Members" }).textContent).toContain("<b>Kim</b> $&");
});

test("a refused revoke shows the reason and leaves the link active", async () => {
  open(true, async () => Response.json({ code: "forbidden" }, { status: 403 }));
  fireEvent.click(screen.getByRole("button", { name: "Revoke link: Writer, expires Jul 11, 2026" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(en.errors.forbidden));
  expect(screen.getByRole("list", { name: "Invitation links" }).querySelectorAll("li")[0].textContent).toBe("Writerexpires Jul 11, 2026ActiveRevoke");
});

/** The shared block an element is part of (layout.tsx). */
const block = (element: Element) => element.closest("[data-block]")?.getAttribute("data-block");

test("members and links are each a section card named by its title, their rows the shared row with an icon, their facts chips", () => {
  open(true);
  const membersCard = screen.getByRole("region", { name: "Members" });
  const linksCard = screen.getByRole("region", { name: "Invitation links" });
  for (const card of [membersCard, linksCard]) expect(block(card)).toBe("section-card");
  for (const row of screen.getAllByRole("listitem")) {
    expect(row.dataset.block).toBe("row");
    expect(row.firstElementChild!.querySelector("svg")).toBeTruthy();
  }
  // The owner's role, and every link's permission, expiry date and state.
  expect(block(within(membersCard).getByText("Owner"))).toBe("chip");
  for (const fact of ["Writer", "expires Jul 11, 2026", "Active", "Revoked", "Expired"]) expect(block(within(linksCard).getAllByText(fact)[0]!)).toBe("chip");
});

test("a member's role is a chip for whoever may not share; empty lists are the shared empty state; removing asks in the shared confirm box", () => {
  open(false);
  expect(block(screen.getByText("Reader"))).toBe("chip");
  cleanup();
  open(true, undefined, { shown: [managed[0]!], links: [] });
  expect(block(screen.getByText(en.sharing.noMembers))).toBe("empty");
  expect(block(screen.getByText(en.sharing.noLinks))).toBe("empty");
  cleanup();
  open(true);
  fireEvent.click(screen.getByRole("button", { name: "Remove Sam" }));
  expect(block(screen.getByText(/^Remove Sam from the trip/))).toBe("confirm");
});

test("a failed removal shows its reason in the confirm box; a failed permission change in the members card, a failed revoke in the links card", async () => {
  open(true, async () => Response.json({ code: "forbidden" }, { status: 403 }));
  fireEvent.click(screen.getByRole("button", { name: "Remove Sam" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove member" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(en.errors.forbidden));
  expect(block(screen.getByRole("alert"))).toBe("confirm");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Permission of Sam" }), { target: { value: "reader" } });
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(en.errors.forbidden));
  expect(screen.getByRole("alert").closest("section")).toBe(screen.getByRole("region", { name: "Members" }));
  fireEvent.click(screen.getByRole("button", { name: "Revoke link: Writer, expires Jul 11, 2026" }));
  await waitFor(() => expect(screen.getByRole("alert").closest("section")).toBe(screen.getByRole("region", { name: "Invitation links" })));
  expect(screen.getAllByRole("alert")).toHaveLength(1);
});

test("cancelling a removal that failed takes its reason away", async () => {
  open(true, async () => Response.json({ code: "forbidden" }, { status: 403 }));
  fireEvent.click(screen.getByRole("button", { name: "Remove Sam" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove member" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(en.errors.forbidden));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("while a removal is asked, no member's permission can be changed, so no other failure can show in the question", () => {
  open(true);
  fireEvent.click(screen.getByRole("button", { name: "Remove Sam" }));
  for (const name of ["Permission of <b>Kim</b> $&", "Permission of Sam"]) expect(screen.getByRole("combobox", { name })).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("combobox", { name: "Permission of Sam" })).toHaveProperty("disabled", false);
});
