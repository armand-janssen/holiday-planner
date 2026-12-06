"use client";

import { NativeSelect as ChakraNativeSelect, type NativeSelectFieldProps } from "@chakra-ui/react";
import { notReadyAnimation, usePageReady } from "./page-ready.tsx";

/**
 * Chakra's select field, which cannot be used until React has taken over the page, as a button
 * (see button.tsx). A choice made before that, or one the browser brings back from an earlier
 * visit, would be on the screen but not in the app, so the browser is not to bring one back either.
 */
function Field(props: NativeSelectFieldProps) {
  const ready = usePageReady();
  // Only while waiting: an own `disabled` key would hide the disabled of a surrounding Field.Root.
  return <ChakraNativeSelect.Field autoComplete="off" {...props} {...(!ready && { disabled: true, animation: notReadyAnimation })} />;
}

/** Chakra's NativeSelect, with the field above. */
export const NativeSelect = { ...ChakraNativeSelect, Field };
