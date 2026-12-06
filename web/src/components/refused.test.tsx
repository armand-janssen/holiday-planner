import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import en from "../../../locales/en.json";
import { Provider } from "./provider.tsx";
import { Refused } from "./refused.tsx";

afterEach(cleanup);

const show = (error: Parameters<typeof Refused>[0]["error"]) =>
  render(
    <Provider>
      <Refused error={error} messages={en} />
    </Provider>,
  );

test("an API that is busy or down gets the unavailable message with a way to try again", () => {
  show("unavailable");
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe(en.unavailable.text);
  expect(screen.getByRole("button", { name: en.unavailable.retry })).toBeTruthy();
});

test.each(["not_found", "forbidden", "unknown"] as const)("a refusal (%s) says why, without trying again", (error) => {
  show(error);
  expect(screen.getByRole("alert").textContent).toBe(en.errors[error]);
  expect(screen.queryByRole("button")).toBeNull();
});
