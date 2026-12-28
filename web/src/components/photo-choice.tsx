"use client";

import { Link } from "@chakra-ui/react";
import { isPixabayPage, type ApiError, type ExamplePhoto } from "@holiday-planner/shared";
import { useState } from "react";
import type { Messages } from "../messages.ts";

/**
 * What follows a picture's address, so another picture is asked for under another address: `version` counts the
 * changes here, and `optionId` is the option of a stay it is of, as all options of a stay have the stay's address.
 */
export const pictureVersion = (version: number, optionId?: string) => (optionId ? `?v=${optionId}.${version}` : version ? `?v=${version}` : "");

/**
 * A photo from Pixabay that someone may choose and remove at the API address `path` (a place's
 * example photo, a trip's header photo): the photo as the page was made with (`initial`), or as
 * chosen or removed here since; `version` counts those changes, so a new photo is asked for under a
 * new address. `removeFailed` starts the line shown when a removal fails. For a stay `optionId` is the option it
 * is a photo of. `onChanged` is called after each change.
 */
export function usePhotoChoice(path: string, initial: ExamplePhoto | null, removeFailed: string, errors: Messages["errors"], optionId?: string, onChanged?: () => void) {
  const [changed, setChanged] = useState<{ photo: ExamplePhoto | null; version: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const version = changed?.version ?? 0;

  function chosen(next: ExamplePhoto | null) {
    setChanged({ photo: next, version: version + 1 });
    setFailed(null);
    onChanged?.();
  }

  async function remove() {
    setBusy(true);
    setFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(path, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ optionId }) });
      if (response.ok) {
        chosen(null);
        return setBusy(false);
      }
      failure = (await response.json()) as ApiError;
    } catch {
      // The general message.
    }
    setFailed(`${removeFailed} ${(errors as Record<string, string>)[failure.code] ?? errors.unknown}`);
    setBusy(false);
  }

  return { photo: changed ? changed.photo : initial, version, chosen, remove, busy, failed };
}

/** A photo's credit: "{label}: {photographer} / Pixabay", Pixabay a link to the photo's page there (only an `https://pixabay.com/` one). */
export function PhotoCredit({ label, photo, source }: { label: string; photo: ExamplePhoto; source: string }) {
  const page = isPixabayPage(photo.page) ? photo.page : null;
  return (
    <>
      {label}: {photo.photographer} /{" "}
      {page ? (
        <Link href={page} target="_blank" rel="noopener noreferrer">
          {source}
        </Link>
      ) : (
        source
      )}
    </>
  );
}
