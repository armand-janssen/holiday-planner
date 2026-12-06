"use client";

import { useEffect, useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * False on the server and while React takes over the server's HTML; true from then on, and in a
 * component that is made later. Until then a control is the browser's own, not the app's.
 */
export const usePageReady = () => useSyncExternalStore(never, () => true, () => false);

/**
 * For a control that waits for the page: it keeps its normal look for this moment (the
 * `pageNotReady` keyframes in provider.tsx), and only then shows Chakra's disabled look. On a
 * normal connection the page is ready before anyone notices.
 */
export const notReadyAnimation = "pageNotReady 0.5s step-end";

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/**
 * What a user typed before React took over the page is in the fields, but not yet in the
 * components that hold their value: React keeps the text on the screen and would replace it with
 * the component's own value at the next change. So each text field that differs from what the
 * server sent gets the change event the user's typing would have given it.
 * A select is not usable before then (see native-select.tsx); a choice in it that differs anyway
 * came from the browser (a restored earlier visit), never from the user, and some selects save at
 * once on a change. So a select only gets back the choice React rendered, without an event.
 */
function handOver() {
  for (const field of document.querySelectorAll<Field>("input, textarea, select")) {
    if (field instanceof HTMLSelectElement) {
      // The server marked the option React rendered as chosen; with none marked, that is the first.
      const rendered = [...field.options].find((option) => option.defaultSelected) ?? field.options[0];
      if (rendered) rendered.selected = true;
    } else if (field.value !== field.defaultValue) {
      const typed = field.value;
      // React only reports a change from the value it last saw: let it see the server's value,
      // then put the typed one back past it, the way the browser does when someone types.
      field.value = field.defaultValue;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, typed);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
}

/** In the root layout: runs once, when React has taken over the page. Shows nothing. */
export function PageReady() {
  useEffect(handOver, []);
  return null;
}
