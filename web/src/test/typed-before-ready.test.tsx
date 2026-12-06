import { afterEach, expect, test } from "vitest";
import { clearTypedBeforeReady, typedBeforeReady } from "./typed-before-ready.tsx";

afterEach(clearTypedBeforeReady);

test("a page whose filling fails is still taken away", async () => {
  await expect(typedBeforeReady(<input aria-label="Name" />, { Other: "x" })).rejects.toThrow();
  clearTypedBeforeReady();
  expect(document.body.innerHTML).toBe("");
});

test("a later page replaces an earlier one", async () => {
  await typedBeforeReady(<input aria-label="Name" />, { Name: "first" });
  await typedBeforeReady(<input aria-label="Name" />, { Name: "second" });
  expect([...document.querySelectorAll("input")].map((input) => input.value)).toEqual(["second"]);
});
