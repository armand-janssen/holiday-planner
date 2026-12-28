"use client";

import { Text } from "@chakra-ui/react";
import { useState } from "react";

/**
 * Copies a text to the clipboard. `status` is the line that says whether that worked (`copied` or
 * `notCopied`): show it from the start, so a screen reader announces its text when it appears.
 */
export function useCopy({ copied, notCopied }: { copied: string; notCopied: string }) {
  const [outcome, setOutcome] = useState<"copied" | "notCopied" | null>(null);

  async function copy(text: string) {
    // Emptied first, so a second copy is announced too.
    setOutcome(null);
    try {
      await navigator.clipboard.writeText(text);
      setOutcome("copied");
    } catch {
      // Refused, or no clipboard here (a page served without HTTPS has none): the text is there to select.
      setOutcome("notCopied");
    }
  }

  const status = (
    <Text role="status" color={outcome === "notCopied" ? "fg.error" : undefined}>
      {outcome && { copied, notCopied }[outcome]}
    </Text>
  );

  return { copy, clear: () => setOutcome(null), status };
}
