import { redirect } from "next/navigation";
import { PageStack, PageTitle } from "../../components/layout.tsx";
import { LoginForm } from "../../components/login-form.tsx";
import { Unavailable } from "../../components/unavailable.tsx";
import { messagesFor } from "../../messages.ts";
import { requestLocale, requestUser } from "../../request-locale.ts";

export default async function LoginPage() {
  const user = await requestUser();
  const messages = messagesFor(await requestLocale());
  // The session may be fine: logging in again would not help.
  if (user === "unavailable") return <Unavailable messages={messages.unavailable} />;
  if (user) redirect("/");
  return (
    <PageStack>
      <PageTitle>{messages.login.title}</PageTitle>
      <LoginForm messages={messages.login} errors={messages.errors} />
    </PageStack>
  );
}
