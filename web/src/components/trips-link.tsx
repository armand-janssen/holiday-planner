"use client";

import { Link } from "@chakra-ui/react";
import NextLink from "next/link";
import { usePathname } from "next/navigation";
import { homeIcon } from "../icons.ts";

/** The way to the trip list, first in the header's menu (FR-80). In the browser, because the header stays as it is from page to page. */
export function TripsLink({ label }: { label: string }) {
  const HomeIcon = homeIcon;
  return (
    <Link asChild _icon={{ boxSize: "4" }} _currentPage={{ textDecoration: "underline" }}>
      <NextLink href="/" aria-current={usePathname() === "/" ? "page" : undefined}>
        <HomeIcon />
        {label}
      </NextLink>
    </Link>
  );
}
