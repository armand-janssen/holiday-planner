"use client";

import { ChakraProvider } from "@chakra-ui/react";
import createCache from "@emotion/cache";
import { CacheProvider } from "@emotion/react";
// The heading fonts of the themes, served by this app, one file per script (latin, latin-ext, ...).
// A browser downloads only the files of the font the page's headings use, for the letters they hold.
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/bitter/600.css";
import "@fontsource/caveat/600.css";
import "@fontsource/cinzel/600.css";
import "@fontsource/cormorant-garamond/600.css";
import "@fontsource/fredoka/600.css";
import "@fontsource/josefin-sans/600.css";
import "@fontsource/libre-baskerville/600.css";
import "@fontsource/manrope/600.css";
import "@fontsource/oswald/600.css";
import "@fontsource/outfit/600.css";
import "@fontsource/playfair-display/600.css";
import "@fontsource/raleway/600.css";
import "@fontsource/space-grotesk/600.css";
import "@fontsource/zilla-slab/600.css";
import { useServerInsertedHTML } from "next/navigation";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { Theme } from "../chosen-theme.ts";
import { looks, themeSystem, type Look } from "../themes.ts";

/**
 * Collects the styles made while the server renders and lets Next.js put them in the HTML
 * itself. Without it Emotion writes <style> tags between the elements, and the browser then
 * sometimes rejects the server's HTML (a hydration error). This is the setup from the Chakra
 * UI guide for the Next.js App Router.
 */
function useStyleCache() {
  const [{ cache, flush }] = useState(() => {
    const cache = createCache({ key: "css" });
    cache.compat = true;
    const insert = cache.insert;
    let inserted: string[] = [];
    cache.insert = (...args) => {
      const name = args[1].name;
      if (cache.inserted[name] === undefined) inserted.push(name);
      return insert(...args);
    };
    const flush = () => {
      const names = inserted;
      inserted = [];
      return names;
    };
    return { cache, flush };
  });

  useServerInsertedHTML(() => {
    const names = flush();
    if (names.length === 0) return null;
    return (
      <style
        data-emotion={`${cache.key} ${names.join(" ")}`}
        dangerouslySetInnerHTML={{ __html: names.map((name) => cache.inserted[name]).join("") }}
      />
    );
  });

  return cache;
}

// Rendered with the page on the server too, so its HTML already has the right form.
const ActionLabels = createContext<Look["actionLabels"]>(looks.default.actionLabels);

/** The action label style of the theme (FR-74): whether a row action shows its icon alone or its icon and text. */
export const useActionLabels = () => useContext(ActionLabels);

/**
 * Chakra UI for everything inside it, in the colours, heading font and look of `theme` (by default
 * the default theme); with `look`, in another look than the theme's own (a look no theme has yet).
 * `look` is for tests: it builds a new, uncached system on every render.
 */
export function Provider({ theme = "default", look, children }: { theme?: Theme; look?: Look; children: ReactNode }) {
  const cache = useStyleCache();
  return (
    <CacheProvider value={cache}>
      <ChakraProvider value={themeSystem(theme, look)}>
        <ActionLabels value={(look ?? looks[theme]).actionLabels}>{children}</ActionLabels>
      </ChakraProvider>
    </CacheProvider>
  );
}
