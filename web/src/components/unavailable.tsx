"use client";

import { Text } from "@chakra-ui/react";
import type { Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { Button } from "./button.tsx";
import { PageStack, PageTitle } from "./layout.tsx";

/**
 * Instead of a page when the API is busy or down: it could not say who the visitor is (not logged
 * out), or did not give the page's data in time (see `Refused`). Trying again loads the address in
 * the address bar afresh, which the proxy and the pages keep when they show this instead.
 */
export function Unavailable({ messages }: { messages: Messages["unavailable"] }) {
  return (
    <PageStack align="start">
      <PageTitle>{messages.title}</PageTitle>
      <Text role="alert">{messages.text}</Text>
      <Button onClick={() => loadPage(window.location.href)}>{messages.retry}</Button>
    </PageStack>
  );
}
