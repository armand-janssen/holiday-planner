import { Text } from "@chakra-ui/react";
import type { ManagedPoiCategory } from "@holiday-planner/shared";
import { redirect } from "next/navigation";
import { PageStack, PageTitle } from "../../components/layout.tsx";
import { Unavailable } from "../../components/unavailable.tsx";
import { CategoriesAdmin } from "../../components/categories-admin.tsx";
import { messagesFor } from "../../messages.ts";
import { requestFromApi } from "../../request-api.ts";
import { requestLocale, requestUser } from "../../request-locale.ts";

export default async function CategoriesPage() {
  const user = await requestUser();
  const locale = await requestLocale();
  const messages = messagesFor(locale);
  if (user === "unavailable") return <Unavailable messages={messages.unavailable} />;
  if (!user) redirect("/login");
  // The API is what keeps the list from other users; not asking only tells them why sooner.
  const answer = user.isAdmin ? await requestFromApi<ManagedPoiCategory[]>("/poi-categories/details") : null;
  // Not through Refused: for any other error the page keeps its title above the message.
  if (answer && "error" in answer && answer.error === "unavailable") return <Unavailable messages={messages.unavailable} />;
  const categories = answer && "data" in answer ? answer.data : null;
  return (
    <PageStack>
      <PageTitle>{messages.categories.title}</PageTitle>
      {categories ? (
        <CategoriesAdmin categories={categories} locale={locale} messages={messages.categories} errors={messages.errors} />
      ) : (
        <Text role="alert" color="fg.error">
          {user.isAdmin ? messages.errors.unknown : messages.errors.forbidden}
        </Text>
      )}
    </PageStack>
  );
}
