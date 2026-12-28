"use client";

import { Box } from "@chakra-ui/react";
import type { Coordinates, MappedPlace, Place, PoiIcon, StayType } from "@holiday-planner/shared";
import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import type { Messages } from "../messages.ts";

export type PlaceMapProps = {
  /** The tile server's address, with {z}, {x} and {y}. */
  tileUrl: string;
  messages: Messages["map"];
  /** What the map shows. Each kind has its own icon, the two harbours of a crossing (`departure`, `arrival`) the same ship, an option of a stay that is not chosen, and a stay without dates on the trip's map, (`option-…`) its type's in a round sign. With `href`, the marker's popup links to that page. */
  markers: {
    kind: "home" | "place" | "departure" | "arrival" | StayType | `option-${StayType}` | `poi-${PoiIcon}`;
    /** Tells it apart from another marker of the same kind and name at the same place. */
    id?: string;
    place: Place & Partial<MappedPlace>;
    href?: string;
    /** What the popup shows under the name: a POI's category in the UI's language, its notes and its url; a harbour's date and time; that a stay has no dates. */
    details?: { label: string; notes: string | null; url: string | null };
    /** The travel times a POI's popup shows under its details. Only made while the popup is open. */
    travelTimes?: ReactNode;
    /** What the popup offers to do, last in it. */
    action?: ReactNode;
    /**
     * Makes the marker draggable. Called with the spot it was dropped at; when the answer is
     * false the marker goes back to where it was.
     */
    onMove?: (spot: Coordinates) => Promise<boolean>;
    /**
     * Chosen elsewhere on the page (the timeline's "show on map"): the map zooms to the marker, opens
     * its popup and is scrolled into view. A new number chooses it again. Several markers chosen
     * together (a crossing's harbours) are all brought into view, with the popup of the first.
     */
    selected?: number;
  }[];
  /** Lines on the map: the routes of the trip's legs. Clicking one selects it; a selected line is drawn heavier, on top of the others. */
  lines?: { points: Coordinates[]; selected: boolean; onSelect: () => void }[];
  /** The route calculated on request: a dotted line on top of `lines`, in a colour of its own. It cannot be selected. */
  route?: Coordinates[];
  /** The trip's crossings: a straight dashed line from harbour to harbour. It cannot be selected. */
  crossings?: Coordinates[][];
  /** A reachability area: a filled shape under the lines and markers, its outline first, then its holes. The map shows all of it when it comes. */
  area?: Coordinates[][];
  /**
   * Adds the "whole trip" control, which brings every marker into view, and to every marker's
   * popup the control that zooms to that one place. Only where the markers are the trip.
   */
  wholeTrip?: boolean;
  /**
   * For a map with one marker, the place being picked: a marker that appears is zoomed in on, also
   * when it is in sight (a place found by search or typed coordinates). Without it a new marker is
   * only brought into view when it is out of sight.
   */
  zoomInOnNew?: boolean;
  /** The view stays where it is, whatever markers appear, until this is false again (coordinates still being typed). */
  holdView?: boolean;
  /** Called with the spot the user clicked. */
  onClick?: (spot: Coordinates) => void;
  /** On a wide screen the map takes the height its column leaves (the trip's page), not a height of its own. */
  fill?: boolean;
  /** On a wide screen a lower map, so what the page has under it starts on the first screen (a stay's page). Ignored with `fill`. */
  low?: boolean;
};

// Leaflet needs the browser's window, so the map is never rendered on the server.
const LeafletMap = dynamic(() => import("./leaflet-map.tsx"), { ssr: false });

// The tiles stay as they are in both modes; what Leaflet draws on top of them follows the mode.
// Each selector is one class longer than Leaflet's own, so it wins whatever the order of the stylesheets.
const onTheMap = {
  "& .leaflet-container": { h: "full", font: "inherit" },
  "& .leaflet-container .leaflet-bar a, & .leaflet-container .leaflet-popup-content-wrapper, & .leaflet-container .leaflet-popup-tip, & .leaflet-container .leaflet-control-attribution":
    { bg: "bg", color: "fg" },
  "& .leaflet-container .leaflet-bar a": { borderColor: "border" },
  // The zoom buttons in the theme's small corners (in the default theme 4 px, as Leaflet's own).
  "& .leaflet-container .leaflet-bar": { rounded: "l1" },
  "& .leaflet-container .leaflet-bar a:first-of-type": { roundedTop: "l1" },
  "& .leaflet-container .leaflet-bar a:last-of-type": { roundedBottom: "l1" },
  "& .leaflet-container .leaflet-bar a:hover, & .leaflet-container .leaflet-bar a:focus": { bg: "bg.muted" },
  "& .leaflet-container .leaflet-bar a.leaflet-disabled": { bg: "bg.muted", color: "fg.subtle" },
  "& .leaflet-container .leaflet-control-attribution a": { color: "fg", textDecoration: "underline" },
  // A popup fits on the map: beside it 5 px and its own margins, above and under it also its marker and the attribution (two
  // lines on a small phone). A name without spaces breaks, and what is too long scrolls.
  "& .leaflet-container .leaflet-popup-content": {
    maxW: "calc(100cqw - 56px)",
    maxH: "min(220px, 100cqh - 126px)",
    overflowY: "auto",
    overflowWrap: "anywhere",
  },
  // The popups' own layer (leaflet-map.tsx) moves with Leaflet's zoom animation, as its panes do.
  "& .leaflet-zoom-anim + .leaflet-map-pane .leaflet-popup": { transition: "transform 0.25s cubic-bezier(0, 0, 0.25, 1)" },
  // Reached by keyboard the zoom buttons are seen, also where a popup covers them.
  "& .leaflet-container .leaflet-top:has(:focus-visible)": { zIndex: 1003 },
  "& .leaflet-container a.leaflet-popup-close-button": { color: "fg.muted" },
  "& .leaflet-container .leaflet-popup-content a": { color: "fg", textDecoration: "underline" },
  // A link framed as a button (open in Google Maps, #116) keeps the button's text: Leaflet's own link colour, not this
  // rule alone, would win over the button recipe, so excluding it from the rule above is not enough.
  "& .leaflet-container .leaflet-popup-content a.chakra-button": { color: "colorPalette.fg", textDecoration: "none" },
};

/**
 * The map: OpenStreetMap tiles with the given markers. A marker shows its place's name when
 * clicked, as a link when the place has a page of its own, and a POI's details with it.
 */
export function PlaceMap(props: PlaceMapProps) {
  return (
    <Box
      role="region"
      aria-label={props.messages.label}
      // Its own stacking order, so Leaflet's layers never cover what the page puts on top (a menu, a dialog).
      position="relative"
      zIndex="0"
      h={{ base: "20rem", md: "28rem", lg: props.fill ? "auto" : props.low ? "21rem" : undefined }}
      flex={props.fill ? { lg: "1" } : undefined}
      minH={props.fill ? { lg: "16rem" } : undefined}
      borderWidth="1px"
      // The theme's corners for a surface (themes.ts), as a card has.
      rounded="l3"
      overflow="hidden"
      // What a popup's largest size is measured by.
      containerType="size"
      css={onTheMap}
    >
      <LeafletMap {...props} />
    </Box>
  );
}
