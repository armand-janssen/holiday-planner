import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { Provider } from "./provider.tsx";
import { Tabs } from "./tabs.tsx";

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

test("a tab the server sent cannot be chosen until React has taken over the page, and can after", async () => {
  const chosen = vi.fn();
  const page = fromServer(
    <Tabs.Root defaultValue="route" onValueChange={({ value }) => chosen(value)}>
      <Tabs.List>
        <Tabs.Trigger value="route">Route</Tabs.Trigger>
        <Tabs.Trigger value="stays">Stays</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="route">route</Tabs.Content>
      <Tabs.Content value="stays">stays</Tabs.Content>
    </Tabs.Root>,
  );
  const stays = screen.getByRole<HTMLButtonElement>("tab", { name: "Stays" });
  expect(stays.disabled).toBe(true);

  await page.takeOver();
  expect(stays.disabled).toBe(false);
  fireEvent.click(stays);
  await vi.waitFor(() => expect(chosen).toHaveBeenCalledWith("stays"));
});
