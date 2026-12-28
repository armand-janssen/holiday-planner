import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { actionIcons } from "../icons.ts";
import { looks } from "../themes.ts";
import { ActionButton, ActionLink } from "./action-button.tsx";
import { Provider } from "./provider.tsx";

afterEach(cleanup);

const frames = async (count: number) => {
  for (let frame = 0; frame < count; frame++) await new Promise((done) => requestAnimationFrame(done));
};

const inTheme = (theme: "default" | "beach", ui: ReactNode) => render(<Provider theme={theme}>{ui}</Provider>);

// Each theme has its own action label style (#99; themes.test.ts checks their spread): the two themes these tests render in have one each.
test("the default theme shows a row action's icon alone, the beach theme its icon and text (FR-74)", () => {
  expect(looks.default.actionLabels).toBe("icon");
  expect(looks.beach.actionLabels).toBe("icon-text");
});

test("under `icon` a row action is its icon alone, named by its text, which a tooltip shows on keyboard focus", async () => {
  const pressed = vi.fn();
  inTheme(
    "default",
    <ActionButton row icon={actionIcons.edit} onClick={pressed}>
      Edit
    </ActionButton>,
  );
  const button = screen.getByRole("button", { name: "Edit" });
  expect(button.textContent).toBe("");
  expect(button.querySelector("svg")).not.toBeNull();
  expect(screen.queryByRole("tooltip")).toBeNull();

  // Focus by keyboard: a key first, then the focus, once the tooltip has started following the keyboard.
  await act(async () => {});
  await act(async () => {
    fireEvent.keyDown(document.body, { key: "Tab" });
    button.focus();
  });
  expect((await screen.findByRole("tooltip")).textContent).toBe("Edit");
  // The open tooltip places itself on the next frames: that code runs too.
  await act(() => frames(2));

  fireEvent.click(button);
  expect(pressed).toHaveBeenCalledOnce();
});

test("under `icon` a row action keeps a name of its own, such as one that says which member", () => {
  inTheme(
    "default",
    <ActionButton row icon={actionIcons.remove} aria-label="Remove Sanne">
      Remove
    </ActionButton>,
  );
  expect(screen.getByRole("button", { name: "Remove Sanne" }).textContent).toBe("");
});

test("under `icon-text` a row action shows its icon and its text", () => {
  inTheme(
    "beach",
    <ActionButton row icon={actionIcons.edit}>
      Edit
    </ActionButton>,
  );
  const button = screen.getByRole("button", { name: "Edit" });
  expect(button.textContent).toBe("Edit");
  expect(button.querySelector("svg")).not.toBeNull();
});

test("a main action and a form's button show their text in every theme, with the icon", () => {
  for (const theme of ["default", "beach"] as const) {
    inTheme(theme, <ActionButton icon={actionIcons.add}>Add stay</ActionButton>);
    const button = screen.getByRole("button", { name: "Add stay" });
    expect(button.textContent).toBe("Add stay");
    expect(button.querySelector("svg")).not.toBeNull();
    cleanup();
  }
});

test("a row action that is a link: its icon alone under `icon`, with its own name, and its text under `icon-text`", () => {
  inTheme(
    "default",
    <ActionLink icon={actionIcons.openInGoogleMaps} href="https://example.com" aria-label="Open in Google Maps: Thuis">
      Open in Google Maps
    </ActionLink>,
  );
  expect(screen.getByRole("link", { name: "Open in Google Maps: Thuis" }).textContent).toBe("");
  cleanup();
  inTheme(
    "beach",
    <ActionLink icon={actionIcons.openInGoogleMaps} href="https://example.com" aria-label="Open in Google Maps: Thuis">
      Open in Google Maps
    </ActionLink>,
  );
  expect(screen.getByRole("link", { name: "Open in Google Maps: Thuis" }).textContent).toBe("Open in Google Maps");
});

test("in a list a row action that is a link is its icon alone in a theme whose row actions show their text too, with that text as its tooltip on keyboard focus", async () => {
  inTheme(
    "beach",
    <ActionLink inList icon={actionIcons.openInGoogleMaps} href="https://example.com" aria-label="Open in Google Maps: Thuis">
      Open in Google Maps
    </ActionLink>,
  );
  const link = screen.getByRole("link", { name: "Open in Google Maps: Thuis" });
  expect(link.textContent).toBe("");
  expect(link.querySelector("svg")).not.toBeNull();
  await act(async () => {});
  await act(async () => {
    fireEvent.keyDown(document.body, { key: "Tab" });
    link.focus();
  });
  expect((await screen.findByRole("tooltip")).textContent).toBe("Open in Google Maps");
  // The open tooltip places itself on the next frames: that code runs too.
  await act(() => frames(2));
});

test("in a list a button is its icon alone too, with its own name, with its text as its tooltip on keyboard focus, in the same quiet frame as the link beside it", async () => {
  const pressed = vi.fn();
  inTheme(
    "beach",
    <>
      <ActionButton inList icon={actionIcons.showOnMap} aria-label="Show on map: Thuis" onClick={pressed}>
        Show on map
      </ActionButton>
      <ActionLink inList icon={actionIcons.openInGoogleMaps} href="https://example.com">
        Open in Google Maps
      </ActionLink>
    </>,
  );
  const button = screen.getByRole("button", { name: "Show on map: Thuis" });
  expect(button.textContent).toBe("");
  expect(button.className).toBe(screen.getByRole("link").className);
  await act(async () => {});
  await act(async () => {
    fireEvent.keyDown(document.body, { key: "Tab" });
    button.focus();
  });
  expect((await screen.findByRole("tooltip")).textContent).toBe("Show on map");
  // The open tooltip places itself on the next frames: that code runs too.
  await act(() => frames(2));
  fireEvent.click(button);
  expect(pressed).toHaveBeenCalledOnce();
});

test("the server's HTML already has the theme's form: nothing changes once the page is in the browser", () => {
  const html = (theme: "default" | "beach") =>
    renderToString(
      <Provider theme={theme}>
        <ActionButton row icon={actionIcons.edit}>
          Edit
        </ActionButton>
      </Provider>,
    );
  expect(html("default")).toContain('aria-label="Edit"');
  expect(html("default")).not.toContain(">Edit<");
  expect(html("beach")).toContain(">Edit<");
});

test("under `icon` a row action that is a link shows its text as a tooltip on keyboard focus", async () => {
  inTheme(
    "default",
    <ActionLink icon={actionIcons.openInGoogleMaps} href="https://example.com" aria-label="Open in Google Maps: Thuis">
      Open in Google Maps
    </ActionLink>,
  );
  const link = screen.getByRole("link", { name: "Open in Google Maps: Thuis" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  await act(async () => {});
  await act(async () => {
    fireEvent.keyDown(document.body, { key: "Tab" });
    link.focus();
  });
  expect((await screen.findByRole("tooltip")).textContent).toBe("Open in Google Maps");
  // The open tooltip places itself on the next frames: that code runs too.
  await act(() => frames(2));
});
