import { Box, Flex, Link, Text } from "@chakra-ui/react";
import type { CurrentUser } from "@holiday-planner/shared";
import NextLink from "next/link";
import type { ReactNode } from "react";
import type { Messages } from "../messages.ts";
import { AppLogo } from "./app-logo.tsx";
import { LogoutButton } from "./logout-button.tsx";
import { TripsLink } from "./trips-link.tsx";

/** The frame of every page: header with the app name, navigation, and the page's content. */
export function AppShell({
  messages,
  user,
  children,
}: {
  messages: Messages;
  /** The logged-in user, or null for an anonymous visitor. */
  user: CurrentUser | null;
  children: ReactNode;
}) {
  return (
    <Flex
      direction="column"
      minH="100dvh"
      // A page that marks itself with data-fill-screen (the trip's page) gets the window's height
      // on a wide screen, and all of its width: it scrolls inside its own parts, not as a whole.
      css={{
        "&:has([data-fill-screen])": { h: { lg: "100dvh" } },
        "&:has([data-fill-screen]) > main": { maxW: { lg: "none" }, display: { lg: "flex" }, flexDirection: "column", minH: { lg: "0" } },
      }}
    >
      <Flex
        as="header"
        align="center"
        justify="space-between"
        wrap="wrap"
        // On a phone smaller and closer together, so the name and the menu stay on one line, and an admin's menu under it.
        // Its links are as high as a button, to tap.
        columnGap={{ base: "1.5", md: "4" }}
        rowGap="1"
        px="4"
        py="2"
        bg="bg.subtle"
        borderBottomWidth="1px"
      >
        <Link asChild fontWeight="bold" gap={{ base: "1", md: "1.5" }} fontSize={{ base: "sm", md: "lg" }}>
          <NextLink href="/">
            <AppLogo size={24} />
            {messages.app.name}
          </NextLink>
        </Link>
        {/* A visitor who is not logged in has nowhere to go but the page he is on. */}
        {user && (
          <Flex as="nav" aria-label={messages.shell.navigation} align="center" wrap="wrap" columnGap={{ base: "1.5", md: "4" }} rowGap="1" css={{ "& a": { minH: "9", textStyle: { base: "sm", md: "md" } }, "& button": { mdDown: { px: "3" } } }}>
            <TripsLink label={messages.trips.title} />
            <Link asChild>
              <NextLink href="/profile">{messages.profile.title}</NextLink>
            </Link>
            {user.isAdmin && (
              <>
                <Link asChild>
                  <NextLink href="/users">{messages.users.title}</NextLink>
                </Link>
                <Link asChild>
                  <NextLink href="/categories">{messages.categories.title}</NextLink>
                </Link>
                <Link asChild>
                  <NextLink href="/status">{messages.status.title}</NextLink>
                </Link>
                <Link asChild>
                  <NextLink href="/changelog">{messages.changelog.title}</NextLink>
                </Link>
              </>
            )}
            <LogoutButton label={messages.shell.logout} errorMessage={messages.errors.unknown} />
          </Flex>
        )}
      </Flex>
      <Box as="main" flex="1" w="full" maxW="5xl" mx="auto" p="4">
        {/* Without JavaScript the buttons never become ready (see button.tsx). */}
        <noscript>
          <Text color="fg.error" mb="4">
            {messages.app.needsJavaScript}
          </Text>
        </noscript>
        {children}
      </Box>
    </Flex>
  );
}
