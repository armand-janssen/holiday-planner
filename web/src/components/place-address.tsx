"use client";

import { Flex, Text } from "@chakra-ui/react";
import { useState } from "react";
import type { Messages } from "../messages.ts";
import { Button } from "./button.tsx";

/**
 * The address of a stay or POI, as text, with a button that copies it (for a car's navigation, say) and
 * says whether that worked. Nothing without an address.
 */
export function PlaceAddress({ address, messages: t }: { address: string | null; messages: Pick<Messages["places"], "copyAddress" | "addressCopied" | "addressNotCopied"> }) {
  const [outcome, setOutcome] = useState<"addressCopied" | "addressNotCopied" | null>(null);
  if (!address) return null;

  async function copy(text: string) {
    // Emptied first, so a second copy is announced too.
    setOutcome(null);
    try {
      await navigator.clipboard.writeText(text);
      setOutcome("addressCopied");
    } catch {
      // Refused, or no clipboard here (a page served without HTTPS has none): the address is there to select.
      setOutcome("addressNotCopied");
    }
  }

  return (
    <Flex wrap="wrap" align="center" columnGap="3" rowGap="1">
      <Text overflowWrap="anywhere" minW="0">
        {address}
      </Text>
      <Button variant="outline" onClick={() => copy(address)}>
        {t.copyAddress}
      </Button>
      {/* Always there, so a screen reader announces the text when it appears. */}
      <Text role="status" color={outcome === "addressNotCopied" ? "fg.error" : undefined}>
        {outcome && t[outcome]}
      </Text>
    </Flex>
  );
}
