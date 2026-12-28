"use client";

import { Dialog, Field, Flex, Image, Input, Link, Portal, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { MAX_PHOTO_WORDS, type ApiError, type ExamplePhoto, type ExamplePhotoState, type PhotoChoice, type PhotoSearch } from "@holiday-planner/shared";
import { useRef, useState, type FormEvent } from "react";
import type { Locale, Messages } from "../messages.ts";
import { actionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { smallCorners } from "./layout.tsx";

type Props = {
  /** The API address of the thing's example photo: a search is POSTed to `/search` under it, a choice PUT to it. */
  path: string;
  /** The option of a stay the photo is chosen for. */
  optionId?: string;
  locale: Locale;
  /** The text of the button that opens the chooser, and the chooser's title. */
  label: string;
  title: string;
  /** The words of the first search, in the UI language; left out, the app's default words. */
  words?: string;
  /** Called with the chosen photo's credit once the app has stored it; after a choice whose answer got lost, with the photo the app has, if any (the new one or the one before). */
  onChosen: (photo: ExamplePhoto) => void;
  messages: Pick<Messages, "examplePhoto" | "errors">;
};

// How long storing a chosen photo may take before the dialog gives up on it.
const STORE_TIMEOUT_MS = 20_000;
// How long reading the stored photo after a lost answer may take.
const READ_TIMEOUT_MS = 5_000;

/** Says why a call failed, with the API's own reason when it gave one. */
const reason = (messages: Props["messages"], failure: ApiError) => (messages.errors as Record<string, string>)[failure.code] ?? messages.errors.unknown;

/**
 * A button that opens a dialog with up to 9 example photos from Pixabay: first for the default
 * words the app picks, then for words of the user's own. Every result is a button named after its
 * photographer; pressing one has the app store it, and the dialog closes. The thumbnails come in
 * the app's answer: the browser never contacts Pixabay. Each failure is one line in the dialog.
 * While a chosen photo is being stored the dialog stays open, so its answer always lands in it.
 * When that answer gets lost, the app may have stored it all the same: the dialog then reads the
 * photo the app has, once and still busy, and shows it on the card when there is one.
 * Knows nothing of stays or POIs: only the address of the photo.
 */
export function PhotoChooser({ path, optionId, locale, label, title, words: firstWords, onChosen, messages }: Props) {
  const t = messages.examplePhoto;
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState("");
  const [photos, setPhotos] = useState<PhotoChoice[] | null>(null);
  const [busy, setBusy] = useState(false);
  // A chosen photo being stored: then nothing else can be chosen and the dialog cannot be closed.
  const [storing, setStoring] = useState(false);
  const [chosen, setChosen] = useState<number | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // Counts the searches, so only the last one's answer is shown.
  const latest = useRef(0);

  /** Searches for `own` words, or for the default ones when there are none yet. */
  async function search(own?: string) {
    const count = ++latest.current;
    setBusy(true);
    setFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(`${path}/search`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(own === undefined ? {} : { words: own, language: locale }),
      });
      if (count !== latest.current) return;
      if (response.ok) {
        const found = (await response.json()) as PhotoSearch;
        setWords(found.words);
        setPhotos(found.photos);
        return setBusy(false);
      }
      failure = (await response.json()) as ApiError;
    } catch {
      // The general message.
    }
    if (count !== latest.current) return;
    setPhotos(null);
    setFailed(reason(messages, failure));
    setBusy(false);
  }

  /** Opening asks for the first words' photos: nothing is searched before someone asks. Closing forgets a search under way. */
  function openChange(opened: boolean) {
    if (!opened && storing) return;
    setOpen(opened);
    if (opened) void search(firstWords?.trim() || undefined);
    else latest.current++;
  }

  async function choose(photo: PhotoChoice) {
    if (storing) return;
    setStoring(true);
    setFailed(null);
    let failure: ApiError = { code: "unknown" };
    try {
      const response = await fetch(path, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: photo.id, optionId }),
        // A stalled connection frees the dialog: the server's own download takes 8 seconds at most.
        signal: AbortSignal.timeout(STORE_TIMEOUT_MS),
      });
      if (response.ok) {
        onChosen((await response.json()) as ExamplePhoto);
        setStoring(false);
        setOpen(false);
        latest.current++;
        return;
      }
      failure = (await response.json()) as ApiError;
    } catch {
      // The general message. Without an answer the app may still have stored it: the card shows what it has.
      // Still storing while it is read, so no newer choice or removal can come in between.
      // shortcut: one read, which comes too early when the connection dropped while the server was still downloading; reload to see it then.
      await storedPhoto();
    }
    setFailed(`${t.chooseFailed} ${reason(messages, failure)}`);
    setStoring(false);
  }

  /** Reads the photo the app has, once, and shows it when there is one; a failure leaves things as they were. */
  async function storedPhoto() {
    try {
      const response = await fetch(path, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
      const state = response.ok ? ((await response.json()) as ExamplePhotoState) : null;
      if (state?.photo) onChosen(state.photo);
    } catch {
      // Nothing to show.
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (words.trim()) void search(words.trim());
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(details) => openChange(details.open)}
      closeOnEscape={!storing}
      closeOnInteractOutside={!storing}
      lazyMount
      unmountOnExit
      placement="center"
    >
      <Dialog.Trigger asChild>
        <Button variant="outline">
          {label}
        </Button>
      </Dialog.Trigger>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner px="4">
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>{title}</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="3">
                <form onSubmit={submit}>
                  <Flex gap="2" align="end">
                    <Field.Root flex="1">
                      <Field.Label>{t.words}</Field.Label>
                      <Input value={words} maxLength={MAX_PHOTO_WORDS} autoComplete="off" onChange={(event) => setWords(event.target.value)} />
                    </Field.Root>
                    <ActionButton icon={actionIcons.search} type="submit" loading={busy} disabled={storing}>
                      {t.search}
                    </ActionButton>
                  </Flex>
                </form>
                {failed && (
                  <Text role="alert" color="fg.error">
                    {failed}
                  </Text>
                )}
                {/* Always there, so a screen reader hears when only its text changes. */}
                <Text role="status" textStyle="sm">
                  {!photos ? "" : photos.length === 1 ? t.foundOne : photos.length ? t.found.replace("{count}", String(photos.length)) : t.nothingFound}
                </Text>
                {photos && photos.length > 0 && (
                  <SimpleGrid columns={3} gap="2">
                    {photos.map((photo) => (
                      <Button
                        key={photo.id}
                        variant="ghost"
                        p="0"
                        h="auto"
                        minW="0"
                        // Not `disabled`, which would take the focus away from the button pressed.
                        aria-disabled={busy || storing}
                        // Not `loading` either: Chakra disables a loading button. The pressed one is marked busy.
                        aria-busy={storing && chosen === photo.id}
                        opacity={storing && chosen !== photo.id ? 0.5 : 1}
                        aria-label={t.photoBy.replace("{photographer}", () => photo.photographer)}
                        onClick={() => {
                          if (busy || storing) return;
                          setChosen(photo.id);
                          void choose(photo);
                        }}
                      >
                        {/* The thumbnail as data from the app's own answer. Named by the button. */}
                        <Image src={photo.preview} alt="" w="full" aspectRatio={4 / 3} objectFit="cover" {...smallCorners} bg="bg.muted" />
                      </Button>
                    ))}
                  </SimpleGrid>
                )}
                <Text textStyle="sm" color="fg.muted">
                  <Link href="https://pixabay.com/" target="_blank" rel="noopener noreferrer">
                    {t.fromPixabay}
                  </Link>
                </Text>
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Dialog.ActionTrigger asChild>
                <ActionButton icon={actionIcons.close} variant="outline" disabled={storing}>
                  {t.close}
                </ActionButton>
              </Dialog.ActionTrigger>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
