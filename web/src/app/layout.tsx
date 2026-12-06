import { headers } from "next/headers";
import type { ReactNode } from "react";
import { AppShell } from "../components/app-shell.tsx";
import { PageReady } from "../components/page-ready.tsx";
import { Provider } from "../components/provider.tsx";
import { chosenColorMode, followDeviceScript } from "../color-mode.ts";
import { messagesFor } from "../messages.ts";
import { requestLocale, requestUser } from "../request-locale.ts";
import { chosenTheme } from "../chosen-theme.ts";

export async function generateMetadata() {
  return { title: messagesFor(await requestLocale()).app.name };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await requestLocale();
  // When the API cannot say, the frame is that of a visitor: the page itself says why (see proxy.ts).
  const answer = await requestUser();
  const user = answer === "unavailable" ? null : answer;
  const colorMode = chosenColorMode(user?.colorMode);
  // The page's CSP nonce, set by the proxy (proxy.ts).
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    // The script changes the class before React starts, which React must leave alone.
    <html lang={locale} className={colorMode} suppressHydrationWarning>
      {!colorMode && (
        <head>
          <script nonce={nonce} dangerouslySetInnerHTML={{ __html: followDeviceScript }} />
        </head>
      )}
      <body>
        <Provider theme={chosenTheme(user?.theme)}>
          <AppShell messages={messagesFor(locale)} user={user}>{children}</AppShell>
        </Provider>
        <PageReady />
      </body>
    </html>
  );
}
