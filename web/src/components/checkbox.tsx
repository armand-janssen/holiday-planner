"use client";

import { Checkbox as ChakraCheckbox } from "@chakra-ui/react";
import type { Ref } from "react";
import { usePageReady } from "./page-ready.tsx";

/**
 * A checkbox for the thing beside it, named by `label` for a screen reader; "indeterminate" when a
 * part of a group is selected. Its box is small, but the target is as large as a button (a thumb),
 * and makes its row no higher, like the row's actions (`ListRow`). With `inForm` it is a field of a form: its label is beside it
 * for everyone, and it cannot be used until React has taken over the page, as a select (see native-select.tsx).
 */
export function Checkbox({
  label,
  checked,
  onChange,
  ref,
  inForm = false,
}: {
  label: string;
  checked: boolean | "indeterminate";
  onChange: () => void;
  ref?: Ref<HTMLInputElement>;
  inForm?: boolean;
}) {
  const ready = usePageReady();
  return (
    <ChakraCheckbox.Root checked={checked} onCheckedChange={onChange} {...(inForm ? { minH: "9", alignSelf: "start", disabled: !ready } : { boxSize: "9", my: "-1.5", justifyContent: "center", flexShrink: "0" })}>
      <ChakraCheckbox.HiddenInput ref={ref} />
      {/* The edge of a field, which has 3:1 against every surface. */}
      <ChakraCheckbox.Control borderColor="border.control" />
      <ChakraCheckbox.Label srOnly={!inForm}>{label}</ChakraCheckbox.Label>
    </ChakraCheckbox.Root>
  );
}
