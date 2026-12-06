import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import { loadPage } from "../navigate.ts";
import { ProfileForm } from "./profile-form.tsx";
import { Provider } from "./provider.tsx";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const user = { name: "Armand", isAdmin: false, language: "nl", colorMode: null, theme: "forest" };

function open(answer: () => Promise<Response> = async () => Response.json(user), saved = false) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <ProfileForm user={user} messages={en.profile} errors={en.errors} saved={saved} />
    </Provider>,
  );
  return fetchMock;
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement | HTMLSelectElement;
const fill = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
const sent = (fetchMock: ReturnType<typeof open>) => JSON.parse(String(fetchMock.mock.calls[0][1]?.body));

test("shows the stored name and choices, with 'follow device' for a choice that is empty", () => {
  open();
  expect(field("Name").value).toBe("Armand");
  expect(field("Language").value).toBe("nl");
  expect(field("Mode").value).toBe("");
  expect([...field("Mode").querySelectorAll("option")].map((option) => option.textContent)).toEqual([
    "Follow device",
    "Light",
    "Dark",
  ]);
  expect([...field("Language").querySelectorAll("option")].map((option) => option.textContent)).toEqual([
    "Follow device",
    "Dutch",
    "English",
  ]);
  // A theme is always one of the sixteen: there is no "follow device".
  expect(field("Theme").value).toBe("forest");
  expect([...field("Theme").querySelectorAll("option")].map((option) => option.textContent)).toEqual([
    "Standard",
    "Beach",
    "Forest",
    "Mountains",
    "Sunset",
    "Camping",
    "River",
    "Desert",
    "Coast",
    "Vineyard",
    "Safari",
    "City trip",
    "Winter",
    "Night",
    "Road trip",
    "Northern lights",
  ]);
  expect(screen.queryByRole("status")).toBeNull();
});

test("saving sends the name and choices to the API as JSON, 'follow device' as null and no password, and loads the page afresh", async () => {
  const fetchMock = open();
  fill("Name", "Armand J");
  fill("Language", "");
  fill("Mode", "dark");
  fill("Theme", "beach");
  save();
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/profile?saved"));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/auth/me");
  expect(init?.method).toBe("PUT");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  expect(sent(fetchMock)).toEqual({ name: "Armand J", language: null, colorMode: "dark", theme: "beach" });
});

test("a new password is sent together with the current one", async () => {
  const fetchMock = open();
  fill("Current password", "the-old-password");
  fill("New password", "the-new-password");
  save();
  await waitFor(() => expect(loadPage).toHaveBeenCalled());
  expect(sent(fetchMock)).toEqual({
    name: "Armand",
    language: "nl",
    colorMode: null,
    theme: "forest",
    currentPassword: "the-old-password",
    newPassword: "the-new-password",
  });
});

test("after saving, the page says so", () => {
  open(undefined, true);
  expect(screen.getByRole("status").textContent).toBe("Saved.");
});

/** The message that belongs to the field `label`, and whether the field is marked as wrong. */
function messageAt(label: string) {
  const input = field(label);
  const ids = (input.getAttribute("aria-describedby") ?? "").split(" ");
  const text = ids.map((id) => document.getElementById(id)?.textContent ?? "").join("");
  return { invalid: input.getAttribute("aria-invalid") === "true", text };
}

test("a refused name shows the message at the name field and stays on the page", async () => {
  open(async () => Response.json({ code: "validation_failed", field: "name", reason: "too_long" }, { status: 400 }));
  save();
  await waitFor(() => expect(messageAt("Name")).toEqual({ invalid: true, text: "Enter a name of 1 to 100 characters." }));
  expect(messageAt("New password").invalid).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(loadPage).not.toHaveBeenCalled();
  expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(false);
});

test("a wrong current password and a refused new password show their message at their own field", async () => {
  open(async () => Response.json({ code: "validation_failed", field: "currentPassword", reason: "incorrect" }, { status: 400 }));
  save();
  await waitFor(() =>
    expect(messageAt("Current password")).toEqual({ invalid: true, text: "The current password is not correct." }),
  );
  cleanup();
  open(async () => Response.json({ code: "validation_failed", field: "newPassword", reason: "too_short" }, { status: 400 }));
  save();
  await waitFor(() =>
    expect(messageAt("New password")).toEqual({ invalid: true, text: "Use a password of 10 to 200 characters." }),
  );
});

test("any other failure shows the general message", async () => {
  open(async () => new Response("<html>", { status: 502 }));
  save();
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
  cleanup();
  open(() => Promise.reject(new TypeError("fetch failed")));
  save();
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
  expect(loadPage).not.toHaveBeenCalled();
});

test("a new password without the current one asks for the current password, not that it is wrong", async () => {
  open(async () => Response.json({ code: "validation_failed", field: "currentPassword", reason: "required" }, { status: 400 }));
  save();
  await waitFor(() =>
    expect(messageAt("Current password")).toEqual({ invalid: true, text: "Enter your current password." }),
  );
});

test("a refused value of a field without a message of its own shows the general message", async () => {
  open(async () => Response.json({ code: "validation_failed", field: "language", reason: "invalid" }, { status: 400 }));
  save();
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
  expect(loadPage).not.toHaveBeenCalled();
});

test("too many wrong current passwords show the translated message for too_many_attempts", async () => {
  open(async () => Response.json({ code: "too_many_attempts" }, { status: 429 }));
  save();
  expect((await screen.findByRole("alert")).textContent).toBe("Too many failed attempts. Try again in a while.");
  expect(loadPage).not.toHaveBeenCalled();
});

test("after saving, the address no longer says so: a reload does not show the message again", () => {
  window.history.replaceState(null, "", "/profile?saved");
  open(undefined, true);
  expect(screen.getByRole("status").textContent).toBe("Saved.");
  expect(window.location.pathname + window.location.search).toBe("/profile");
});
