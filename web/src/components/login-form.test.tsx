import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import { loadPage } from "../navigate.ts";
import { LoginForm } from "./login-form.tsx";
import { Provider } from "./provider.tsx";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function logInWith(answer: () => Promise<Response>, next?: string) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <Provider>
      <LoginForm messages={en.login} errors={en.errors} next={next} />
    </Provider>,
  );
  fireEvent.change(screen.getByLabelText(/Username/), { target: { value: "someone" } });
  fireEvent.change(screen.getByLabelText(/Password/), { target: { value: "the-typed-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Log in" }));
  return fetchMock;
}

test("on a page that asks for it, a login loads that page again", async () => {
  logInWith(async () => Response.json({ name: "Someone" }), "/invite/abc");
  await waitFor(() => expect(loadPage).toHaveBeenCalledExactlyOnceWith("/invite/abc"));
});

// While the form is busy the button shows a spinner in place of its text.
const button = () => screen.getByRole("button") as HTMLButtonElement;

test("sends the username and password to the API as JSON and opens the trip list", async () => {
  const fetchMock = logInWith(async () => Response.json({ name: "Someone" }));
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/"));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/auth/login");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  expect(JSON.parse(String(init?.body))).toEqual({ username: "someone", password: "the-typed-password" });
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a refused login shows the translated message for invalid_login and stays on the page", async () => {
  logInWith(async () => Response.json({ code: "invalid_login" }, { status: 401 }));
  expect((await screen.findByRole("alert")).textContent).toBe("Username or password is incorrect.");
  expect(loadPage).not.toHaveBeenCalled();
  expect(button().disabled).toBe(false);
});

test("a locked login shows the translated message for too_many_attempts", async () => {
  logInWith(async () => Response.json({ code: "too_many_attempts" }, { status: 429 }));
  expect((await screen.findByRole("alert")).textContent).toBe("Too many failed attempts. Try again in a while.");
  expect(loadPage).not.toHaveBeenCalled();
  expect(button().disabled).toBe(false);
});

test("a login while the password checks are full shows the translated message for busy", async () => {
  logInWith(async () => Response.json({ code: "busy" }, { status: 503 }));
  expect((await screen.findByRole("alert")).textContent).toBe("It is very busy right now. Try again in a moment.");
  expect(button().disabled).toBe(false);
});

test("an error code without a translation shows the general message", async () => {
  logInWith(async () => Response.json({ code: "internal_error" }, { status: 500 }));
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
  expect(button().disabled).toBe(false);
});

test("an answer that is not JSON shows the general message", async () => {
  logInWith(async () => new Response("<html>", { status: 502 }));
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
});

test("no answer at all shows the general message, and the form can be sent again", async () => {
  logInWith(() => Promise.reject(new TypeError("fetch failed")));
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong. Try again.");
  expect(loadPage).not.toHaveBeenCalled();
  expect(button().disabled).toBe(false);
});

test("the form cannot be sent twice while the API is answering", async () => {
  let answer!: (response: Response) => void;
  logInWith(() => new Promise<Response>((resolve) => (answer = resolve)));
  await waitFor(() => expect(button().disabled).toBe(true));
  answer(Response.json({ code: "invalid_login" }, { status: 401 }));
  await waitFor(() => expect(button().disabled).toBe(false));
});
