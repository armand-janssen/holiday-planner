import { Link, Text } from "@chakra-ui/react";
import { CompactList, ListRow, PageStack, PageTitle, RowFacts } from "../../components/layout.tsx";
import { messagesFor } from "../../messages.ts";
import { requestLocale } from "../../request-locale.ts";
import { THEME_PHOTO_LICENCE, THEME_PHOTOS } from "../../theme-photos.ts";

// The credits of the themes' header photos (FR-82): each with its photographer, its page on Pixabay and the licence.
export default async function CreditsPage() {
  const messages = messagesFor(await requestLocale());
  const t = messages.credits;
  return (
    <PageStack>
      <PageTitle>{t.title}</PageTitle>
      <Text>{t.intro}</Text>
      <CompactList>
        {Object.entries(THEME_PHOTOS).map(([theme, { photographer, page }]) => (
          <ListRow key={theme}>
            <RowFacts>
              <Text fontWeight="bold">{messages.profile.themes[theme as keyof typeof THEME_PHOTOS]}</Text>
              <Link href={page} target="_blank" rel="noopener noreferrer">
                {t.photo.replace("{photographer}", () => photographer)}
              </Link>
              <Link href={THEME_PHOTO_LICENCE} target="_blank" rel="noopener noreferrer">
                {t.licence}
              </Link>
            </RowFacts>
          </ListRow>
        ))}
      </CompactList>
    </PageStack>
  );
}
