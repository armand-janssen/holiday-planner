import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { PageReady } from "./page-ready.tsx";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** What the browser shows from the server's HTML, and React taking it over later, as on a slow phone. */
function fromServer(ui: ReactNode) {
  const page = (
    <>
      {ui}
      <PageReady />
    </>
  );
  const container = document.createElement("div");
  container.innerHTML = renderToString(page);
  document.body.append(container);
  return { takeOver: () => act(async () => void hydrateRoot(container, page)) };
}

// A field whose value lives in the component, as in the place picker; it shows that value too.
function NameField({ onChange }: { onChange?: () => void }) {
  const [name, setName] = useState("Camping");
  return (
    <>
      <input
        aria-label="Name"
        value={name}
        onChange={(event) => {
          onChange?.();
          setName(event.target.value);
        }}
      />
      <output>{name}</output>
    </>
  );
}

function ModeField({ onChange }: { onChange: () => void }) {
  const [mode, setMode] = useState("car");
  return (
    <>
      <select
        aria-label="Mode"
        value={mode}
        onChange={(event) => {
          onChange();
          setMode(event.target.value);
        }}
      >
        <option value="car">Car</option>
        <option value="bike">Bike</option>
      </select>
      <output>{mode}</output>
    </>
  );
}

test("what was typed into a field before the page was ready reaches the component that holds the field", async () => {
  const page = fromServer(<NameField />);
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });
  field.value = "Lake Garda";

  await page.takeOver();
  expect(screen.getByRole("status")).toHaveProperty("textContent", "Lake Garda");
  // Typing on goes on from there, instead of from what the server sent.
  fireEvent.change(field, { target: { value: "Lake Garda north" } });
  expect(field.value).toBe("Lake Garda north");
  expect(screen.getByRole("status")).toHaveProperty("textContent", "Lake Garda north");
});

test("what was typed into a text area before the page was ready reaches its component", async () => {
  function Notes() {
    const [notes, setNotes] = useState("");
    return (
      <>
        <textarea aria-label="Notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
        <output>{notes}</output>
      </>
    );
  }
  const page = fromServer(<Notes />);
  screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value = "Bring the kayak";

  await page.takeOver();
  expect(screen.getByRole("status")).toHaveProperty("textContent", "Bring the kayak");
});

test("a select whose choice differs from the page's when it becomes ready shows the page's again, and nothing is changed", async () => {
  // Not typed by the user (a select cannot be used before the page is ready), but a choice the
  // browser restored from an earlier visit: it must never be saved as if the user made it.
  const changed = vi.fn();
  const page = fromServer(<ModeField onChange={changed} />);
  const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Mode" });
  select.value = "bike";

  await page.takeOver();
  expect(changed).not.toHaveBeenCalled();
  expect(select.value).toBe("car");
  expect(screen.getByRole("status")).toHaveProperty("textContent", "car");
});

test("a field nobody touched before the page was ready is left alone", async () => {
  const changed = vi.fn();
  const page = fromServer(<NameField onChange={changed} />);

  await page.takeOver();
  expect(changed).not.toHaveBeenCalled();
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe("Camping");
});
