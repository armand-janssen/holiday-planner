import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { Button } from "./button.tsx";
import { Provider } from "./provider.tsx";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** What the browser shows from the server's HTML, and React taking it over later, as on a slow phone. */
function fromServer(ui: ReactNode) {
  const container = document.createElement("div");
  container.innerHTML = renderToString(<Provider>{ui}</Provider>);
  document.body.append(container);
  return { takeOver: () => act(async () => void hydrateRoot(container, <Provider>{ui}</Provider>)) };
}

test("a button the server sent cannot be pressed until React has taken over the page, and works after", async () => {
  const pressed = vi.fn();
  const page = fromServer(<Button onClick={pressed}>Delete</Button>);
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Delete" });
  expect(button.disabled).toBe(true);

  await page.takeOver();
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  expect(pressed).toHaveBeenCalledOnce();
});

test("a button its own code disables stays disabled once the page is ready", async () => {
  const page = fromServer(<Button disabled>Save</Button>);
  await page.takeOver();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);
});

test("a link shown as a button is never held back: a link needs no JavaScript", () => {
  fromServer(
    <Button asChild>
      <a href="#new-trip">New trip</a>
    </Button>,
  );
  const link = screen.getByRole("link", { name: "New trip" });
  expect(link.hasAttribute("disabled")).toBe(false);
  expect(link.hasAttribute("data-disabled")).toBe(false);
});
