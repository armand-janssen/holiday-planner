import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { BackLink } from "./back-link.tsx";
import { Provider } from "./provider.tsx";

afterEach(cleanup);

test("the way back is a link to a fixed page, named by that page alone: its arrow is not read out", () => {
  render(
    <Provider>
      <BackLink href="/trips/7?tab=stays">Zomer</BackLink>
    </Provider>,
  );
  const link = screen.getByRole("link", { name: "Zomer" });
  expect(link.getAttribute("href")).toBe("/trips/7?tab=stays");
  expect(link.querySelector("svg.lucide-arrow-left")?.getAttribute("aria-hidden")).toBe("true");
});
