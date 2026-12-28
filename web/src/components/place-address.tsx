"use client";

import { Flex, Text } from "@chakra-ui/react";
import type { Messages } from "../messages.ts";
import { useCopy } from "../use-copy.tsx";
import { Button } from "./button.tsx";

/**
 * The address of a stay or POI, as text, with a button that copies it (for a car's navigation, say) and
 * says whether that worked. Among several, `of` is the name of the place, with which the button's accessible name ends. Nothing without an address.
 */
export function PlaceAddress({ address, of, messages: t }: { address: string | null; of?: string; messages: Pick<Messages["places"], "copyAddress" | "copyAddressOf" | "addressCopied" | "addressNotCopied"> }) {
  const { copy, status } = useCopy({ copied: t.addressCopied, notCopied: t.addressNotCopied });
  if (!address) return null;

  return (
    <Flex wrap="wrap" align="center" columnGap="3" rowGap="1">
      <Text overflowWrap="anywhere" minW="0">
        {address}
      </Text>
      <Button variant="outline" aria-label={of && t.copyAddressOf.replace("{name}", () => of)} onClick={() => copy(address)}>
        {t.copyAddress}
      </Button>
      {status}
    </Flex>
  );
}
