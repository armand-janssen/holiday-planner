"use client";

import { Portal, Tooltip, type ButtonProps } from "@chakra-ui/react";
import type { LucideIcon } from "lucide-react";
import type { ComponentProps, ReactElement, RefAttributes } from "react";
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

/** An outline button without the theme's accent and fill, until it is pointed at: its edge and its icon in neutral colours. */
const quiet = { color: "fg.muted", borderColor: "border.control", bg: "transparent", _hover: { bg: "colorPalette.subtle", color: "colorPalette.fg" } } as const;

/**
 * A button with its icon. A `row` action (one that belongs to one item of a list or card) shows
 * the icon alone where the theme's action label style is `icon` (FR-74): named by its text,
 * unless it has a name of its own, and with that text as tooltip; it is then the button's height
 * square. `inList` for one in every row of a list: its icon alone in every theme, and in quiet
 * colours, so it draws less attention than the row's name (#211). Any other button shows its text in every theme, after the icon.
 */
export function ActionButton({ icon: Icon, row, inList, children, ...props }: Action & { row?: boolean; inList?: boolean } & Omit<ButtonProps, "children"> & RefAttributes<HTMLButtonElement>) {
  const iconOnly = (useActionLabels() === "icon" && row) || inList;
  if (!iconOnly)
    return (
      <Button {...props}>
        <Icon />
        {children}
      </Button>
    );
  return (
    <WithTooltip text={children}>
      <Button aria-label={children} {...props} {...(inList && { variant: "outline", ...quiet })} px="0">
        <Icon />
      </Button>
    </WithTooltip>
  );
}

/**
 * A row action that is a link (open in Google Maps): framed as a row's `ActionButton` (an outline
 * button, #116), its icon alone or with its text as the theme says. `inList` as for
 * `ActionButton`.
 */
export function ActionLink({
  icon: Icon,
  children,
  href,
  target,
  rel,
  "aria-label": label,
  inList,
  ...layout
}: Action & { inList?: boolean } & Pick<ComponentProps<"a">, "href" | "target" | "rel"> & Omit<ButtonProps, "children" | "asChild" | "variant">) {
  const iconOnly = useActionLabels() === "icon" || inList;
  // The link's own attributes on the link, its layout on the button it looks like, whose frame a caller does not change.
  const link = (
    <Button asChild {...layout} variant="outline" {...(inList && quiet)} {...(iconOnly && { px: "0" })}>
      <a href={href} target={target} rel={rel} aria-label={label ?? children}>
        <Icon />
        {!iconOnly && children}
      </a>
    </Button>
  );
  return iconOnly ? <WithTooltip text={children}>{link}</WithTooltip> : link;
}
