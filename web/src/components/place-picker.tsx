"use client";

import { Field, Flex, Input, Text } from "@chakra-ui/react";
import {
  MAX_ADDRESS_LENGTH,
  coordinatesName,
  parseCoordinates,
  type ApiError,
  type Coordinates,
  type FoundPlace,
  type MappedPlace,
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

/** The OpenStreetMap object of a place with the text Google Maps looks it up by: the one never without the other. */
const foundObject = (place?: Partial<MappedPlace>) => (place?.osm ? { osm: place.osm, mapsQuery: place.mapsQuery } : null);

/** What is filled in in a picker: opened again with it, the picker is as it was, without a search that led to no choice. */
export type PlaceDraft = {
  text: string;
  typedName?: string;
  suggestedName?: string;
  typedAddress?: string;
  suggestedAddress?: string | null;
  object: ReturnType<typeof foundObject>;
  source?: PoiSource;
};

/**
 * Picks a place: a search result, a click on the map or typed coordinates give the location.
 * The place is named by the search result or, after a click, by the address there; without
 * either by its coordinates, and always by the name the user types here. A name it was saved
 * with belongs to the saved location and goes when the location changes. So does its address, a
 * field of its own `withAddress`: the search result's or the one at the clicked spot. What the user
 * types here stays until a search result is chosen, which brings its own. `onPick` gets the name,
 * latitude and longitude, the address when asked for, the OpenStreetMap object of a search result
 * with its text for Google Maps (gone when the location moves elsewhere), and how the location was
 * chosen; saving them is up to whoever asked for the place. In a form of more steps the picker is one
 * of them: `submitLabel` names its button, `onBack` adds "Back", and `draft` opens it as it was left.
 */
export function PlacePicker({
  tileUrl,
  messages,
  locale,
  initial,
  draft,
  withAddress,
  busy,
  error,
  submitLabel = messages.places.save,
  onPick,
  onBack,
  onCancel,
  children,
}: {
  tileUrl: string;
  messages: Pick<Messages, "places" | "map" | "errors">;
  /** The language of the UI, in which search results are asked for. */
  locale: Locale;
  /** The place to start from, when one is being changed. */
  initial?: Place & Partial<MappedPlace>;
  /** What was filled in here before, as `onPick` and `onBack` gave it. */
  draft?: PlaceDraft;
  /** The place has an address: that of a stay or a POI, not of home. */
  withAddress?: boolean;
  /** The picked place is being saved. */
  busy?: boolean;
  /** Why the picked place could not be saved. */
  error?: string | null;
  /** The text of the button that picks the place, "Save" unless given. */
  submitLabel?: string;
  /** `source` is the last way the location was chosen here; undefined when it was left as it was. */
  onPick: (place: Place & Partial<MappedPlace>, source: PoiSource | undefined, draft: PlaceDraft) => void;
  /** Called when the user goes back to the step before this one, with what is filled in, a place or not yet. */
  onBack?: (draft: PlaceDraft) => void;
  onCancel: () => void;
  /** More fields of what the place is picked for (a stay's type and dates), saved with the same button. */
  children?: ReactNode;
}) {
  const t = messages.places;
  const start: PlaceDraft = draft ?? {
    text: initial ? coordinatesName(initial) : "",
    suggestedName: initial?.name,
    suggestedAddress: initial?.address,
    object: foundObject(initial),
  };
  // The coordinates field is the location: a click on the map writes it there.
  const [text, setText] = useState(start.text);
  // Undefined until the user types a name here. Only that name stays whatever happens to the location.
  const [typedName, setTypedName] = useState(start.typedName);
  // The name that belongs to the location: the one the place was saved with, the chosen search
  // result's, or the address at the clicked spot. Gone when the location changes.
  const [suggestedName, setSuggestedName] = useState(start.suggestedName);
  // As for the name: the address the user types here, and the one that belongs to the location.
  const [typedAddress, setTypedAddress] = useState(start.typedAddress);
  const [suggestedAddress, setSuggestedAddress] = useState(start.suggestedAddress);
  // The OpenStreetMap object the location is, with its text for Google Maps: the saved one's or the chosen search result's. Null after any other move.
  const [object, setObject] = useState(start.object);
  const [source, setSource] = useState(start.source);
  const [refused, setRefused] = useState(false);
  // Coordinates are being typed: the map holds its view until the typing pauses, not jumping to every half number.
  const [typing, setTyping] = useState(false);
  const [query, setQuery] = useState("");
  // Null until the search term of now has its answer.
  // The places found, or the code of why there are none. Null until the search term of now has its answer.
  const [found, setFound] = useState<FoundPlace[] | string | null>(null);
  // The address lookup of the last click, so an answer for an earlier spot is never used.
  const lookup = useRef<AbortController | null>(null);
  // The field shows 5 decimals. On the spot the place was saved at, its location is the saved one, exactly.
  const saved = initial && parseCoordinates(coordinatesName(initial));
  const atSaved = (location: Coordinates | null) => !!saved && location?.lat === saved.lat && location.lon === saved.lon;
  const located = parseCoordinates(text);
  const spot = initial && atSaved(located) ? { lat: initial.lat, lon: initial.lon } : located;
  const name = typedName ?? suggestedName ?? (spot ? coordinatesName(spot) : "");
  const address = typedAddress ?? suggestedAddress ?? "";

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
    const back = atSaved(parseCoordinates(value));
    setSuggestedName(back ? initial?.name : undefined);
    setSuggestedAddress(back ? initial?.address : undefined);
    // An address the user emptied is no address to keep.
    if (!typedAddress?.trim()) setTypedAddress(undefined);
    setObject(back ? foundObject(initial) : null);
    setRefused(false);
  }

  function choose(place: FoundPlace) {
    locate(coordinatesName(place), "search");
    setTypedName(undefined);
    setTypedAddress(undefined);
    setSuggestedName(place.name);
    setSuggestedAddress(place.address);
    setObject(foundObject(place));
    setQuery("");
    setFound(null);
  }

  /** The clicked spot becomes the location; the address there is looked up, for what the user did not type: the name and the address. */
  async function click(clicked: Coordinates) {
    locate(coordinatesName(clicked), "map-click");
    if (typedName !== undefined && (!withAddress || typedAddress?.trim())) return;
    const asked = (lookup.current = new AbortController());
    try {
      const response = await fetch(
        `/api/geocode/reverse?${new URLSearchParams({ lat: clicked.lat.toFixed(5), lon: clicked.lon.toFixed(5), lang: locale })}`,
        { signal: asked.signal },
      );
      const suggested = (await response.json()) as { name?: unknown; address?: unknown };
      if (asked.signal.aborted) return;
      if (typeof suggested.name === "string" && suggested.name.trim()) setSuggestedName(suggested.name);
      if (typeof suggested.address === "string") setSuggestedAddress(suggested.address);
    } catch {
      // Without an address the place keeps its coordinates as its name: that is not an error.
    }
  }

  const filledIn: PlaceDraft = { text, typedName, suggestedName, typedAddress, suggestedAddress, object, source };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!spot) return setRefused(true);
    onPick({ name: name.trim() || coordinatesName(spot), ...spot, ...object, ...(withAddress && { address: address.trim() || null }) }, source, filledIn);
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
          {withAddress && (
            <Field.Root>
              <Field.Label>{t.address}</Field.Label>
              <Input
                value={address}
                maxLength={MAX_ADDRESS_LENGTH}
                autoComplete="off"
                onChange={(event) => setTypedAddress(event.target.value)}
              />
              <Field.HelperText>{t.addressHint}</Field.HelperText>
            </Field.Root>
          )}
          {children}
          {error && (
            <Text role="alert" color="fg.error">
              {error}
            </Text>
          )}
          <Flex gap="2" wrap="wrap">
            <Button type="submit" loading={busy}>
              {submitLabel}
            </Button>
            {onBack && (
              <Button variant="outline" disabled={busy} onClick={() => onBack(filledIn)}>
                {t.back}
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={onCancel}>
              {t.cancel}
            </Button>
          </Flex>
        </FormStack>
      </PageStack>
    </form>
  );
}
