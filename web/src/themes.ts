import { createSystem, defaultConfig, defineConfig, type SystemContext } from "@chakra-ui/react";
import { cardAnatomy, nativeSelectAnatomy, tabsAnatomy } from "@chakra-ui/react/anatomy";
import type { Theme } from "./chosen-theme.ts";

// Chakra's light and dark conditions are its own: the class "light" or "dark" on <html>, which
// the layout sets (see color-mode.ts).
const base = defineConfig({
  // Scrollbars and form controls of the browser follow the mode too.
  globalCss: {
    html: { colorScheme: "light" },
    "html.dark": { colorScheme: "dark" },
    // Chakra's own placeholder colour, fg.muted at 80%, is too faint for WCAG AA.
    "*::placeholder, *[data-placeholder]": { color: "fg.muted" },
  },
  // Fields of the default size get 16 px text instead of 14 px: Safari on an iPhone zooms in
  // on a focused field with smaller text, and does not zoom back out.
  // The smaller sizes (sm, xs) keep their small text: do not use them for a field.
  theme: {
    // A button that waits for the page (see button.tsx) keeps its normal look for this
    // animation's time, and only then shows Chakra's disabled look.
    keyframes: { pageNotReady: { from: { opacity: 1, cursor: "pointer" } } },
    // The edge of a field is border.control, which has 3:1 against the page and the surfaces (#82).
    recipes: {
      input: { variants: { size: { md: { textStyle: "md" } }, variant: { outline: { borderColor: "border.control" } } } },
      textarea: { variants: { size: { md: { textStyle: "md" } }, variant: { outline: { borderColor: "border.control" } } } },
    },
    slotRecipes: {
      nativeSelect: {
        slots: nativeSelectAnatomy.keys(),
        variants: { size: { md: { field: { textStyle: "md" } } }, variant: { outline: { field: { borderColor: "border.control" } } } },
      },
    },
    // Chakra's light error text, grey focus ring and red edge are too faint on a light page for WCAG AA.
    // The default theme's page is softly tinted, with its surfaces (cards) lighter than the page
    // in both modes. An outline button's edge is its palette's border colour: for grey that of a field.
    semanticTokens: {
      colors: {
        bg: {
          page: { DEFAULT: { value: { _light: "{colors.gray.100}", _dark: "{colors.black}" } }, edge: { value: { _light: "{colors.gray.200}", _dark: "{colors.gray.950}" } } },
          panel: { value: { _light: "{colors.white}", _dark: "{colors.gray.900}" } },
          // A selected row (a leg) in the default theme: darker than a card and than a chip in light mode, a recess below both in
          // dark mode. A holiday theme fills it with a colour of its own palette (holidayConfig).
          selected: { value: { _light: "{colors.gray.300}", _dark: "{colors.black}" } },
        },
        fg: { error: { value: { _light: "{colors.red.700}", _dark: "{colors.red.400}" } } },
        border: { control: { value: { _light: "{colors.gray.500}", _dark: "{colors.gray.500}" } } },
        gray: { focusRing: { value: { _light: "{colors.gray.500}", _dark: "{colors.gray.400}" } }, border: { value: { _light: "{colors.border.control}", _dark: "{colors.border.control}" } } },
        // Chakra's red.500 is too faint on the tinted surfaces of the holiday themes.
        red: { border: { value: { _light: "{colors.red.600}", _dark: "{colors.red.400}" } } },
      },
    },
  },
});

/**
 * How a theme looks apart from its colours and font (FR-74): the corners of controls and
 * surfaces (Chakra's l1, l2 and l3), and as codes the shape and style of a button, the page's
 * background (with a pattern its motif), the style of a surface (the shared card of layout.tsx)
 * and the action label style: whether a row action shows its icon alone or its icon and text
 * (action-button.tsx). The button style is that of the secondary (outline) buttons: an edge, or
 * the same edge around a soft fill of the palette's subtle colour.
 */
export type Look = {
  radii: { l1: string; l2: string; l3: string };
  buttonShape: "pill" | "rounded" | "square";
  buttonStyle: "outline" | "soft";
  background: "plain" | "gradient" | "pattern";
  pattern?: "dots" | "contours" | "canvas";
  surface: "shadow" | "border" | "tint";
  actionLabels: "icon" | "icon-text";
};

/** The colour tokens the page's background is made of: one colour, or two for a gradient or a pattern. */
export const pageColors = ["bg.page", "bg.page.edge"];

// The rounded, ordered look of the default theme.
const roundedLook: Look = { radii: { l1: "sm", l2: "lg", l3: "xl" }, buttonShape: "pill", buttonStyle: "outline", background: "gradient", surface: "shadow", actionLabels: "icon" };

/** Each theme's own look (#99), chosen to fit its mood. */
export const looks: Record<Theme, Look> = {
  default: roundedLook,
  // Very round and soft: pill buttons with a soft fill, cards with a light shadow on a sandy gradient.
  beach: { radii: { l1: "md", l2: "xl", l3: "2xl" }, buttonShape: "pill", buttonStyle: "soft", background: "gradient", surface: "shadow", actionLabels: "icon-text" },
  // Rounded, bordered cards on a quiet pattern of dots, the row actions as icons.
  forest: { radii: { l1: "sm", l2: "md", l3: "lg" }, buttonShape: "rounded", buttonStyle: "outline", background: "pattern", pattern: "dots", surface: "border", actionLabels: "icon" },
  // Tight corners, bordered cards on cool contour lines, the row actions as icons.
  mountains: { radii: { l1: "xs", l2: "sm", l3: "md" }, buttonShape: "rounded", buttonStyle: "outline", background: "pattern", pattern: "contours", surface: "border", actionLabels: "icon" },
  // Soft: pill buttons with a soft fill, round bordered cards on a warm gradient.
  sunset: { radii: { l1: "sm", l2: "lg", l3: "2xl" }, buttonShape: "pill", buttonStyle: "soft", background: "gradient", surface: "border", actionLabels: "icon-text" },
  // Rounded, tinted blocks on a canvas weave.
  camping: { radii: { l1: "sm", l2: "md", l3: "xl" }, buttonShape: "rounded", buttonStyle: "outline", background: "pattern", pattern: "canvas", surface: "tint", actionLabels: "icon-text" },
  // Rounded, light shadows and soft buttons on a blue gradient, the row actions as icons.
  river: { radii: { l1: "md", l2: "lg", l3: "xl" }, buttonShape: "rounded", buttonStyle: "soft", background: "gradient", surface: "shadow", actionLabels: "icon" },
  // Square: square buttons and tinted blocks with small corners on a dune gradient.
  desert: { radii: { l1: "none", l2: "xs", l3: "sm" }, buttonShape: "square", buttonStyle: "outline", background: "gradient", surface: "tint", actionLabels: "icon-text" },
  // The themes of #105, mostly calmer and flatter: a plain page.
  // Fresh and calm: round pill buttons, bordered cards on a plain page, the row actions as icons.
  coast: { radii: { l1: "md", l2: "xl", l3: "2xl" }, buttonShape: "pill", buttonStyle: "outline", background: "plain", surface: "border", actionLabels: "icon" },
  // Refined: pill buttons with a soft fill, tinted blocks on a plain page.
  vineyard: { radii: { l1: "sm", l2: "lg", l3: "xl" }, buttonShape: "pill", buttonStyle: "soft", background: "plain", surface: "tint", actionLabels: "icon-text" },
  // Earthy: pill buttons, tinted blocks on a soft pattern of dots, the row actions as icons.
  safari: { radii: { l1: "sm", l2: "md", l3: "lg" }, buttonShape: "pill", buttonStyle: "outline", background: "pattern", pattern: "dots", surface: "tint", actionLabels: "icon" },
  // Crisp: rounded buttons, cards with a light shadow on a plain page.
  city: { radii: { l1: "sm", l2: "md", l3: "lg" }, buttonShape: "rounded", buttonStyle: "outline", background: "plain", surface: "shadow", actionLabels: "icon-text" },
  // Cool and clear: rounded soft buttons, tinted blocks on a plain page, the row actions as icons.
  winter: { radii: { l1: "md", l2: "lg", l3: "xl" }, buttonShape: "rounded", buttonStyle: "soft", background: "plain", surface: "tint", actionLabels: "icon" },
  // Elegant: square buttons, cards with a light shadow on a plain page, the row actions as icons.
  night: { radii: { l1: "xs", l2: "sm", l3: "md" }, buttonShape: "square", buttonStyle: "outline", background: "plain", surface: "shadow", actionLabels: "icon" },
  // Bold: square soft buttons, bordered cards with small corners on a plain page.
  roadtrip: { radii: { l1: "none", l2: "xs", l3: "sm" }, buttonShape: "square", buttonStyle: "soft", background: "plain", surface: "border", actionLabels: "icon-text" },
  // Still: square buttons, bordered cards on a gradient from mint to lavender, the row actions as icons.
  aurora: { radii: { l1: "xs", l2: "sm", l3: "md" }, buttonShape: "square", buttonStyle: "outline", background: "gradient", surface: "border", actionLabels: "icon" },
};

const buttonRadius = { pill: "full", rounded: "l2", square: "none" } as const;
// A soft secondary button: the outline button's edge (3:1 against the surfaces and the page) around a fill of the palette's
// subtle colour.
const buttonStyles = {
  outline: {},
  soft: { bg: "colorPalette.subtle", color: "colorPalette.fg", _hover: { bg: "colorPalette.muted" }, _expanded: { bg: "colorPalette.muted" } },
} as const;
// Chakra's own card variants: a shadow, a border, or a tint (bg.muted) instead of the panel colour.
const surfaceVariant = { shadow: "elevated", border: "outline", tint: "subtle" } as const;
const surfaceColor = { shadow: "bg.panel", border: "bg.panel", tint: "bg.muted" } as const;
const page = "{colors.bg.page}";
const edge = "{colors.bg.page.edge}";
// The motifs of a pattern, in the edge colour on the page's colour; quiet, as text stands on them.
const patterns = {
  dots: { bgImage: `radial-gradient(${edge} 1.5px, transparent 2px), radial-gradient(${edge} 1.5px, transparent 2px)`, bgSize: "1.5rem 1.5rem", bgPosition: "0 0, 0.75rem 0.75rem" },
  contours: { bgImage: `repeating-radial-gradient(ellipse at 85% 0%, transparent 0 22px, ${edge} 22px 23px)` },
  canvas: { bgImage: `repeating-linear-gradient(0deg, ${edge} 0 1px, transparent 1px 8px), repeating-linear-gradient(90deg, ${edge} 0 1px, transparent 1px 8px)` },
} as const;
const pageBackground = (look: Look) =>
  ({
    plain: {},
    // One screen high, over the edge colour: on a page longer than the screen it ends in the colour below it, without a band.
    gradient: { bgImage: `linear-gradient(to bottom, ${page}, ${edge}), linear-gradient(${edge}, ${edge})`, bgSize: "100% 100vh, auto", bgRepeat: "no-repeat" },
    pattern: patterns[look.pattern ?? "dots"],
  })[look.background];

/** The Chakra config of a look: tokens and recipes, so every screen takes it without code of its own. */
function lookConfig(look: Look) {
  const { radii, buttonShape, buttonStyle, surface } = look;
  return defineConfig({
    globalCss: { html: { bg: "bg.page", ...pageBackground(look) } },
    theme: {
      semanticTokens: {
        radii: Object.fromEntries(Object.entries(radii).map(([name, radius]) => [name, { value: `{radii.${radius}}` }])),
        // The colour of the surface, for what must match it (the edge of the timeline strip's marker).
        colors: { bg: { card: { value: { _light: `{colors.${surfaceColor[surface]}}`, _dark: `{colors.${surfaceColor[surface]}}` } } } },
      },
      recipes: { button: { base: { borderRadius: buttonRadius[buttonShape] }, variants: { variant: { outline: buttonStyles[buttonStyle] } } } },
      slotRecipes: {
        card: {
          slots: cardAnatomy.keys(),
          defaultVariants: { variant: surfaceVariant[surface] },
          // A light shadow; a tinted card in a tinted card (a stay on the timeline) as a lighter block, apart from the tint around it.
          variants: { variant: { elevated: { root: { boxShadow: "sm" } }, subtle: { root: { "& .chakra-card__root": { bg: "bg.subtle" } } } } },
        },
        // Tabs in the buttons' shape, the chosen one filled: with the palette's muted colour, as the
        // subtle one can be the colour of the page itself.
        tabs: {
          slots: tabsAnatomy.keys(),
          defaultVariants: { variant: "subtle" },
          variants: { variant: { subtle: { trigger: { borderRadius: buttonRadius[buttonShape], _selected: { bg: "colorPalette.muted" } } } } },
        },
      },
    },
  });
}

/** A colour as [light mode, dark mode]. */
type Pair = [string, string];

/**
 * A holiday theme: the heading font, the page's colours, and the accent: the palette of buttons
 * and other controls. Only these tokens: the base colours (teal.600 and so on) stay Chakra's,
 * so the map's markers, lines and reachability area look the same on the light tiles.
 */
type HolidayTheme = {
  font: string;
  /**
   * How much larger than Chakra's sizes the headings are, for a font whose lowercase letters are
   * small (a small x-height): so its headings read as large as those of the other themes. Body text
   * and fields keep their size.
   */
  headingScale?: number;
  bg: Pair;
  /** The colour of a card (bg.panel): apart from the page's, also in dark mode, where a shadow hardly shows. */
  panel: Pair;
  bgSubtle: Pair;
  bgMuted: Pair;
  fg: Pair;
  fgMuted: Pair;
  border: Pair;
  /**
   * The fill of a selected row (a leg, bg.selected) as references to the theme's own colours; when left out, its border colour.
   * Where that is too close to the card or the chips, or too dark for the text (themes.test.ts), another colour of the theme.
   */
  selected?: Pair;
  accent: { solid: Pair; contrast: Pair; fg: Pair; subtle: Pair; muted: Pair; emphasized: Pair };
};

const holidayThemes: Record<Exclude<Theme, "default">, HolidayTheme> = {
  beach: {
    font: "Fredoka",
    bg: ["#fffaf0", "#0d1a1f"],
    panel: ["#ffffff", "#182d34"],
    bgSubtle: ["#fcf1dc", "#12232a"],
    bgMuted: ["#f6e6c8", "#1a2f37"],
    fg: ["#1f2a30", "#f3ede2"],
    fgMuted: ["#5a5148", "#b9b0a2"],
    border: ["#ead9b8", "#2a4048"],
    accent: {
      solid: ["#0b6e7f", "#5fd0dc"],
      contrast: ["#ffffff", "#062226"],
      fg: ["#0a5966", "#7fdbe5"],
      subtle: ["#dff3f5", "#12323a"],
      muted: ["#bfe6ea", "#1a4650"],
      emphasized: ["#9fd8de", "#235a66"],
    },
  },
  forest: {
    font: "Bitter",
    bg: ["#f7faf5", "#0e1610"],
    panel: ["#ffffff", "#1a2a20"],
    bgSubtle: ["#ecf3e8", "#142019"],
    bgMuted: ["#dfead8", "#1c2c22"],
    fg: ["#1b2a1e", "#e9f2e6"],
    fgMuted: ["#4f5f52", "#a9bba9"],
    border: ["#d3e0cc", "#2b3d30"],
    accent: {
      solid: ["#2f6b3a", "#7cc58a"],
      contrast: ["#ffffff", "#0b1f10"],
      fg: ["#285c32", "#93d39f"],
      subtle: ["#e2efe0", "#17301e"],
      muted: ["#c9e2c6", "#20422a"],
      emphasized: ["#a9d1a6", "#2a5436"],
    },
  },
  mountains: {
    font: "Oswald",
    bg: ["#f8f9fb", "#0f141b"],
    panel: ["#ffffff", "#1c2530"],
    bgSubtle: ["#eef1f5", "#151c26"],
    bgMuted: ["#e1e6ee", "#1e2733"],
    fg: ["#1a202c", "#e8edf4"],
    fgMuted: ["#4a5568", "#a7b2c2"],
    border: ["#d5dbe5", "#2c3646"],
    accent: {
      solid: ["#3b5b8c", "#8fb0e0"],
      contrast: ["#ffffff", "#0e1a2c"],
      fg: ["#2f4a73", "#a6c1e8"],
      subtle: ["#e3eaf5", "#18243a"],
      muted: ["#c9d6ea", "#22324d"],
      emphasized: ["#aabfdf", "#2d4163"],
    },
  },
  sunset: {
    font: "Playfair Display",
    bg: ["#fff8f3", "#1a1014"],
    panel: ["#ffffff", "#2c1b22"],
    bgSubtle: ["#fdeee4", "#22151b"],
    bgMuted: ["#f9dfcf", "#2e1c24"],
    fg: ["#2a1a1f", "#f8e9e4"],
    fgMuted: ["#66494f", "#c7aaa8"],
    border: ["#f0d3c2", "#43303a"],
    // Light: the border is too close to the chips.
    selected: ["{colors.bg.muted}", "{colors.border}"],
    accent: {
      solid: ["#a8432a", "#f2a36b"],
      contrast: ["#ffffff", "#2a1208"],
      fg: ["#8f3622", "#f5b386"],
      subtle: ["#fbe4da", "#3a1f18"],
      muted: ["#f6cdbb", "#4d2a1f"],
      emphasized: ["#efb399", "#623628"],
    },
  },
  camping: {
    font: "Caveat",
    // Caveat's x-height is 0.70 of the standard font's.
    headingScale: 1.4,
    bg: ["#faf7f2", "#17130e"],
    panel: ["#ffffff", "#282119"],
    bgSubtle: ["#f5f0e8", "#1f1a13"],
    bgMuted: ["#eee6d9", "#2a231a"],
    fg: ["#2a2118", "#f1e8db"],
    fgMuted: ["#5e5244", "#b8aa96"],
    border: ["#dccfbb", "#3d3326"],
    accent: {
      solid: ["#8a4b16", "#e0a060"],
      contrast: ["#ffffff", "#22150a"],
      fg: ["#74400f", "#e8b37d"],
      subtle: ["#f5e6d6", "#33240f"],
      muted: ["#ebd0b3", "#463216"],
      emphasized: ["#ddb68c", "#5b411d"],
    },
  },
  river: {
    font: "Josefin Sans",
    bg: ["#f5f9fc", "#0b1520"],
    panel: ["#ffffff", "#162635"],
    bgSubtle: ["#e9f2f9", "#101d2b"],
    bgMuted: ["#d7e7f3", "#172838"],
    fg: ["#10202e", "#e5f0f9"],
    fgMuted: ["#44596b", "#9fb4c7"],
    border: ["#cadceb", "#253a4f"],
    // Light: the border is too close to the chips.
    selected: ["{colors.bg.muted}", "{colors.border}"],
    accent: {
      solid: ["#1f5f99", "#6fb2ec"],
      contrast: ["#ffffff", "#06192b"],
      fg: ["#1a5186", "#8cc2f0"],
      subtle: ["#e0edf8", "#132a40"],
      muted: ["#c3dcf1", "#1b3a57"],
      emphasized: ["#a3c9ea", "#244b70"],
    },
  },
  desert: {
    font: "Cinzel",
    bg: ["#fcf8f1", "#1a120c"],
    panel: ["#ffffff", "#2c1f16"],
    bgSubtle: ["#f6ecdc", "#221811"],
    bgMuted: ["#eedcc2", "#2e2117"],
    fg: ["#2b1d12", "#f6eadb"],
    fgMuted: ["#65503c", "#c4ad93"],
    border: ["#e5d2b5", "#44331f"],
    // Light: the border is too close to the tinted card; a lighter block.
    selected: ["{colors.bg.subtle}", "{colors.border}"],
    accent: {
      solid: ["#a24a24", "#e4925f"],
      contrast: ["#ffffff", "#2a1206"],
      fg: ["#8a3d1c", "#eba679"],
      subtle: ["#f8e3d6", "#3a2014"],
      muted: ["#f0c9b2", "#4d2b1a"],
      emphasized: ["#e6ac8a", "#633823"],
    },
  },
  coast: {
    font: "Libre Baskerville",
    bg: ["#f4f8f7", "#08120f"],
    panel: ["#ffffff", "#14231f"],
    bgSubtle: ["#eaf2f0", "#0d1916"],
    bgMuted: ["#dce9e6", "#172824"],
    fg: ["#13211f", "#e6f2ef"],
    fgMuted: ["#45575a", "#9fb7b1"],
    border: ["#d0e0dc", "#263b36"],
    accent: {
      solid: ["#0e6b5c", "#5ccab4"],
      contrast: ["#ffffff", "#04211b"],
      fg: ["#0b5a4d", "#7dd6c4"],
      subtle: ["#def1ec", "#10302a"],
      muted: ["#bfe3da", "#174238"],
      emphasized: ["#9dd2c5", "#1f5649"],
    },
  },
  vineyard: {
    font: "Cormorant Garamond",
    // Cormorant Garamond's x-height is 0.75 of the standard font's.
    headingScale: 1.35,
    bg: ["#fbf8f5", "#150e10"],
    panel: ["#ffffff", "#261a1e"],
    bgSubtle: ["#f5eee8", "#1d1316"],
    bgMuted: ["#ede2da", "#2a1c21"],
    fg: ["#2a1a1e", "#f3e9ec"],
    fgMuted: ["#5f4a4f", "#c0a9b0"],
    border: ["#e2d3cb", "#3e2c32"],
    accent: {
      solid: ["#7a2340", "#c9a0d6"],
      contrast: ["#ffffff", "#24102b"],
      fg: ["#6c1f39", "#d7b8e2"],
      subtle: ["#f6e4ea", "#2c1b33"],
      muted: ["#ecc9d5", "#3b2445"],
      emphasized: ["#dea9bb", "#4e2f5b"],
    },
  },
  safari: {
    font: "Zilla Slab",
    bg: ["#faf7ef", "#13120b"],
    panel: ["#ffffff", "#222015"],
    bgSubtle: ["#f1ead6", "#1a1910"],
    bgMuted: ["#e9e1ca", "#26241a"],
    fg: ["#262414", "#f1eedf"],
    fgMuted: ["#57523b", "#b6b096"],
    border: ["#dcd3b6", "#38351f"],
    accent: {
      solid: ["#5b6324", "#c2cc7a"],
      contrast: ["#ffffff", "#1a1d06"],
      fg: ["#4c531d", "#d0d892"],
      subtle: ["#eef0dc", "#252a12"],
      muted: ["#dbe0b8", "#333a19"],
      emphasized: ["#c5cd94", "#434c21"],
    },
  },
  city: {
    font: "Manrope",
    bg: ["#f4f5f7", "#0d0e12"],
    panel: ["#ffffff", "#1a1c23"],
    bgSubtle: ["#eceef2", "#13151a"],
    bgMuted: ["#e2e5eb", "#1f222a"],
    fg: ["#16181d", "#eceef3"],
    fgMuted: ["#4b5160", "#a4a9b6"],
    border: ["#d9dde4", "#2c3039"],
    accent: {
      solid: ["#4338ca", "#a5a8f5"],
      contrast: ["#ffffff", "#12114a"],
      fg: ["#3730a3", "#b9bbf7"],
      subtle: ["#e8e8fb", "#1e1d4a"],
      muted: ["#d0d0f6", "#2a2961"],
      emphasized: ["#b2b1ef", "#37367c"],
    },
  },
  winter: {
    font: "Raleway",
    bg: ["#f6f9fb", "#0c1217"],
    panel: ["#ffffff", "#182129"],
    bgSubtle: ["#edf2f6", "#111920"],
    bgMuted: ["#e1e9ef", "#1b252e"],
    fg: ["#14202b", "#e9f0f5"],
    fgMuted: ["#475867", "#a2b3c0"],
    border: ["#d3dde5", "#2a3742"],
    // The border is too close to the tinted card (light) and the chips (dark): a lighter block, and a recess.
    selected: ["{colors.bg.panel}", "{colors.bg.subtle}"],
    accent: {
      solid: ["#2f4858", "#a8c7da"],
      contrast: ["#ffffff", "#0c1b25"],
      fg: ["#2a4050", "#bcd5e4"],
      subtle: ["#e3ecf2", "#172632"],
      muted: ["#c9d9e4", "#213443"],
      emphasized: ["#a9c1d1", "#2c4456"],
    },
  },
  night: {
    font: "Space Grotesk",
    bg: ["#f5f5f7", "#08090f"],
    panel: ["#ffffff", "#151826"],
    bgSubtle: ["#ededf1", "#0e1019"],
    bgMuted: ["#e3e3ea", "#191c2b"],
    fg: ["#15151f", "#ecedf3"],
    fgMuted: ["#4a4a5c", "#a7aabd"],
    border: ["#d8d8e2", "#282c40"],
    accent: {
      solid: ["#1f2a52", "#e0c06e"],
      contrast: ["#ffffff", "#1d1505"],
      fg: ["#1f2a52", "#e8cd8a"],
      subtle: ["#e6e8f2", "#2a2414"],
      muted: ["#cdd2e6", "#3a321b"],
      emphasized: ["#aab2d4", "#4d4224"],
    },
  },
  roadtrip: {
    font: "Barlow Condensed",
    bg: ["#f6f5f2", "#111110"],
    panel: ["#ffffff", "#1e1d1b"],
    bgSubtle: ["#eeece7", "#171715"],
    bgMuted: ["#e4e1da", "#23221f"],
    fg: ["#1c1b19", "#f1efe9"],
    fgMuted: ["#504c45", "#b3ada2"],
    border: ["#d6d2c9", "#34322d"],
    accent: {
      solid: ["#8a6200", "#f0c24b"],
      contrast: ["#ffffff", "#221800"],
      fg: ["#6e4e00", "#f4d06f"],
      subtle: ["#f6ecd3", "#2e2610"],
      muted: ["#ecd9a8", "#403416"],
      emphasized: ["#dfc27a", "#57461c"],
    },
  },
  aurora: {
    font: "Outfit",
    bg: ["#f1f8f6", "#080b16"],
    panel: ["#ffffff", "#1e233a"],
    bgSubtle: ["#ece8f8", "#0b1a1c"],
    bgMuted: ["#e3def3", "#1b1f33"],
    fg: ["#17152a", "#ecebf7"],
    fgMuted: ["#4d4866", "#aaa7c4"],
    border: ["#d9d4ea", "#2b2f48"],
    accent: {
      solid: ["#6b3fa0", "#b79cf0"],
      contrast: ["#ffffff", "#1a0d33"],
      fg: ["#5b3390", "#c7b2f4"],
      subtle: ["#efe8f8", "#22173f"],
      muted: ["#ddd0f1", "#2f2056"],
      emphasized: ["#c6b2e7", "#3e2b70"],
    },
  },
};

const token = ([light, dark]: Pair) => ({ value: { _light: light, _dark: dark } });

/**
 * The red of delete and remove in the holiday themes (error text, fg.error, keeps the base red on purpose: it is a message,
 * not a control, and needs no likeness to or difference from the accent): a crimson, set apart from the warm accents (sunset, desert, camping)
 * as well as the cool ones, where Chakra's red is close to a rust or terracotta accent.
 */
const danger = {
  solid: ["#be123c", "#e11d48"],
  fg: ["#a3123f", "#fda4af"],
  border: ["#be123c", "#fb7185"],
  subtle: ["#ffe4e6", "#3b0a17"],
  muted: ["#fecdd3", "#5c1027"],
  emphasized: ["#fda4af", "#881337"],
} satisfies Record<string, Pair>;

/** The heading recipe's sizes, each its Chakra text style's size and line height times `scale`. */
function scaledHeadingSizes(scale: number) {
  const { recipes, textStyles, tokens } = defaultConfig.theme!;
  const rem = (value: string) => `${+(parseFloat(value) * scale).toFixed(4)}rem`;
  return Object.fromEntries(
    Object.entries(recipes!.heading!.variants!.size!).map(([size, { textStyle }]) => {
      const style = textStyles![textStyle as string]!.value as { fontSize: string; lineHeight: string };
      return [size, { fontSize: rem(tokens!.fontSizes![style.fontSize]!.value as string), lineHeight: rem(style.lineHeight) }];
    }),
  );
}

/** The Chakra config of a holiday theme, on top of the base config. */
function holidayConfig({ font, headingScale, bg, panel, bgSubtle, bgMuted, fg, fgMuted, border, selected = ["{colors.border}", "{colors.border}"], accent }: HolidayTheme) {
  return defineConfig({
    // Every control without a palette of its own takes the accent instead of gray.
    globalCss: { html: { colorPalette: "accent" } },
    theme: {
      tokens: { fonts: { heading: { value: `"${font}", ${defaultConfig.theme?.tokens?.fonts?.body?.value}` } } },
      ...(headingScale && { recipes: { heading: { variants: { size: scaledHeadingSizes(headingScale) } } } }),
      semanticTokens: {
        colors: {
          bg: { DEFAULT: token(bg), subtle: token(bgSubtle), muted: token(bgMuted), panel: token(panel), selected: token(selected), page: { DEFAULT: token(bg), edge: token(bgSubtle) } },
          fg: { DEFAULT: token(fg), muted: token(fgMuted) },
          border: { DEFAULT: token(border), control: token(fgMuted) },
          accent: {
            ...Object.fromEntries(Object.entries(accent).map(([name, pair]) => [name, token(pair)])),
            focusRing: token(accent.solid),
            border: token(accent.solid),
          },
          red: { ...Object.fromEntries(Object.entries(danger).map(([name, pair]) => [name, token(pair)])), focusRing: token(danger.border) },
        },
      },
    },
  });
}

const systems = new Map<Theme, SystemContext>();

const makeSystem = (theme: Theme, look: Look) =>
  theme === "default"
    ? createSystem(defaultConfig, base, lookConfig(look))
    : createSystem(defaultConfig, base, lookConfig(look), holidayConfig(holidayThemes[theme]));

/**
 * The Chakra system of a theme, made the first time it is asked for. With `look`, the theme's
 * colours in another look, made anew each time: for a look no theme has yet.
 */
export function themeSystem(theme: Theme, look?: Look): SystemContext {
  if (look) return makeSystem(theme, look);
  let system = systems.get(theme);
  if (!system) {
    system = makeSystem(theme, looks[theme]);
    systems.set(theme, system);
  }
  return system;
}
