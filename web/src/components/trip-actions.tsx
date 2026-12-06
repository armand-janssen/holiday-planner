"use client";

import { Box, Flex } from "@chakra-ui/react";
import type { Trip } from "@holiday-planner/shared";
import { useState } from "react";
import type { Messages } from "../messages.ts";
import { loadPage } from "../navigate.ts";
import { actionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { ConfirmBox } from "./layout.tsx";
import { TripForm } from "./trip-form.tsx";

type Texts = { messages: Messages["trips"]; errors: Messages["errors"] };

/**
 * What can be done with a trip on its page: edit it, and with `canDelete` (not a writer) delete it
 * after a confirmation that names it.
 */
export function TripActions({ trip, canDelete, ...texts }: { trip: Trip; canDelete: boolean } & Texts) {
  const { messages, errors } = texts;
  const [doing, setDoing] = useState<"edit" | "delete" | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const stop = () => {
    setDoing(null);
    setFailed(false);
  };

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

  // A form or a question takes a line of its own in the trip's header.
  if (doing === "edit") {
    return (
      <Box w="full">
        <TripForm trip={trip} onCancel={stop} {...texts} />
      </Box>
    );
  }
  if (doing === "delete") {
    return (
      <ConfirmBox
        w="full"
        // A function, so a name like "$&" is not read as a pattern.
        question={messages.deleteConfirm.replace("{name}", () => trip.name)}
        error={failed && errors.unknown}
      >
        <ActionButton icon={actionIcons.delete} colorPalette="red" loading={busy} onClick={remove}>
          {messages.deleteConfirmed}
        </ActionButton>
        <Button variant="outline" disabled={busy} onClick={stop}>
          {messages.cancel}
        </Button>
      </ConfirmBox>
    );
  }
  return (
    <Flex wrap="wrap" gap="2">
      <ActionButton row icon={actionIcons.edit} variant="outline" onClick={() => setDoing("edit")}>
        {messages.edit}
      </ActionButton>
      {canDelete && (
        <ActionButton row icon={actionIcons.delete} variant="outline" colorPalette="red" onClick={() => setDoing("delete")}>
          {messages.delete}
        </ActionButton>
      )}
    </Flex>
  );
}
