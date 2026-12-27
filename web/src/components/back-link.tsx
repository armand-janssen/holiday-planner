import { Link } from "@chakra-ui/react";
import NextLink from "next/link";
import { actionIcons } from "../icons.ts";

/** The first thing on a page below the trip list (FR-80): the link to the page above it, named by that page (`children`), after an arrow that is decoration. */
export function BackLink({ href, children }: { href: string; children: string }) {
  return (
    // As high as a button, to tap on a phone; the space around its text is part of the page's own.
    <Link asChild alignSelf="start" py="1.5" my="-2" flexShrink="0" overflowWrap="anywhere" _icon={{ boxSize: "5", flexShrink: "0" }}>
      <NextLink href={href}>
        <actionIcons.back />
        {children}
      </NextLink>
    </Link>
  );
}
