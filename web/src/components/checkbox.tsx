"use client";

import { Checkbox as ChakraCheckbox } from "@chakra-ui/react";
import type { Ref } from "react";

/**
 * A checkbox for the thing beside it, named by `label` for a screen reader; "indeterminate" when a
 * part of a group is selected. Its box is small, but the target is as large as a button (a thumb),
 * and makes its row no higher, like the row's actions (`ListRow`).
 */
export function Checkbox({ label, checked, onChange, ref }: { label: string; checked: boolean | "indeterminate"; onChange: () => void; ref?: Ref<HTMLInputElement> }) {
  return (
    <ChakraCheckbox.Root checked={checked} onCheckedChange={onChange} boxSize="9" my="-1.5" justifyContent="center" flexShrink="0">
      <ChakraCheckbox.HiddenInput ref={ref} />
      {/* The edge of a field, which has 3:1 against every surface. */}
      <ChakraCheckbox.Control borderColor="border.control" />
      <ChakraCheckbox.Label srOnly>{label}</ChakraCheckbox.Label>
    </ChakraCheckbox.Root>
  );
}
