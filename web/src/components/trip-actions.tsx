"use client";

import { Box } from "@chakra-ui/react";
import type { Trip } from "@holiday-planner/shared";
import { useRouter } from "next/navigation";
import { startTransition, useState } from "react";
import type { Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { actionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { ConfirmBox } from "./layout.tsx";
import { useTripEditing } from "./trip-editing.tsx";
import { TripForm } from "./trip-form.tsx";

type Texts = { messages: Messages["trips"]; errors: Messages["errors"] };

/**
 * What can be done with a trip on its page: edit it, which turns the page's edit mode on
 * (`TripEditing`), and there, with `canDelete` (not a writer), delete it after a confirmation that names it.
 */
export function TripActions({ trip, canDelete, ...texts }: { trip: Trip; canDelete: boolean } & Texts) {
  const { messages, errors } = texts;
  const router = useRouter();
  const [editing, setEditing] = useTripEditing();
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch(`/api/trips/${trip.id}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
      });
      if (response.ok) return loadPage("/");
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    setFailed(true);
    setBusy(false);
  }

  if (!editing) {
    return (
      <ActionButton row icon={actionIcons.edit} variant="outline" onClick={() => setEditing(true)}>
        {messages.edit}
      </ActionButton>
    );
  }
  // The form and the question take a line of their own in the trip's header.
  return (
    <>
      {/* Hidden while the question is asked, not gone: what was typed is still there after Cancel. */}
      <Box w="full" hidden={deleting}>
        <TripForm
          trip={trip}
          onCancel={() => setEditing(false)}
          // The page's data again, not the page: a home being picked stays open. The form goes when the data is there.
          onSaved={() =>
            startTransition(() => {
              router.refresh();
              setEditing(false);
            })
          }
          {...texts}
        />
      </Box>
      {deleting ? (
        <ConfirmBox
          w="full"
          // A function, so a name like "$&" is not read as a pattern.
          question={messages.deleteConfirm.replace("{name}", () => trip.name)}
          error={failed && errors.unknown}
        >
          <ActionButton icon={actionIcons.delete} colorPalette="red" loading={busy} onClick={remove}>
            {messages.deleteConfirmed}
          </ActionButton>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setDeleting(false);
              setFailed(false);
            }}
          >
            {messages.cancel}
          </Button>
        </ConfirmBox>
      ) : (
        canDelete && (
          <ActionButton row icon={actionIcons.delete} variant="outline" colorPalette="red" onClick={() => setDeleting(true)}>
            {messages.delete}
          </ActionButton>
        )
      )}
    </>
  );
}
