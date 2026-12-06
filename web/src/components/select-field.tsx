"use client";

import { Field } from "@chakra-ui/react";
import { NativeSelect } from "./native-select.tsx";

/** A labelled choice out of a fixed list of codes, each shown by its name. Never wider than the page. */
export function SelectField<T extends string>({
  label,
  value,
  options,
  names,
  onChange,
  disabled,
  labelHidden,
}: {
  label: string;
  value: T;
  options: readonly T[];
  names: Record<T, string>;
  onChange: (value: T) => void;
  disabled?: boolean;
  /** The label for a screen reader only: where the field's row already says what it is about. */
  labelHidden?: boolean;
}) {
  return (
    <Field.Root w="auto" maxW="full" disabled={disabled}>
      <Field.Label srOnly={labelHidden}>{label}</Field.Label>
      <NativeSelect.Root>
        <NativeSelect.Field value={value} onChange={(event) => onChange(event.target.value as T)}>
          {options.map((code) => (
            <option key={code} value={code}>
              {names[code]}
            </option>
          ))}
        </NativeSelect.Field>
        <NativeSelect.Indicator />
      </NativeSelect.Root>
    </Field.Root>
  );
}
