import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../locales/en.json";
import nl from "../../../locales/nl.json";
import { PlaceAddress } from "./place-address.tsx";
import { Provider } from "./provider.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const address = `<b>Dorpsstraat 1</b>, 't Zand & zo`;
const open = (shown: string | null, messages = en) =>
  render(
    <Provider>
      <PlaceAddress address={shown} messages={messages.places} />
    </Provider>,
  );
const copy = (messages = en) => act(async () => void fireEvent.click(screen.getByRole("button", { name: messages.places.copyAddress })));

test("without an address there is no line and no button", () => {
  open(null);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
});

test.each([["en", en], ["nl", nl]])("the address is shown as text and copied exactly, which is announced (%s)", async (_language, messages) => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  open(address, messages);
  expect(screen.getByText(address)).toBeTruthy();
  // There before it has a text, so a screen reader announces the text when it comes.
  const status = screen.getByRole("status");
  expect(status.textContent).toBe("");
  await copy(messages);
  expect(writeText).toHaveBeenCalledExactlyOnceWith(address);
  expect(status.textContent).toBe(messages.places.addressCopied);
});

test.each([
  ["has no clipboard", {}],
  ["refuses the clipboard", { clipboard: { writeText: async () => Promise.reject(new Error("NotAllowedError")) } }],
])("a browser that %s: the button says that copying failed", async (_what, navigator) => {
  vi.stubGlobal("navigator", navigator);
  open(address);
  await copy();
  expect(screen.getByRole("status").textContent).toBe(en.places.addressNotCopied);
});
