import { List, Text } from "@chakra-ui/react";
import { HEALTH_PATH } from "@holiday-planner/shared";
import { redirect } from "next/navigation";
import { apiUrl } from "../../api-url.ts";
import { PageStack, PageTitle } from "../../components/layout.tsx";
import { Unavailable } from "../../components/unavailable.tsx";
import { messagesFor } from "../../messages.ts";
import { requestLocale, requestUser } from "../../request-locale.ts";

// Checked on every request, never at build time.
export const dynamic = "force-dynamic";

/**
 * Whether the API reaches its database, from the status code of its public health check
 * (200 or 503, NFR-30), or null when the API itself cannot be reached.
 */
async function databaseReachable(): Promise<boolean | null> {
  try {
    const response = await fetch(new URL(HEALTH_PATH, apiUrl()), {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    return response.status === 200 ? true : response.status === 503 ? false : null;
  } catch {
    return null;
  }
}

/** For admins only: whether the API and its database can be reached, and which version runs. */
export default async function StatusPage() {
  const user = await requestUser();
  const messages = messagesFor(await requestLocale());
  if (user === "unavailable") return <Unavailable messages={messages.unavailable} />;
  if (!user) redirect("/login");
  const t = messages.status;
  // The commit the image was built from, baked in by CI (web/Dockerfile); empty in a local build.
  const version = process.env.APP_VERSION;
  const database = user.isAdmin ? await databaseReachable() : null;
  return (
    <PageStack>
      <PageTitle>{t.title}</PageTitle>
      {user.isAdmin ? (
        // The failure lines show only in a flap: with the API or database down, the login check already gave the unavailable page.
        <List.Root ps="5">
          <List.Item>{database === null ? t.apiUnreachable : t.apiReachable}</List.Item>
          <List.Item>
            {database === null ? t.databaseUnknown : database ? t.databaseReachable : t.databaseUnreachable}
          </List.Item>
          <List.Item overflowWrap="anywhere">{version ? t.version.replace("{version}", () => version) : t.versionUnknown}</List.Item>
        </List.Root>
      ) : (
        <Text role="alert" color="fg.error">
          {messages.errors.forbidden}
        </Text>
      )}
    </PageStack>
  );
}
