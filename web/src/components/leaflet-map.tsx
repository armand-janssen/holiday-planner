"use client";

import "leaflet/dist/leaflet.css";
import { Box, Text } from "@chakra-ui/react";
import { fromLatLon, isWebUrl, POI_ICONS, STAY_TYPES, toLatLon, type PoiIcon, type StayType } from "@holiday-planner/shared";
import L from "leaflet";
import NextLink from "next/link";
import { useEffect, useRef, useState } from "react";
import { MapContainer, Marker, Pane, Polygon, Polyline, Popup, TileLayer, ZoomControl, useMapEvent } from "react-leaflet";
import { actionIcons, poiIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { GoogleMapsLink } from "./google-maps-link.tsx";
import type { PlaceMapProps } from "./place-map.tsx";

// Leaflet's own marker images do not survive bundling, so the icons are drawn here. The map is
// light in both modes, so their colours are fixed ones of the theme.
const icon = (shape: string, color = "blue-600") =>
  L.divIcon({
    className: "",
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32],
    html: `<svg aria-hidden="true" viewBox="0 0 24 24" width="32" height="32" fill="var(--chakra-colors-${color})" fill-rule="evenodd" stroke="var(--chakra-colors-white)" stroke-width="1" stroke-linejoin="round">${shape}</svg>`,
  });
const poiIconId = (code: string) => `poi-icon-${code}`;
// The POI categories: a sign in a colour of its own with the category's icon of the lists on it, which the map draws once (`PoiIcons`).
const poiMarkers = Object.fromEntries(
  POI_ICONS.map((code) => [
    `poi-${code}`,
    icon(
      `<path d="M5 1h14a4 4 0 0 1 4 4v11a4 4 0 0 1-4 4h-4l-3 3.5L9 20H5a4 4 0 0 1-4-4V5a4 4 0 0 1 4-4z"/><use href="#${poiIconId(code)}" x="4" y="2.5" width="16" height="16" color="var(--chakra-colors-white)"/>`,
      "orange-700",
    ),
  ]),
) as Record<`poi-${PoiIcon}`, L.DivIcon>;
const ship = icon('<path d="M10.5 1.5h3V5H18v6.5l4 1.5-3 9H5l-3-9 4-1.5V5h4.5zM8.5 7.5v2.3l3.5-1.3 3.5 1.3V7.5z"/>', "cyan-800");
const stayShapes: Record<StayType, string> = {
  // A tent.
  camping: '<path d="M12 3 1.5 21h21zm0 8 3.5 10h-7z"/>',
  // A building with windows and a door.
  hotel: '<path d="M4 2h16v20h-6v-4h-4v4H4zm3 3v3h3V5zm7 0v3h3V5zm-7 6v3h3v-3zm7 0v3h3v-3z"/>',
  // A bed.
  bnb: '<path d="M2 5v15h2.5v-3h15v3H22v-7a3 3 0 0 0-3-3h-8v4.5H4.5V5zm5.75 8a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5z"/>',
  // A star.
  other: '<path d="m12 2 2.9 6.6 7.1.7-5.4 4.8 1.6 7-6.2-3.7-6.2 3.7 1.6-7L2 9.3l7.1-.7z"/>',
};
const stayMarkers = Object.fromEntries(STAY_TYPES.map((type) => [type, icon(stayShapes[type])])) as Record<StayType, L.DivIcon>;
// An option that is not chosen: the shape of its type, smaller, in a round white sign.
const optionMarkers = Object.fromEntries(
  STAY_TYPES.map((type) => [
    `option-${type}`,
    icon(
      `<circle cx="12" cy="12" r="10.75" fill="var(--chakra-colors-white)" stroke="var(--chakra-colors-blue-600)" stroke-width="2"/><g transform="translate(5.4 4.8) scale(0.55)" stroke="none">${stayShapes[type]}</g>`,
    ),
  ]),
) as Record<`option-${StayType}`, L.DivIcon>;
const icons: Record<PlaceMapProps["markers"][number]["kind"], L.DivIcon> = {
  // A house.
  home: icon('<path d="M12 2 2 11h3v11h5v-6h4v6h5V11h3z"/>'),
  // A pin.
  place: icon('<path d="M12 1.5a7 7 0 0 0-7 7C5 14 12 22.5 12 22.5S19 14 19 8.5a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z"/>'),
  // The harbours of a crossing. A ship.
  departure: ship,
  arrival: ship,
  ...stayMarkers,
  ...optionMarkers,
  ...poiMarkers,
};

/** The icons that the markers of POIs refer to: never shown here themselves. */
function PoiIcons({ markers }: Pick<PlaceMapProps, "markers">) {
  const kinds = new Set(markers.map(({ kind }) => kind));
  return (
    <Box display="none">
      {POI_ICONS.filter((code) => kinds.has(`poi-${code}`)).map((code) => {
        const Icon = poiIcons[code];
        return <Icon key={code} id={poiIconId(code)} />;
      })}
    </Box>
  );
}

// A line, and the selected one: heavier and opaque as well as another colour, so it stands out without
// telling colours apart. Fixed colours of the theme, like the icons: the map is light in both modes.
const lineStyle = { color: "var(--chakra-colors-blue-600)", weight: 4, opacity: 0.7 };
const selectedLineStyle = { color: "var(--chakra-colors-purple-700)", weight: 8, opacity: 1 };
// The route calculated on request: dots, so it is told from a leg (also a selected one it lies on) by more than its colour.
const routeLineStyle = { color: "var(--chakra-colors-red-600)", weight: 6, opacity: 1, dashArray: "1 10", lineCap: "round" as const };
// A crossing: dashes, thinner than a leg, so it is told from a leg and from a route's dots by more than its colour.
const crossingLineStyle = { color: "var(--chakra-colors-cyan-800)", weight: 3, opacity: 1, dashArray: "12 8", lineCap: "butt" as const };
// A reachability area: filled lightly, so the map stays readable under it.
const areaStyle = { color: "var(--chakra-colors-teal-600)", weight: 2, fillOpacity: 0.2 };

// Without markers: Europe.
const emptyView = { center: [50, 8] as [number, number], zoom: 4 };
// Close enough to see the streets of the town around a place. One marker alone is shown at this
// zoom, with its surroundings, not at the deepest zoom; so is a place found by search or coordinates.
const placeZoom = 13;

/**
 * Leaflet removes the tiles of a zoom level that was left by a timer, 250 ms after the new tiles
 * are there, and again on a frame in which a tile that had faded in already is seen. On a slow
 * device all new tiles can finish fading in on one late frame after that timer: nothing removes the
 * old tiles then, and they stay under the new ones (#68). So every tile that has faded in asks for
 * one more removal on the next frame, through the hook Leaflet calls for it (`_onOpaqueTile`): once
 * a frame, and not during a zoom animation, when Leaflet keeps the old tiles on purpose (`_noPrune`).
 * Leaflet's internals: a version without them leaves its own removal as it is.
 */
function pruneWhenOpaque(layer: L.TileLayer | null) {
  if (!layer) return;
  const grid = layer as unknown as { _onOpaqueTile?: () => void; _pruneTiles?: () => void; _noPrune?: boolean };
  let pending = false;
  grid._onOpaqueTile = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      if (!grid._noPrune) grid._pruneTiles?.();
    });
  };
}
const fitOptions = { maxZoom: placeZoom, padding: [32, 32] as [number, number] };

/** Room in the view for the popup of `first`, so opening it does not push `others` out of view: above it and on the side it is on. */
function popupRoom(first: L.LatLng, others: L.LatLngBounds): L.FitBoundsOptions {
  const [margin] = fitOptions.padding;
  const above = first.lat > others.getCenter().lat ? 190 : margin;
  const beside = 130;
  const west = first.lng < others.getCenter().lng;
  return { ...fitOptions, paddingTopLeft: [west ? beside : margin, above], paddingBottomRight: [west ? margin : beside, margin] };
}

function Clicks({ onClick }: { onClick: NonNullable<PlaceMapProps["onClick"]> }) {
  useMapEvent("click", (event) => {
    // Wrapped: a click on a second copy of the world is the same spot on earth.
    const { lat, lng } = event.latlng.wrap();
    onClick(fromLatLon([lat, lng]));
  });
  return null;
}

// Leaflet sets a marker's title once, so a marker with another name is another marker.
// The position keeps two places with the same name apart, and the page's address two
// stays at one place (the same campsite on the way out and on the way back), as the id does two options of a stay.
const markerKey = ({ kind, id, place, href }: PlaceMapProps["markers"][number]) => `${kind} ${place.lat} ${place.lon} ${place.name} ${href ?? id ?? ""}`;

/** The map itself. Only `PlaceMap` loads it, in the browser. */
export default function LeafletMap({ tileUrl, messages, markers, lines = [], route, crossings = [], area, wholeTrip, zoomInOnNew, holdView, onClick }: PlaceMapProps) {
  const [map, setMap] = useState<L.Map | null>(null);
  const points = markers.map(({ place }) => toLatLon(place));
  const pointsKey = JSON.stringify(points);

  // The spots that had a marker the last time this was looked at.
  const shown = useRef<string[]>([]);
  // Leaflet's markers by `markerKey`, for those chosen elsewhere on the page.
  const placed = useRef(new Map<string, L.Marker>());
  const chosen = markers.filter(({ selected }) => selected !== undefined);
  const choice = chosen[0]?.selected;
  // The choice that was shown last.
  const lastChoice = useRef<number>(undefined);
  const chosenKeys = JSON.stringify(chosen.map(markerKey));

  // A marker that appears out of sight is brought into view; a click on the map leaves the view
  // alone, and so does a marker dropped where the user dragged it: the markers that were there
  // already never move the map. With `zoomInOnNew` a new marker is zoomed in on, also in sight,
  // but the map never zooms out for it. While the view is held nothing moves, and what appeared
  // meanwhile is new once it is let go.
  useEffect(() => {
    if (!map || holdView) return;
    const points = JSON.parse(pointsKey) as [number, number][];
    const before = shown.current;
    shown.current = points.map(String);
    const added = points.filter((point) => !before.includes(String(point)));
    const outOfSight = added.some((point) => !map.getBounds().contains(point));
    if (zoomInOnNew && added[0]) {
      if (outOfSight || map.getZoom() < placeZoom) map.setView(added[0], Math.max(map.getZoom(), placeZoom), { animate: false });
    } else if (outOfSight) map.fitBounds(points, fitOptions);
  }, [map, pointsKey, zoomInOnNew, holdView]);

  // What the box's observer below reads when the box changes size: it is made once per map.
  const latest = useRef({ points, holdView });
  useEffect(() => {
    latest.current = { points, holdView };
  });

  // Leaflet measures its box once: when the layout makes the box higher or lower (the trip page's
  // map follows the window and the trip's edit form), it is told, so its view and "whole trip" use
  // the size that is shown.
  useEffect(() => {
    if (!map || typeof ResizeObserver === "undefined") return;
    // Without panning: what is in sight stays where it is on the screen (a message under the map
    // makes the box lower, and a marker must not jump for it). Only a place that was in sight and is
    // cut off now (the box made much lower: the trip's edit form opening beside it) moves the map, to
    // show again what was in sight, never zooming in for it; not while the view is held.
    const observer = new ResizeObserver(() => {
      const before = map.getBounds();
      map.invalidateSize({ pan: false });
      const after = map.getBounds();
      const inSight = latest.current.points.filter((point) => before.contains(point));
      if (!latest.current.holdView && inSight.some((point) => !after.contains(point))) map.fitBounds(inSight, { ...fitOptions, maxZoom: map.getZoom() });
    });
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);

  // Leaflet keeps popups in one stack with the tiles, under every control. Here they get a layer of their own above the
  // controls (and "whole trip"), moved along with the map.
  useEffect(() => {
    if (!map) return;
    const mapPane = map.getPane("mapPane")!;
    const popups = map.getPane("popupPane")!;
    const layer = L.DomUtil.create("div", "leaflet-pane leaflet-map-pane");
    layer.style.zIndex = "1002";
    // Right after the map's own panes: the keyboard still reaches a popup before the controls.
    mapPane.after(layer);
    layer.append(popups);
    const follow = () => L.DomUtil.setPosition(layer, L.DomUtil.getPosition(mapPane));
    follow();
    map.on("move", follow);
    return () => {
      map.off("move", follow);
      mapPane.append(popups);
      layer.remove();
    };
  }, [map]);

  // Leaflet measures a popup as it opens. When it grows after that (a POI's travel times arrive), it is measured
  // again, which also brings it whole into view.
  useEffect(() => {
    if (!map || typeof ResizeObserver === "undefined") return;
    let observer: ResizeObserver | undefined;
    const observe = ({ popup }: L.PopupEvent) => {
      observer?.disconnect();
      observer = new ResizeObserver(() => popup.update());
      observer.observe(popup.getElement()!);
    };
    map.on("popupopen", observe);
    return () => {
      map.off("popupopen", observe);
      observer?.disconnect();
    };
  }, [map]);

  // A marker chosen elsewhere is shown, close enough to see its streets, with its popup; of several
  // (a crossing's harbours) all are brought into view, with the popup of the first. On a phone
  // the map is above what it was chosen in, so the page scrolls to it (a map in sight stays).
  useEffect(() => {
    const chosen = (JSON.parse(chosenKeys) as string[]).flatMap((key) => placed.current.get(key) ?? []);
    const marker = chosen[0];
    // Once per choice: a chosen marker that is dropped somewhere else leaves the view alone.
    if (!map || !marker || choice === lastChoice.current) return;
    lastChoice.current = choice;
    const at = marker.getLatLng();
    if (chosen.length === 1) map.setView(at, Math.max(map.getZoom(), placeZoom), { animate: false });
    else {
      const all = L.latLngBounds(chosen.map((each) => each.getLatLng()));
      map.fitBounds(all, { ...popupRoom(at, all), animate: false });
    }
    marker.openPopup();
    map.getContainer().scrollIntoView({ block: "nearest" });
  }, [map, chosenKeys, choice]);

  // A new area is shown whole.
  useEffect(() => {
    if (map && area) map.fitBounds(area[0]!.map(toLatLon), fitOptions);
  }, [map, area]);

  return (
    <>
      <PoiIcons markers={markers} />
      <MapContainer
        ref={setMap}
        // Leaflet's own zoom control has English titles; the one below has the UI's language.
        zoomControl={false}
        {...(points.length > 0 ? { bounds: points, boundsOptions: fitOptions } : emptyView)}
      >
        <TileLayer
          ref={pruneWhenOpaque}
          url={tileUrl}
          attribution={`&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> ${messages.contributors}`}
        />
        <ZoomControl zoomInTitle={messages.zoomIn} zoomOutTitle={messages.zoomOut} />
        {onClick && <Clicks onClick={onClick} />}
        {/* From west to east, whichever way the boat goes: the way back over the way there would fill its gaps. */}
        {crossings.map((points, index) => (
          <Polyline key={index} positions={[...points].sort((one, other) => one.lon - other.lon || one.lat - other.lat).map(toLatLon)} pathOptions={crossingLineStyle} interactive={false} />
        ))}
        {/* Leaflet draws lines in the order they are added. The key makes a line whose selection
            changes a new line, and the selected one comes last: on top of the others. */}
        {[...lines.entries()]
          .sort(([, one], [, other]) => Number(one.selected) - Number(other.selected))
          .map(([index, { points, selected, onSelect }]) => (
            <Polyline
              key={`${index} ${selected}`}
              positions={points.map(toLatLon)}
              pathOptions={selected ? selectedLineStyle : lineStyle}
              eventHandlers={{ click: onSelect }}
            />
          ))}
        {/* A layer of its own under Leaflet's lines (400): the area never covers a line or a marker. */}
        <Pane name="area" style={{ zIndex: 350 }}>
          {area && <Polygon positions={area.map((ring) => ring.map(toLatLon))} pathOptions={areaStyle} interactive={false} />}
        </Pane>
        {/* A layer of its own, between Leaflet's lines (400) and markers (600): the route stays on top of every line, whenever that is drawn. */}
        <Pane name="route" style={{ zIndex: 450 }}>
          {route && <Polyline positions={route.map(toLatLon)} pathOptions={routeLineStyle} interactive={false} />}
        </Pane>
        {markers.map((marker) => ({ ...marker, key: markerKey(marker) })).map(({ key, kind, place, href, details, travelTimes, action, onMove }) => (
          <Marker
            key={key}
            ref={(placedMarker) => {
              if (!placedMarker) return;
              placed.current.set(key, placedMarker);
              return () => {
                placed.current.delete(key);
              };
            }}
            position={toLatLon(place)}
            icon={icons[kind]}
            title={place.name}
            draggable={!!onMove}
            eventHandlers={
              onMove && {
                dragend: (event) => {
                  const dragged = event.target as L.Marker;
                  // Wrapped: dropped on a second copy of the world is the same spot on earth.
                  const { lat, lng } = dragged.getLatLng().wrap();
                  // Never rejects: `onMove` answers false for whatever went wrong.
                  void onMove(fromLatLon([lat, lng])).then((saved) => {
                    if (!saved) dragged.setLatLng(toLatLon(place));
                  });
                },
              }
            }
          >
            {/* Its largest size follows the map's (place-map.tsx); long notes scroll inside it. */}
            <Popup>
              {href ? <NextLink href={href}>{place.name}</NextLink> : place.name}
              {details && (
                // Everything here is text: React never reads a name, notes or a url as HTML.
                <>
                  <Text as="span" display="block" color="fg.muted">
                    {details.label}
                  </Text>
                  {details.notes && (
                    <Text as="span" display="block" mt="1" whiteSpace="pre-wrap" overflowWrap="anywhere">
                      {details.notes}
                    </Text>
                  )}
                  {/* Only an address the API would accept becomes a link, whatever is stored. */}
                  {details.url && isWebUrl(details.url) && (
                    <Text as="span" display="block" mt="1" overflowWrap="anywhere">
                      <a href={details.url} target="_blank" rel="noopener noreferrer">
                        {details.url}
                      </a>
                    </Text>
                  )}
                </>
              )}
              {/* Not drawn on the map: only these numbers. */}
              {travelTimes}
              <GoogleMapsLink place={place} messages={messages} size="xs" display="flex" w="fit-content" mt="1" />
              {wholeTrip && (
                <Button size="xs" variant="outline" display="flex" mt="2" onClick={() => map?.fitBounds([toLatLon(place)], fitOptions)}>
                  {messages.zoomToPlace}
                </Button>
              )}
              {action && (
                <Box mt="2">
                  {action}
                </Box>
              )}
            </Popup>
          </Marker>
        ))}
      </MapContainer>
      {wholeTrip && points.length > 0 && (
        <ActionButton
          icon={actionIcons.wholeTrip}
          variant="outline"
          bg="bg"
          position="absolute"
          top="2"
          right="2"
          // Above Leaflet's own layers and controls, which go up to 1000.
          zIndex={1001}
          // Reached by keyboard it is seen, also where a popup (1002) covers it.
          _focusVisible={{ zIndex: 1003 }}
          onClick={() => map?.fitBounds(points, fitOptions)}
        >
          {messages.wholeTrip}
        </ActionButton>
      )}
    </>
  );
}
