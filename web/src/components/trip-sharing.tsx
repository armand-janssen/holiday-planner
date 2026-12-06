"use client";

import { Field, Flex, Input, Text } from "@chakra-ui/react";
import { PERMISSIONS, type ApiError, type Invite, type Member, type NewInvite, type Permission } from "@holiday-planner/shared";
import { useState } from "react";
import { formatDate } from "../format.ts";
import type { Locale, Messages } from "../messages.ts";
import { actionIcons, rowIcons, sectionIcons } from "../icons.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { Chip, CompactList, ConfirmBox, EmptyState, ListRow, RowFacts, SectionCard } from "./layout.tsx";
import { SelectField } from "./select-field.tsx";

/** The two cards of the section, where an action can fail. */
type Card = "members" | "links";

/**
 * The sharing section of a trip: its members with their permission, for everyone in the trip.
 * Whoever may share it (`canShare`: the owner, an admin) also changes a member between reader and
 * writer, removes a member after a confirmation that says the open links are revoked too, sees
 * the trip's invitation links (`invites`) and revokes one, and creates a link for reader or writer,
 * after which the link is shown to copy. The link is made from the page's own address. After every
 * change both lists are fetched again, as the API now has them; the change's own outcome does not depend on that.
 */
export function TripSharing({
  tripId,
  members: initialMembers,
  invites: initialInvites,
  canShare,
  locale,
  messages: t,
  errors,
}: {
  tripId: string;
  members: Member[];
  /** The trip's links; only for whoever may share it. */
  invites: Invite[];
  canShare: boolean;
  locale: Locale;
  messages: Messages["sharing"];
  errors: Messages["errors"];
}) {
  const [members, setMembers] = useState(initialMembers);
  const [invites, setInvites] = useState(initialInvites);
  const [permission, setPermission] = useState<Permission>("reader");
  const [link, setLink] = useState<NewInvite | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [busy, setBusy] = useState(false);
  // What went wrong, shown in the card whose action it was.
  const [error, setError] = useState<{ text: string; card: Card } | null>(null);
  const [copied, setCopied] = useState(false);

  /** Sends one change to the API. A refusal shows its reason through `fail`. */
  async function send(fail: (text: string) => void, method: string, path: string, body?: unknown): Promise<{ ok: true; body: unknown } | { ok: false }> {
    let code = "unknown";
    try {
      const response = await fetch(`/api/trips/${tripId}${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.ok) return { ok: true, body: response.status === 204 ? null : await response.json() };
      code = ((await response.json()) as ApiError).code;
    } catch {
      // The web app or the API did not answer as expected: the general message.
    }
    fail((errors as Record<string, string>)[code] ?? errors.unknown);
    return { ok: false };
  }

  /** Fetches both lists again, as the API now has them. A failure says so and undoes nothing. */
  async function refresh(fail: (text: string) => void) {
    try {
      const [membersAnswer, invitesAnswer] = await Promise.all(["/members", "/invites"].map((list) => fetch(`/api/trips/${tripId}${list}`)));
      if (membersAnswer.ok && invitesAnswer.ok) {
        setMembers((await membersAnswer.json()) as Member[]);
        setInvites((await invitesAnswer.json()) as Invite[]);
        return;
      }
    } catch {
      // Shown below.
    }
    fail(t.refreshFailed);
  }

  /** One change made in `card`: sent, its own outcome (`done`) shown first, then both lists refreshed. */
  async function change(card: Card, method: string, path: string, body?: unknown, done?: (answer: unknown) => void) {
    setBusy(true);
    setError(null);
    const fail = (text: string) => setError({ text, card });
    const result = await send(fail, method, path, body);
    if (result.ok) {
      done?.(result.body);
      await refresh(fail);
    }
    setBusy(false);
  }

  function create() {
    setCopied(false);
    return change("links", "POST", "/invites", { permission }, (created) => setLink(created as NewInvite));
  }

  const failure = (card: Card) =>
    error?.card === card && (
      <Text role="alert" color="fg.error">
        {error.text}
      </Text>
    );

  const address = link && `${window.location.origin}/invite/${link.token}`;
  const openLinks = invites.filter(({ state }) => state === "active").length;
  // A function, so a name like "$&" is not read as a pattern.
  const named = (text: string, name: string) => text.replaceAll("{name}", () => name);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // No clipboard here (a page served without HTTPS has none): the link is there to select.
    }
  }

  return (
    // In its own tab, which names it; the members and the links each a card with its title.
    <>
      <SectionCard title={t.members} icon={sectionIcons.members} alignItems="start">
        <CompactList aria-label={t.members}>
          {members.map((member, index) => (
            <ListRow key={member.userId ?? `owner-${index}`} icon={rowIcons.member}>
              <RowFacts align="center">
                <Text overflowWrap="anywhere" minW="0">
                  {member.name}
                </Text>
                {canShare && member.permission !== "owner" && member.userId ? (
                  <>
                    <SelectField
                      // The name is in front of it: the label is for a screen reader.
                      labelHidden
                      label={named(t.memberPermission, member.name)}
                      value={member.permission}
                      options={PERMISSIONS}
                      names={t.permissions}
                      onChange={(changed) => change("members", "PUT", `/members/${member.userId}`, { permission: changed })}
                      // Not while a removal is asked: its failure would show in the question.
                      disabled={busy || !!removing}
                    />
                    <ActionButton
                      row
                      icon={actionIcons.remove}
                      variant="outline"
                      colorPalette="red"
                      aria-label={named(t.removeLabel, member.name)}
                      disabled={busy}
                      onClick={() => {
                        // An earlier failure is not about this removal.
                        setError(null);
                        setRemoving(member);
                      }}
                    >
                      {t.remove}
                    </ActionButton>
                  </>
                ) : (
                  <Chip>{t.permissions[member.permission]}</Chip>
                )}
              </RowFacts>
              {removing && removing.userId === member.userId && (
                <ConfirmBox question={named(t.removeConfirm, member.name).replace("{count}", String(openLinks))} error={error?.card === "members" && error.text} mt="2">
                  <ActionButton icon={actionIcons.remove} colorPalette="red" loading={busy} onClick={() => change("members", "DELETE", `/members/${member.userId}`, undefined, () => setRemoving(null))}>
                    {t.removeConfirmed}
                  </ActionButton>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setRemoving(null);
                      setError(null);
                    }}
                  >
                    {t.cancel}
                  </Button>
                </ConfirmBox>
              )}
            </ListRow>
          ))}
        </CompactList>
        {canShare && members.every(({ permission }) => permission === "owner") && <EmptyState icon={sectionIcons.members}>{t.noMembers}</EmptyState>}
        {/* While a removal is asked, its failure is in the question. */}
        {!removing && failure("members")}
      </SectionCard>
      {canShare && (
        <SectionCard title={t.links} icon={sectionIcons.links} alignItems="start">
          {invites.length === 0 ? (
            <EmptyState icon={sectionIcons.links}>{t.noLinks}</EmptyState>
          ) : (
            // Newest first, as the API gives them.
            <CompactList aria-label={t.links}>
              {invites.map((invite) => {
                const date = formatDate(new Date(invite.expiresAt), locale);
                return (
                  <ListRow key={invite.id} icon={rowIcons.invite}>
                    <RowFacts align="center">
                      <Chip>{t.permissions[invite.permission]}</Chip>
                      <Chip>{t.expires.replace("{date}", date)}</Chip>
                      <Chip>{t.states[invite.state]}</Chip>
                      {invite.state === "active" && (
                        <Button
                          variant="outline"
                          aria-label={t.revokeLabel.replace("{permission}", t.permissions[invite.permission]).replace("{date}", date)}
                          disabled={busy}
                          onClick={() => change("links", "DELETE", `/invites/${invite.id}`)}
                        >
                          {t.revoke}
                        </Button>
                      )}
                    </RowFacts>
                  </ListRow>
                );
              })}
            </CompactList>
          )}
          <Flex wrap="wrap" gap="2" align="end">
            <SelectField label={t.linkPermission} value={permission} options={PERMISSIONS} names={t.permissions} onChange={setPermission} disabled={busy} />
            <Button variant="outline" loading={busy} onClick={create}>
              {t.createLink}
            </Button>
          </Flex>
          {link && address && (
            <Field.Root alignSelf="stretch">
              <Field.Label>{t.link}</Field.Label>
              <Flex wrap="wrap" gap="2" w="full">
                <Input readOnly value={address} flex="1" minW="0" onFocus={(event) => event.target.select()} />
                <Button onClick={() => copy(address)}>{t.copy}</Button>
              </Flex>
              <Field.HelperText>{t.linkHints[link.permission]}</Field.HelperText>
              {copied && <Text role="status">{t.copied}</Text>}
            </Field.Root>
          )}
          {failure("links")}
        </SectionCard>
      )}
    </>
  );
}
