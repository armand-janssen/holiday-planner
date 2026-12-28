"use client";

import { Button as ChakraButton, type ButtonProps } from "@chakra-ui/react";
import type { RefAttributes } from "react";
import { notReadyAnimation, usePageReady } from "./page-ready.tsx";

/**
 * Chakra's button, which cannot be pressed until React has taken over the page. Until then a
 * press would be the browser's own: a form submitted that way reloads the page and loses what was
 * typed, and any other button does nothing. A disabled button tells a screen reader so, and the
 * browser does not submit its form with Enter either.
 * The disabled look comes only after a moment (see `notReadyAnimation`).
 * A link shown as a button (`asChild`) needs no JavaScript and is never held back.
 */
// One size for every button of the app, so the buttons of a screen match: the compact size of
// the design pass (#68). Still 36 px high, a large enough target for a finger.
export function Button({ disabled, asChild, size = "sm", ...props }: ButtonProps & RefAttributes<HTMLButtonElement>) {
  const ready = usePageReady();
  const waiting = !ready && !asChild;
  return (
    <ChakraButton
      {...props}
      asChild={asChild}
      size={size}
      disabled={disabled || waiting}
      animation={waiting ? notReadyAnimation : props.animation}
    />
  );
}
