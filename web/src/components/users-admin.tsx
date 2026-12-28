"use client";

import { Field, Flex, Input, Text } from "@chakra-ui/react";
import type { ApiError, User } from "@holiday-planner/shared";
import { useState, type FormEvent } from "react";
import { rowIcons, sectionIcons } from "../icons.ts";
import { send } from "../send.ts";
import { Button } from "./button.tsx";
import { Chip, CompactList, FormStack, ListRow, PageStack, RowFacts, SectionCard } from "./layout.tsx";
import { messageFor, NewUserForm, type Texts } from "./new-user-form.tsx";

/**
 * The admin's user list: create a user, reset a password, deactivate and reactivate, grant and
 * remove the admin flag. The API decides what is allowed; its refusals show next to the field
 * or user they are about. The admin's own account has no actions: the profile page is for that.
 */
export function UsersAdmin({ users: initial, ...texts }: { users: User[] } & Texts) {
  const [users, setUsers] = useState(initial);
  const { messages } = texts;
  // Replaces the user in the list, or adds a new one where the API's own order would have it.
  const show = (user: User) =>
    setUsers((list) =>
      [...list.filter(({ id }) => id !== user.id), user].sort((a, b) => (a.username < b.username ? -1 : 1)),
    );
  return (
    <PageStack>
      {/* Without a title: the page's names it. */}
      <SectionCard>
        <CompactList>
          {users.map((user) => (
            <UserRow key={user.id} user={user} onChange={show} {...texts} />
          ))}
        </CompactList>
      </SectionCard>
      <SectionCard title={messages.newUser} icon={sectionIcons.newUser}>
        <NewUserForm path="/api/users" submit={messages.create} onCreated={show} {...texts} />
      </SectionCard>
    </PageStack>
  );
}

function UserRow({ user, onChange, ...texts }: { user: User; onChange: (user: User) => void } & Texts) {
  const { messages } = texts;
  const [resetting, setResetting] = useState(false);
  const [passwordReset, setPasswordReset] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function change(changes: { password?: string; active?: boolean; isAdmin?: boolean }) {
    setBusy(true);
    setError(null);
    setPasswordReset(false);
    const answer = await send<User>("PUT", `/api/users/${user.id}`, changes);
    setBusy(false);
    if ("code" in answer) return setError(answer);
    onChange(answer);
    if (changes.password !== undefined) {
      setResetting(false);
      setPasswordReset(true);
    }
  }

  function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void change({ password: String(new FormData(event.currentTarget).get("password")) });
  }

  const refusal = error && messageFor(error, texts);
  const action = (label: string, onClick: () => void) => (
    <Button variant="outline" disabled={busy} onClick={onClick}>
      {label}
    </Button>
  );
  return (
    <ListRow icon={rowIcons.user}>
      <RowFacts align="center" columnGap="2">
        <Text fontWeight="bold">{user.username}</Text>
        <Text minW="0" overflowWrap="anywhere">
          {user.name}
        </Text>
        {user.isAdmin && <Chip>{messages.admin}</Chip>}
        {!user.active && <Chip colorPalette="red">{messages.inactive}</Chip>}
        {user.isSelf && <Chip>{messages.you}</Chip>}
      </RowFacts>
      {!user.isSelf && (
        <Flex wrap="wrap" gap="2" mt="2">
          {action(messages.resetPassword, () => setResetting(true))}
          {action(user.isAdmin ? messages.removeAdmin : messages.makeAdmin, () => change({ isAdmin: !user.isAdmin }))}
          {action(user.active ? messages.deactivate : messages.reactivate, () => change({ active: !user.active }))}
        </Flex>
      )}
      {resetting && (
        <form method="post" onSubmit={resetPassword}>
          <FormStack mt="2">
            <Field.Root invalid={refusal?.field === "password"}>
              <Field.Label>{messages.newPassword}</Field.Label>
              <Input name="password" type="password" autoComplete="new-password" />
              <Field.ErrorText>{refusal?.field === "password" && refusal.text}</Field.ErrorText>
            </Field.Root>
            <Flex gap="2">
              <Button type="submit" loading={busy}>
                {messages.save}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setResetting(false);
                  setError(null);
                }}
              >
                {messages.cancel}
              </Button>
            </Flex>
          </FormStack>
        </form>
      )}
      {passwordReset && (
        <Text role="status" mt="2">
          {messages.passwordReset}
        </Text>
      )}
      {refusal && !(resetting && refusal.field === "password") && (
        <Text role="alert" color="fg.error" mt="2">
          {refusal.text}
        </Text>
      )}
    </ListRow>
  );
}
