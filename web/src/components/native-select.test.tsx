import { act, cleanup, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test } from "vitest";
import { NativeSelect } from "./native-select.tsx";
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

const select = (props: { disabled?: boolean } = {}) => (
  <NativeSelect.Root>
    <NativeSelect.Field aria-label="Mode" defaultValue="car" {...props}>
      <option value="car">Car</option>
      <option value="bike">Bike</option>
    </NativeSelect.Field>
  </NativeSelect.Root>
);

test("a select the server sent cannot be used until React has taken over the page, and can after", async () => {
  const page = fromServer(select());
  const field = screen.getByRole<HTMLSelectElement>("combobox", { name: "Mode" });
  expect(field.disabled).toBe(true);

  await page.takeOver();
  expect(field.disabled).toBe(false);
});

test("the browser does not bring back an earlier choice in a select", () => {
  fromServer(select());
  expect(screen.getByRole("combobox", { name: "Mode" }).getAttribute("autocomplete")).toBe("off");
});

test("a select its own code disables stays disabled once the page is ready", async () => {
  const page = fromServer(select({ disabled: true }));
  await page.takeOver();
  expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Mode" }).disabled).toBe(true);
});
