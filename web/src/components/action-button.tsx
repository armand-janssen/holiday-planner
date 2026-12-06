"use client";

import { Portal, Tooltip, type ButtonProps } from "@chakra-ui/react";
import type { LucideIcon } from "lucide-react";
import type { ComponentProps, ReactElement } from "react";
import { Button } from "./button.tsx";
import { useActionLabels } from "./provider.tsx";

/** The text of an icon alone, on hover and on keyboard focus. */
function WithTooltip({ text, children }: { text: string; children: ReactElement }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Portal>
        <Tooltip.Positioner>
          <Tooltip.Content>{text}</Tooltip.Content>
        </Tooltip.Positioner>
      </Portal>
    </Tooltip.Root>
  );
}

type Action = {
  icon: LucideIcon;
  /** The action's text: shown, or with the icon alone its name and tooltip. */
  children: string;
};

/**
 * A button with its icon. A `row` action (one that belongs to one item of a list or card) shows
 * the icon alone where the theme's action label style is `icon` (FR-74): named by its text,
 * unless it has a name of its own, and with that text as tooltip; it is then the button's height
 * square. Any other button shows its text in every theme, after the icon.
 */
export function ActionButton({ icon: Icon, row, children, ...props }: Action & { row?: boolean } & Omit<ButtonProps, "children">) {
  const iconOnly = useActionLabels() === "icon" && row;
  if (!iconOnly)
    return (
      <Button {...props}>
        <Icon />
        {children}
      </Button>
    );
  return (
    <WithTooltip text={children}>
      <Button aria-label={children} {...props} px="0">
        <Icon />
      </Button>
    </WithTooltip>
  );
}

/**
 * A row action that is a link (open in Google Maps): framed as a row's `ActionButton` (an outline
 * button, #116), its icon alone or with its text as the theme says.
 */
export function ActionLink({
  icon: Icon,
  children,
  href,
  target,
  rel,
  "aria-label": label,
  ...layout
}: Action & Pick<ComponentProps<"a">, "href" | "target" | "rel"> & Omit<ButtonProps, "children" | "asChild" | "variant">) {
  const iconOnly = useActionLabels() === "icon";
  // The link's own attributes on the link, its layout on the button it looks like, whose frame a caller does not change.
  const link = (
    <Button asChild {...layout} variant="outline" {...(iconOnly && { px: "0" })}>
      <a href={href} target={target} rel={rel} aria-label={label ?? children}>
        <Icon />
        {!iconOnly && children}
      </a>
    </Button>
  );
  return iconOnly ? <WithTooltip text={children}>{link}</WithTooltip> : link;
}
