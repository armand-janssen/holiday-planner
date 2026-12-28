import { Text } from "@chakra-ui/react";
import { redirect } from "next/navigation";
import changelog from "../../../../changelog.json";
import { Chip, CompactList, ListRow, PageStack, PageTitle, RowFacts, SectionCard } from "../../components/layout.tsx";
import { Unavailable } from "../../components/unavailable.tsx";
import { formatDate } from "../../format.ts";
import { messagesFor } from "../../messages.ts";
import { requestLocale, requestUser } from "../../request-locale.ts";

// Checked on every request, never at build time.
export const dynamic = "force-dynamic";

// Newest first. CI fills in a missing date and hash (scripts/fill-changelog.sh); a local build does not.
const entries: { date?: string; hash?: string; nl: string; en: string }[] = changelog;

/** For admins only: what is new in the app, per day, and which version runs. */
export default async function ChangelogPage() {
  const user = await requestUser();
  const locale = await requestLocale();
  const messages = messagesFor(locale);
  if (user === "unavailable") return <Unavailable messages={messages.unavailable} />;
  if (!user) redirect("/login");
  const t = messages.changelog;
  const version = process.env.APP_VERSION;
  const days = [...new Set(entries.map((entry) => entry.date))];
  return (
    <PageStack>
      <PageTitle>{t.title}</PageTitle>
      {user.isAdmin ? (
        <>
          <Text color="fg.muted" overflowWrap="anywhere">
            {version ? messages.status.version.replace("{version}", () => version) : messages.status.versionUnknown}
          </Text>
          {days.map((date) => (
            <SectionCard key={date ?? ""} title={date ? formatDate(new Date(date), locale) : t.unpublished}>
              <CompactList>
                {entries
                  .filter((entry) => entry.date === date)
                  .map((entry) => (
                    <ListRow key={entry.en}>
                      <Text>{entry[locale]}</Text>
                      {entry.hash && (
                        <RowFacts>
                          <Text as="span" fontFamily="mono" textStyle="sm" color="fg.muted">
                            {entry.hash}
                          </Text>
                          {/* The version that runs can be a later commit without an entry: the first entry is then its newest. */}
                          {version && entry === entries[0] && <Chip>{t.newest}</Chip>}
                        </RowFacts>
                      )}
                    </ListRow>
                  ))}
              </CompactList>
            </SectionCard>
          ))}
        </>
      ) : (
        <Text role="alert" color="fg.error">
          {messages.errors.forbidden}
        </Text>
      )}
    </PageStack>
  );
}
