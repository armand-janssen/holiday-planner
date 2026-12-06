import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import { loadPage } from "../navigate.ts";
import { Provider } from "./provider.tsx";
import { Unavailable } from "./unavailable.tsx";

// The browser's own navigation does not exist in the test environment.
vi.mock("../navigate.ts", () => ({ loadPage: vi.fn() }));

afterEach(cleanup);

test("says the app is unavailable, and trying again loads the same address afresh", () => {
  window.history.replaceState(null, "", "/trips/7?tab=map");
  render(
    <Provider>
      <Unavailable messages={en.unavailable} />
    </Provider>,
  );
  expect(screen.getByRole("heading", { name: en.unavailable.title })).toBeTruthy();
  expect(screen.getByText(en.unavailable.text)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: en.unavailable.retry }));
  expect(loadPage).toHaveBeenCalledExactlyOnceWith("http://localhost:3000/trips/7?tab=map");
});
