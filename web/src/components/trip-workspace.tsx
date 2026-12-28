"use client";

import { Flex } from "@chakra-ui/react";
import { useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { tabIcons } from "../icons.ts";
import { tabAddress, tabFromAddress, type TripTab } from "../trip-tabs.ts";
import { PageStack } from "./layout.tsx";
import { Tabs } from "./tabs.tsx";

/**
 * The width up to which the five tabs do not fit next to each other with their icons in front: they need 460 px (28.75rem)
 * in Dutch, the longest language, and the rest is room for a wider font. A 1280 px screen gives them 493 px.
 */
const narrowTabs = "@container (max-width: 30rem)";
/** A tab in such a narrow list (a phone, a small laptop): its icon above its name, the tabs together as wide as the list. */
const narrowTab = { flexDirection: "column", gap: "0.5", flexGrow: "1", h: "auto", px: "1", py: "1.5" } as const;

/**
 * The trip's map with the rest of the trip in tabs, each with its icon and text: on a phone the map on top and the tabs under
 * it, on a wide screen (lg) the map on the left and the tabs on the right, filling the window's
 * height, each scrolling inside itself. The tab shown is the one in the page's address (`?tab=`),
 * also after the browser's Back and Forward; choosing a tab puts it there, so a reload and a link
 * open it again. The server renders the tab of the address, so the wrong one never flashes.
 * Every panel stays mounted when another tab is chosen: what was typed in a form or chosen in the
 * route tool is still there on coming back. A new `open` (another count) shows its tab at once.
 */
export function TripWorkspace({
  tripId,
  map,
  tabs,
  label,
  open,
}: {
  tripId: string;
  map: ReactNode;
  /** The tabs, in their order. A tab the visitor does not get is left out, not shown empty. */
  tabs: { value: TripTab; label: string; content: ReactNode }[];
  /** The name of the list of tabs, for a screen reader. */
  label: string;
  /** A tab to show, asked from outside the tabs, counted, so asking again shows it again. */
  open?: { tab: TripTab; count: number };
}) {
  // No search parameters outside Next's app router (a unit test of another part): the first tab.
  const inAddress = tabFromAddress(useSearchParams()?.get("tab") ?? undefined, tabs.map(({ value }) => value));
  const [shown, setShown] = useState(inAddress);
  // The address changed without a choice here (Back, Forward, a link to another tab): its tab is shown.
  const [lastInAddress, setLastInAddress] = useState(inAddress);
  if (lastInAddress !== inAddress) {
    setLastInAddress(inAddress);
    setShown(inAddress);
  }
  const [lastOpen, setLastOpen] = useState(open?.count);
  if (open && open.count !== lastOpen) {
    setLastOpen(open.count);
    setShown(open.tab);
  }

  return (
    <Flex direction={{ base: "column", lg: "row" }} gap="4" flex={{ lg: "1" }} minH={{ lg: "22rem" }}>
      <Flex direction="column" flex={{ lg: "3" }} minW="0" overflowY={{ lg: "auto" }}>
        {map}
      </Flex>
      <Tabs.Root
        value={shown}
        onValueChange={({ value }) => {
          setShown(value as TripTab);
          // Replaced, not pushed: going back leaves the trip, as it did before there were tabs. Safari refuses more than
          // 100 changes in a short time (a held arrow key): the tab is still shown, the address follows a next choice.
          try {
            window.history.replaceState(null, "", tabAddress(tripId, value as TripTab));
          } catch {
            // Refused: the address keeps the tab it had.
          }
        }}
        size="sm"
        display="flex"
        flexDirection="column"
        flex={{ lg: "2" }}
        minW="0"
        minH="0"
      >
        <Tabs.List aria-label={label} overflowX="auto" overflowY="hidden" flexShrink="0" containerType="inline-size">
          {tabs.map(({ value, label }) => {
            const Icon = tabIcons[value];
            return (
              // The focus ring inside the tab: the list's own scrolling would cut off one outside it.
              // Never narrower than its icon and name: the list scrolls when they do not fit.
              <Tabs.Trigger key={value} value={value} flexShrink="0" _focusVisible={{ outlineOffset: "-2px" }} _icon={{ boxSize: "4" }} css={{ [narrowTabs]: narrowTab }}>
                <Icon />
                {label}
              </Tabs.Trigger>
            );
          })}
        </Tabs.List>
        {tabs.map(({ value, content }) => (
          // Room around the cards for their shadow, which the panel's own scrolling would cut off.
          <Tabs.Content key={value} value={value} pt="3" px="1" pb="1" flex={{ lg: "1" }} minH="0" overflowY={{ lg: "auto" }}>
            {/* A tab's sections are cards under each other. */}
            <PageStack>{content}</PageStack>
          </Tabs.Content>
        ))}
      </Tabs.Root>
    </Flex>
  );
}
