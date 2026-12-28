"use client";

import { Box, Image, type BoxProps } from "@chakra-ui/react";
import { useState } from "react";
import { refireEarlyError } from "./layout.tsx";

/**
 * The fill of the strip while its picture loads: the theme's own muted colour, which stands apart from the card in both
 * modes (themes.test.ts), so a slow picture reads as a picture to come and not as empty space (#143).
 */
export const loadingFill = "colorPalette.muted";

/**
 * A header image (FR-82) as a strip of the size given, showing the picture at `position` (CSS object-position), so nothing around it moves while it loads;
 * decoded off the main thread and, with `lazy`, loaded only when it comes near the screen. It is
 * decoration: the trip's name is next to it as text. A picture that cannot be loaded takes the
 * strip away, with what is on it (`children`, laid over the picture), and calls `onBroken`.
 */
export function HeaderImage({ src, position, lazy, onBroken, children, ...props }: { src: string; position: string; lazy?: boolean; onBroken?: () => void } & BoxProps) {
  const [broken, setBroken] = useState<string | null>(null);
  if (broken === src) return null;
  return (
    <Box position="relative" overflow="hidden" flexShrink="0" {...props} bg={loadingFill}>
      <Image
        ref={refireEarlyError}
        src={src}
        alt=""
        loading={lazy ? "lazy" : undefined}
        decoding="async"
        w="full"
        h="full"
        objectFit="cover"
        objectPosition={position}
        onError={() => {
          setBroken(src);
          onBroken?.();
        }}
      />
      {children}
    </Box>
  );
}
