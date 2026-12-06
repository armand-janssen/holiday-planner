"use client";

import { Tabs as ChakraTabs, type TabsTriggerProps } from "@chakra-ui/react";
import { notReadyAnimation, usePageReady } from "./page-ready.tsx";

/**
 * Chakra's tab, which cannot be chosen until React has taken over the page, as a button (see
 * button.tsx): before that a tap would do nothing, and the tab would look as if it did not work.
 */
function Trigger(props: TabsTriggerProps) {
  const ready = usePageReady();
  return <ChakraTabs.Trigger {...props} {...(!ready && { disabled: true, animation: notReadyAnimation })} />;
}

/** Chakra's Tabs, with the tab above. */
export const Tabs = { ...ChakraTabs, Trigger };
