import { Stack, Text } from "@chakra-ui/react";
import type { InviteInfo } from "@holiday-planner/shared";
import { InviteJoin } from "../../../components/invite-join.tsx";
import { PageStack, PageTitle, Section } from "../../../components/layout.tsx";
import { Refused } from "../../../components/refused.tsx";
import { LoginForm } from "../../../components/login-form.tsx";
import { SignUpForm } from "../../../components/sign-up-form.tsx";
import { Unavailable } from "../../../components/unavailable.tsx";
import { messagesFor } from "../../../messages.ts";
import { requestFromApi } from "../../../request-api.ts";
import { requestLocale, requestUser } from "../../../request-locale.ts";

// The invitation page, public like login and status: what the link is for, and joining. Without a
// session the visitor logs in here, and this same page loads again; or creates an account here,
// which joins the trip at once.
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const messages = messagesFor(await requestLocale());
  const t = messages.invite;
  const { token } = await params;
  // Encoded, so an address cannot ask the API for something else.
  const [answer, user] = await Promise.all([requestFromApi<InviteInfo>(`/invites/${encodeURIComponent(token)}`), requestUser()]);
  // Unknown, expired, revoked and of a deleted trip: the API does not tell them apart, nor does this page.
  if ("error" in answer && answer.error === "not_found") {
    return (
      <PageStack>
        <PageTitle>{t.invalidTitle}</PageTitle>
        <Text>{t.invalid}</Text>
      </PageStack>
    );
  }
  if ("error" in answer) return <Refused error={answer.error} messages={messages} />;
  // The session may be fine: logging in again would not help.
  if (user === "unavailable") return <Unavailable messages={messages.unavailable} />;
  const invite = answer.data;
  return (
    <PageStack>
      <PageTitle>{t.title}</PageTitle>
      <Stack as="dl" gap="1">
        {[
          [t.trip, invite.tripName],
          [t.permission, messages.sharing.permissions[invite.permission]],
          [t.inviter, invite.inviterName],
        ].map(([term, value]) => (
          <Stack key={term} direction="row" wrap="wrap" columnGap="2" gap="0">
            <Text as="dt" fontWeight="bold">
              {term}:
            </Text>
            <Text as="dd" overflowWrap="anywhere" minW="0">
              {value}
            </Text>
          </Stack>
        ))}
      </Stack>
      {user ? (
        <InviteJoin token={token} label={t.join} errors={messages.errors} />
      ) : (
        <>
          <Section title={messages.login.title} titleId="log-in">
            <Text>{t.logInToJoin}</Text>
            {/* Back to this page only: a path the page makes itself, never one from the address. */}
            <LoginForm messages={messages.login} errors={messages.errors} next={`/invite/${encodeURIComponent(token)}`} />
          </Section>
          <Section title={t.signUpTitle} titleId="sign-up">
            <Text>{t.signUpToJoin}</Text>
            <SignUpForm token={token} label={t.signUp} messages={messages.users} errors={messages.errors} />
          </Section>
        </>
      )}
    </PageStack>
  );
}
