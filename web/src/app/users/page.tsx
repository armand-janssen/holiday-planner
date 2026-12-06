import { Text } from "@chakra-ui/react";
import type { User } from "@holiday-planner/shared";
import { redirect } from "next/navigation";
import { PageStack, PageTitle } from "../../components/layout.tsx";
import { Unavailable } from "../../components/unavailable.tsx";
import { UsersAdmin } from "../../components/users-admin.tsx";
import { messagesFor } from "../../messages.ts";
import { requestFromApi } from "../../request-api.ts";
import { requestLocale, requestUser } from "../../request-locale.ts";

export default async function UsersPage() {
  const user = await requestUser();
  const messages = messagesFor(await requestLocale());
  if (user === "unavailable") return <Unavailable messages={messages.unavailable} />;
  if (!user) redirect("/login");
  // The API is what keeps the list from other users; not asking only tells them why sooner.
  const answer = user.isAdmin ? await requestFromApi<User[]>("/users") : null;
  // Not through Refused: for any other error the page keeps its title above the message.
  if (answer && "error" in answer && answer.error === "unavailable") return <Unavailable messages={messages.unavailable} />;
  const users = answer && "data" in answer ? answer.data : null;
  return (
    <PageStack>
      <PageTitle>{messages.users.title}</PageTitle>
      {users ? (
        <UsersAdmin users={users} messages={messages.users} errors={messages.errors} />
      ) : (
        <Text role="alert" color="fg.error">
          {user.isAdmin ? messages.errors.unknown : messages.errors.forbidden}
        </Text>
      )}
    </PageStack>
  );
}
