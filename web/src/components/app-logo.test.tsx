import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { AppLogo } from "./app-logo.tsx";

test("two marks on one page, as on the login page, are not read out and each cut out their own picture", () => {
  const { container } = render(
    <>
      <AppLogo size={24} />
      <AppLogo size={64} />
    </>,
  );
  const marks = [...container.querySelectorAll("svg")];
  expect(marks.map((mark) => [mark.getAttribute("width"), mark.getAttribute("aria-hidden")])).toEqual([["24", "true"], ["64", "true"]]);
  const ids = marks.map((mark) => mark.querySelector("clipPath")!.id);
  expect(ids[0]).not.toBe(ids[1]);
  expect(marks.map((mark) => mark.querySelector("g")!.getAttribute("clip-path"))).toEqual(ids.map((id) => `url(#${id})`));
});
