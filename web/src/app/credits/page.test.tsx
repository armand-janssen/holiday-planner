import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import en from "../../../../locales/en.json";
import { Provider } from "../../components/provider.tsx";
import Page from "./page.tsx";

vi.mock("../../request-locale.ts", () => ({ requestLocale: async () => "en" }));

afterEach(cleanup);

test("the credits page names each theme's photo with its photographer, its page on Pixabay and the licence", async () => {
  render(<Provider>{await Page()}</Provider>);
  expect(screen.getByRole("heading", { name: en.credits.title })).toBeTruthy();
  const rows = screen.getAllByRole("listitem");
  expect(rows.map((row) => row.querySelector("p")?.textContent)).toEqual(["Beach", "Forest", "Mountains", "Sunset", "Camping", "River", "Desert"]);
  const beach = within(rows[0]!).getByRole("link", { name: "Photo: moorpheus / Pixabay" });
  expect(beach.getAttribute("href")).toBe("https://pixabay.com/photos/beach-cliff-bay-sea-ocean-418742/");
  expect(within(rows[0]!).getByRole("link", { name: en.credits.licence }).getAttribute("href")).toBe("https://pixabay.com/service/license-summary/");
  // Every link goes to Pixabay only.
  for (const link of screen.getAllByRole("link")) expect(link.getAttribute("href")).toMatch(/^https:\/\/pixabay\.com\//);
});
