import { Field, Input, Link, Text, Textarea } from "@chakra-ui/react";
import { MAX_NOTES_LENGTH, MAX_URL_LENGTH, isWebUrl } from "@holiday-planner/shared";
import type { Messages } from "../messages.ts";

// The notes and website that a POI and an option of a stay both have.

/** The notes and website on the page of a POI or a stay: each only when filled in. */
export function NotesAndUrl({ notes, url }: { notes: string | null; url: string | null }) {
  return (
    <>
      {/* Text, with its line breaks: never HTML. */}
      {notes && (
        <Text whiteSpace="pre-wrap" overflowWrap="anywhere">
          {notes}
        </Text>
      )}
      {/* Only an address the API would accept becomes a link, whatever is stored. */}
      {url && isWebUrl(url) && (
        <Link href={url} target="_blank" rel="noopener noreferrer" overflowWrap="anywhere">
          {url}
        </Link>
      )}
    </>
  );
}

/** The website and notes in the form of a POI or a stay, each with the message (`messageFor`) when the API refused it. */
export function NotesAndUrlFields({
  values,
  set,
  messageFor,
  messages: t,
}: {
  values: { url: string; notes: string };
  set: (field: "url" | "notes") => (event: { target: { value: string } }) => void;
  messageFor: (field: "url" | "notes") => string | undefined;
  messages: Pick<Messages["pois"], "url" | "urlHint" | "notes">;
}) {
  return (
    <>
      <Field.Root invalid={!!messageFor("url")}>
        <Field.Label>{t.url}</Field.Label>
        {/* Not type="url": the browser would refuse some addresses itself, in its own words. */}
        <Input inputMode="url" value={values.url} maxLength={MAX_URL_LENGTH} autoComplete="off" onChange={set("url")} />
        <Field.HelperText>{t.urlHint}</Field.HelperText>
        <Field.ErrorText>{messageFor("url")}</Field.ErrorText>
      </Field.Root>
      <Field.Root invalid={!!messageFor("notes")}>
        <Field.Label>{t.notes}</Field.Label>
        <Textarea value={values.notes} maxLength={MAX_NOTES_LENGTH} rows={4} onChange={set("notes")} />
        <Field.ErrorText>{messageFor("notes")}</Field.ErrorText>
      </Field.Root>
    </>
  );
}
