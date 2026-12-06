import { Link } from "@chakra-ui/react";
import NextLink from "next/link";
import { redirect } from "next/navigation";
import { PageStack, PageTitle } from "../../components/layout.tsx";
import { ProfileForm } from "../../components/profile-form.tsx";
import { Unavailable } from "../../components/unavailable.tsx";
import { messagesFor } from "../../messages.ts";
import { requestLocale, requestUser } from "../../request-locale.ts";

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requestUser();
  const messages = messagesFor(await requestLocale());
  if (user === "unavailable") return <Unavailable messages={messages.unavailable} />;
  if (!user) redirect("/login");
  return (
    <PageStack>
      <PageTitle>{messages.profile.title}</PageTitle>
      <ProfileForm
        user={user}
        messages={messages.profile}
        errors={messages.errors}
        saved={"saved" in (await searchParams)}
      />
      {/* The themes' header photos are from Pixabay: their credits. */}
      <Link asChild alignSelf="start">
        <NextLink href="/credits">{messages.credits.link}</NextLink>
      </Link>
    </PageStack>
  );
}
