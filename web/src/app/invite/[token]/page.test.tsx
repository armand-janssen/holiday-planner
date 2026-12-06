import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../../locales/en.json";
import { Provider } from "../../../components/provider.tsx";
import { requestFromApi } from "../../../request-api.ts";
import { requestUser } from "../../../request-locale.ts";
import InvitePage from "./page.tsx";

vi.mock("../../../request-locale.ts", () => ({ requestLocale: async () => "en", requestUser: vi.fn() }));
vi.mock("../../../request-api.ts", () => ({
  requestFromApi: vi.fn(async () => ({ data: { tripName: "Zomer", permission: "read", inviterName: "Anna" } })),
}));

afterEach(cleanup);

const open = async () => render(<Provider>{await InvitePage({ params: Promise.resolve({ token: "abc" }) })}</Provider>);

test("a visitor without a session is offered logging in and signing up", async () => {
  vi.mocked(requestUser).mockResolvedValue(null);
  await open();
  expect(screen.getByRole("button", { name: en.login.submit })).toBeTruthy();
  expect(screen.getByRole("button", { name: en.invite.signUp })).toBeTruthy();
});

test("when the API cannot say who the visitor is, the page says so instead of offering to log in again", async () => {
  vi.mocked(requestUser).mockResolvedValue("unavailable");
  await open();
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
  expect(screen.queryByRole("button", { name: en.login.submit })).toBeNull();
  expect(screen.queryByRole("button", { name: en.invite.join })).toBeNull();
});

test("when the API is too slow or fails while giving the invitation, the page says it is unavailable, not that the link is invalid", async () => {
  vi.mocked(requestUser).mockResolvedValue(null);
  vi.mocked(requestFromApi).mockResolvedValueOnce({ error: "unavailable" });
  await open();
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
  expect(screen.getByRole("button", { name: en.unavailable.retry })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: en.invite.invalidTitle })).toBeNull();
});
