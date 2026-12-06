"use client";

import { Field, Flex, Input, Text } from "@chakra-ui/react";
import {
  coordinatesName,
  parseCoordinates,
  type ApiError,
  type Coordinates,
  type FoundPlace,
  type OsmRef,
  type Place,
  type PoiSource,
} from "@holiday-planner/shared";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Locale, Messages } from "../messages.ts";
import { Button } from "./button.tsx";
import { PlaceMap } from "./place-map.tsx";
import { CompactList, FormRow, FormStack, ListRow, PageStack } from "./layout.tsx";

// How long the search waits after the last key (NFR-06: at least 300 ms), and the shortest term it searches for.
// Typed coordinates move the map after the same pause.
const SEARCH_DELAY_MS = 300;
const MIN_SEARCH_LENGTH = 2;

/**
 * Picks a place: a search result, a click on the map or typed coordinates give the location.
 * The place is named by the search result or, after a click, by the address there; without
 * either by its coordinates, and always by the name the user types here. A name it was saved
 * with belongs to the saved location and goes when the location changes. `onPick` gets the name,
 * latitude and longitude, the OpenStreetMap object of a search result (gone when
 * the location moves elsewhere), and how the location was chosen; saving them is up to whoever asked
 * for the place.
 */
export function PlacePicker({
  tileUrl,
  messages,
  locale,
  initial,
  busy,
  error,
  onPick,
  onCancel,
  children,
}: {
  tileUrl: string;
  messages: Pick<Messages, "places" | "map" | "errors">;
  /** The language of the UI, in which search results are asked for. */
  locale: Locale;
  /** The place to start from, when one is being changed. */
  initial?: Place & { osm?: OsmRef | null };
  /** The picked place is being saved. */
  busy?: boolean;
  /** Why the picked place could not be saved. */
  error?: string | null;
  /** `source` is the last way the location was chosen here; undefined when it was left as it was. */
  onPick: (place: Place & { osm?: OsmRef }, source?: PoiSource) => void;
  onCancel: () => void;
  /** More fields of what the place is picked for (a stay's type and dates), saved with the same button. */
  children?: ReactNode;
}) {
  const t = messages.places;
  // The coordinates field is the location: a click on the map writes it there.
  const [text, setText] = useState(initial ? coordinatesName(initial) : "");
  // Undefined until the user types a name here. Only that name stays whatever happens to the location.
  const [typedName, setTypedName] = useState<string>();
  // The name that belongs to the location: the one the place was saved with, the chosen search
  // result's, or the address at the clicked spot. Gone when the location changes.
  const [suggestedName, setSuggestedName] = useState(initial?.name);
  // The OpenStreetMap object the location is: the saved one's or the chosen search result's. Null after any other move.
  const [osm, setOsm] = useState(initial?.osm ?? null);
  const [source, setSource] = useState<PoiSource>();
  const [refused, setRefused] = useState(false);
  // Coordinates are being typed: the map holds its view until the typing pauses, not jumping to every half number.
  const [typing, setTyping] = useState(false);
  const [query, setQuery] = useState("");
  // Null until the search term of now has its answer.
  // The places found, or the code of why there are none. Null until the search term of now has its answer.
  const [found, setFound] = useState<FoundPlace[] | string | null>(null);
  // The address lookup of the last click, so an answer for an earlier spot is never used.
  const lookup = useRef<AbortController | null>(null);
  const spot = parseCoordinates(text);
  const name = typedName ?? suggestedName ?? (spot ? coordinatesName(spot) : "");

  // Searches once the term has stood still. Every change of the term drops the search before it.
  useEffect(() => {
    const term = query.trim();
    if (term.length < MIN_SEARCH_LENGTH) return;
    const search = new AbortController();
    const timer = setTimeout(async () => {
      // Without an answer, or with one that cannot be read: search is unavailable.
      let answer: FoundPlace[] | string = "geocoding_unavailable";
      try {
        const response = await fetch(`/api/geocode/search?${new URLSearchParams({ q: term, lang: locale })}`, {
          signal: search.signal,
        });
        const body: unknown = await response.json();
        if (response.ok && Array.isArray(body)) answer = body as FoundPlace[];
        // A refusal says why (the session ended, say), which is not the same as "unavailable".
        else if (!response.ok && typeof (body as ApiError | null)?.code === "string") answer = (body as ApiError).code;
      } catch {
        // As set above.
      }
      if (!search.signal.aborted) setFound(answer);
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      search.abort();
    };
  }, [query, locale]);

  // Every key starts the pause again.
  useEffect(() => {
    if (!typing) return;
    const timer = setTimeout(() => setTyping(false), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typing, text]);

  function locate(value: string, chosenBy: PoiSource) {
    lookup.current?.abort();
    setText(value);
    setSource(chosenBy);
    setTyping(chosenBy === "coordinates");
    // Back on the spot the place was saved at (an edit that was undone), its saved name is back too.
    const moved = parseCoordinates(value);
    const saved = initial && parseCoordinates(coordinatesName(initial));
    const back = moved && saved && moved.lat === saved.lat && moved.lon === saved.lon;
    setSuggestedName(back ? initial.name : undefined);
    setOsm(back ? (initial.osm ?? null) : null);
    setRefused(false);
  }

  function choose(place: FoundPlace) {
    locate(coordinatesName(place), "search");
    setTypedName(undefined);
    setSuggestedName(place.name);
    setOsm(place.osm ?? null);
    setQuery("");
    setFound(null);
  }

  /** The clicked spot becomes the location; its address is looked up as a name unless the user typed one. */
  async function click(clicked: Coordinates) {
    locate(coordinatesName(clicked), "map-click");
    if (typedName !== undefined) return;
    const asked = (lookup.current = new AbortController());
    try {
      const response = await fetch(
        `/api/geocode/reverse?${new URLSearchParams({ lat: clicked.lat.toFixed(5), lon: clicked.lon.toFixed(5), lang: locale })}`,
        { signal: asked.signal },
      );
      const suggested = ((await response.json()) as { name?: unknown }).name;
      if (!asked.signal.aborted && typeof suggested === "string" && suggested.trim()) setSuggestedName(suggested);
    } catch {
      // Without an address the place keeps its coordinates as its name: that is not an error.
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!spot) return setRefused(true);
    onPick({ name: name.trim() || coordinatesName(spot), ...spot, ...(osm && { osm }) }, source);
  }

  return (
    // The forms built on the picker never use the browser's own check: the API's messages are shown.
    <form method="post" noValidate onSubmit={submit}>
      <PageStack>
        <Text>{t.hint}</Text>
        <FormStack>
          <Field.Root>
            <Field.Label>{t.search}</Field.Label>
            <Input
              type="search"
              value={query}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => {
                setQuery(event.target.value);
                setFound(null);
              }}
              // Enter here is not "save the place".
              onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
            />
          </Field.Root>
          {Array.isArray(found) && found.length > 0 && (
            <CompactList aria-label={t.results}>
              {found.map((place, index) => (
                <ListRow key={index}>
                  <Button
                    variant="ghost"
                    w="full"
                    h="auto"
                    py="1"
                    flexDirection="column"
                    alignItems="flex-start"
                    gap="0"
                    textAlign="start"
                    whiteSpace="normal"
                    overflowWrap="anywhere"
                    onClick={() => choose(place)}
                  >
                    <Text as="span">{place.name}</Text>
                    <Text as="span" textStyle="sm" fontWeight="normal" color="fg.muted">
                      {place.description}
                    </Text>
                  </Button>
                </ListRow>
              ))}
            </CompactList>
          )}
          {/* Always there, so a screen reader announces the text when it appears. */}
          <Text role="status" color={typeof found === "string" ? "fg.error" : undefined}>
            {typeof found === "string"
              ? Object.hasOwn(messages.errors, found)
                ? (messages.errors as Record<string, string>)[found]
                : messages.errors.geocoding_unavailable
              : found?.length === 0
                ? t.noResults
                : ""}
          </Text>
        </FormStack>
        <PlaceMap
          tileUrl={tileUrl}
          messages={messages.map}
          markers={spot ? [{ kind: "place", place: { name, ...spot } }] : []}
          // Clicked, the place is where the user was looking already.
          zoomInOnNew={source === "search" || source === "coordinates"}
          holdView={typing}
          onClick={click}
        />
        <FormStack wide>
          <FormRow>
            <Field.Root invalid={refused}>
              <Field.Label>{t.coordinates}</Field.Label>
              <Input value={text} autoComplete="off" onChange={(event) => locate(event.target.value, "coordinates")} />
              <Field.HelperText>{t.coordinatesHint}</Field.HelperText>
              <Field.ErrorText>{messages.errors.invalid_coordinates}</Field.ErrorText>
            </Field.Root>
            <Field.Root>
              <Field.Label>{t.name}</Field.Label>
              <Input
                value={name}
                maxLength={100}
                autoComplete="off"
                onChange={(event) => setTypedName(event.target.value)}
              />
            </Field.Root>
          </FormRow>
          {children}
          {error && (
            <Text role="alert" color="fg.error">
              {error}
            </Text>
          )}
          <Flex gap="2">
            <Button type="submit" loading={busy}>
              {t.save}
            </Button>
            <Button variant="outline" disabled={busy} onClick={onCancel}>
              {t.cancel}
            </Button>
          </Flex>
        </FormStack>
      </PageStack>
    </form>
  );
}
