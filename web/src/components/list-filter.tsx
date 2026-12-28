"use client";

import { Box, Field, Flex, Input, InputGroup, Menu, Portal, Text } from "@chakra-ui/react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { actionIcons } from "../icons.ts";
import { FILTER_FROM, noFilters, NO_STAY, type Filters } from "../list-filter.ts";
import { Button } from "./button.tsx";
import { SelectField } from "./select-field.tsx";

/** How long nothing changes before a screen reader is told how many match. */
const QUIET_MS = 1000;

/**
 * Above a list of the trip's POIs or stays: a field to search it, a menu to choose one or more
 * `kinds` (categories, types of stay) and, with `stays`, a choice of one stay; and once there is
 * something to clear, how many match and the button that clears it all. Shows nothing for a short list.
 */
export function ListFilter({
  filters,
  onChange,
  kindLabel,
  kinds,
  stays,
  count,
  total,
  buttonRef,
  messages: t,
}: {
  filters: Filters;
  onChange: (filters: Filters) => void;
  kindLabel: string;
  /** The kinds that the list has, in their order. */
  kinds: { code: string; name: string; icon: LucideIcon }[];
  /** The stays to choose from, by id, with the names of all choices. */
  stays?: { label: string; ids: string[]; names: Record<string, string> };
  /** How many of the `total` match. */
  count: number;
  total: number;
  /** The button of the menu: a keyboard goes on from there when what it was on is gone. */
  buttonRef: RefObject<HTMLButtonElement | null>;
  messages: { search: string; matching: string; clearFilters: string };
}) {
  const inUse = filters.search !== "" || filters.kinds.length > 0 || filters.stay !== "";
  const matching = inUse ? t.matching.replace("{count}", String(count)).replace("{total}", String(total)) : "";
  const [announced, setAnnounced] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAnnounced(matching), QUIET_MS);
    return () => clearTimeout(timer);
  }, [matching]);
  if (total < FILTER_FROM) return null;
  return (
    <Flex wrap="wrap" align="center" gap="2" alignSelf="stretch" data-list-filter="">
      {/* With a choice of stay on a line of its own: how wide the menu's button is, with its count, then moves nothing. */}
      <Field.Root flex={stays ? "1 1 100%" : "1 1 12rem"} w="auto" minW="0">
        <Field.Label srOnly>{t.search}</Field.Label>
        <InputGroup startElement={<actionIcons.search size="1em" />}>
          <Input value={filters.search} placeholder={t.search} maxLength={200} autoComplete="off" onChange={(event) => onChange({ ...filters, search: event.target.value })} />
        </InputGroup>
      </Field.Root>
      <Menu.Root closeOnSelect={false} lazyMount unmountOnExit>
        <Menu.Trigger asChild>
          <Button ref={buttonRef} variant="outline" h="10">
            {filters.kinds.length > 0 ? `${kindLabel} (${filters.kinds.length})` : kindLabel}
            <actionIcons.choose />
          </Button>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner>
            <Menu.Content>
              {kinds.map(({ code, name, icon: Icon }) => (
                <Menu.CheckboxItem
                  key={code}
                  value={code}
                  minH="9"
                  _icon={{ boxSize: "4" }}
                  checked={filters.kinds.includes(code)}
                  onCheckedChange={(on) => onChange({ ...filters, kinds: on ? [...filters.kinds, code] : filters.kinds.filter((kind) => kind !== code) })}
                >
                  <Menu.ItemIndicator />
                  <Icon />
                  {name}
                </Menu.CheckboxItem>
              ))}
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
      {stays && (
        // The longest name does not decide its width.
        <Box flex="1 1 8rem" minW="0">
          <SelectField labelHidden label={stays.label} value={filters.stay} options={["", ...stays.ids, NO_STAY]} names={stays.names} onChange={(stay) => onChange({ ...filters, stay })} />
        </Box>
      )}
      {inUse && (
        <Flex w="full" wrap="wrap" align="center" columnGap="3">
          {/* Read out by the status below. */}
          <Text aria-hidden textStyle="sm" fontWeight="bold">
            {matching}
          </Text>
          <Button
            variant="ghost"
            onClick={() => {
              onChange(noFilters);
              // This button is gone then. Not the search field: on a phone that opens the keyboard.
              buttonRef.current?.focus({ preventScroll: true });
            }}
          >
            <actionIcons.close />
            {t.clearFilters}
          </Button>
        </Flex>
      )}
      <Text role="status" srOnly>
        {announced}
      </Text>
    </Flex>
  );
}
