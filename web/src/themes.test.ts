// The contrast check covers text, solid fills, focus rings and the borders of controls (#82),
// on the page's background and on the surfaces (cards).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { THEMES } from "@holiday-planner/shared";
import type { SystemContext } from "@chakra-ui/react";
import { describe, expect, test } from "vitest";
import { chosenTheme } from "./chosen-theme.ts";
import { chipFill, selectedFill, stripColors } from "./components/layout.tsx";
import { loadingFill } from "./components/header-image.tsx";
import { creditBand } from "./components/trip-header.tsx";
import { looks, pageColors, themeSystem, type Look } from "./themes.ts";

/** WCAG 2 contrast ratio of two colours written as #rrggbb, from 1 (none) to 21 (black on white). */
function contrast(one: string, other: string) {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => {
      const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/** CIE76 colour difference (ΔE*ab) of two colours written as #rrggbb: 0 for the same colour, about 2.3 just noticeable. */
function difference(one: string, other: string) {
  const lab = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => {
      const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const [x, y, z] = [(0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883].map(f);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const [a, b] = [lab(one), lab(other)];
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

test("the colour difference agrees with known values", () => {
  expect(difference("#ffffff", "#ffffff")).toBe(0);
  // White against black is 100 in lightness alone; pure red against pure green is about 170.
  expect(difference("#ffffff", "#000000")).toBeCloseTo(100, 0);
  expect(difference("#ff0000", "#00ff00")).toBeCloseTo(170.6, 0);
});

test("the contrast ratio agrees with the WCAG examples", () => {
  expect(contrast("#000000", "#ffffff")).toBeCloseTo(21);
  expect(contrast("#ffffff", "#ffffff")).toBeCloseTo(1);
  // The well-known grey that just misses 4.5:1 on white, in either order.
  expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  expect(contrast("#ffffff", "#777777")).toBeCloseTo(4.48, 2);
});

type Mode = "_light" | "_dark";

/** The colour, as #rrggbb, that a colour token of the theme's Chakra system has in a mode. */
function color(theme: string, name: string, mode: Mode): string {
  const system = themeSystem(chosenTheme(theme));
  const token = system.tokens.getByName(`colors.${name}`);
  if (!token) throw new Error(`no colour token ${name}`);
  const value = (token.extensions.conditions?.[mode] ?? token.value) as string;
  const reference = /^\{colors\.(.+)\}$/.exec(value);
  if (reference) return color(theme, reference[1], mode);
  const hex = value === "white" ? "#ffffff" : value.toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(hex)) throw new Error(`${name} is ${value}, not a colour this test can read`);
  return hex;
}

type Rules = { [selector: string]: string | Rules };

/** The declarations of the first rule in the global CSS of the theme (or of a Chakra system), as Chakra makes it, whose selector matches. */
function globalRule(theme: string | SystemContext, selector: RegExp): Record<string, string> {
  const find = (rules: Rules): Rules | undefined => {
    for (const [key, value] of Object.entries(rules)) {
      if (typeof value !== "object") continue;
      if (selector.test(key)) return value;
      const found = find(value);
      if (found) return found;
    }
  };
  const system = typeof theme === "string" ? themeSystem(chosenTheme(theme)) : theme;
  const rule = find(system.getGlobalCss() as Rules);
  if (!rule) throw new Error(`no global rule for ${selector}`);
  return rule as Record<string, string>;
}

/** The colour palette that buttons and other controls without one of their own get on the page. */
function palette(theme: string) {
  const solid = globalRule(theme, /^&?html$/)["--chakra-colors-color-palette-solid"];
  return /^var\(--chakra-colors-(.+)-solid\)$/.exec(solid ?? "")?.[1];
}

const backgrounds = ["bg", "bg.subtle", "bg.muted", "bg.panel"];

const buttonRadius = { pill: "full", rounded: "l2", square: "none" };

/**
 * The colour tokens the page's background (the html rule) is painted with, and whether it holds a
 * colour that is not a token.
 */
function pagePaint(theme: string | SystemContext) {
  const page = globalRule(theme, /^&?html$/);
  const painted = [page.background, page.backgroundColor, page.backgroundImage].join(" ");
  const tokens = new Set([...painted.matchAll(/var\(--chakra-colors-([a-z0-9-]+)\)/g)].map((found) => found[1]));
  return { tokens, literal: /#|rgb|hsl/.test(painted) };
}

/** The background colour of the theme's surface (the shared card), as its card recipe sets it. */
function surface(theme: string) {
  const card = themeSystem(chosenTheme(theme)).getSlotRecipe("card") as {
    defaultVariants: { variant: string };
    variants: { variant: Record<string, { root: { bg: string } }> };
  };
  return card.variants.variant[card.defaultVariants.variant]!.root.bg;
}

describe.each(THEMES)("the %s theme", (theme) => {
  test.each(["_light", "_dark"] as const)("meets WCAG AA contrast in %s mode", (mode) => {
    const p = palette(theme);
    // [foreground, background, minimum]: 4.5 for text, 3 for parts of controls.
    const pairs: [string, string, number][] = [
      ...["fg", "fg.muted", "fg.error", `${p}.fg`].flatMap((text) =>
        backgrounds.map((background): [string, string, number] => [text, background, 4.5]),
      ),
      // Text of a subtle, ghost or soft button and of a soft button under the pointer, a solid button, and a delete button.
      [`${p}.fg`, `${p}.subtle`, 4.5],
      [`${p}.fg`, `${p}.muted`, 4.5],
      // A selected row (a leg) on its fill: its text in the palette's fg (a ghost button), its icon in fg.muted, and plain fg;
      // also under the pointer, where it keeps that fill (legs.spec.ts). Its chips are on a fill of their own (chipFill).
      ...["fg", "fg.muted", `${p}.fg`].map((text): [string, string, number] => [text, selectedFill, 4.5]),
      [`${p}.contrast`, `${p}.solid`, 4.5],
      ["red.contrast", "red.solid", 4.5],
      // Text of an outline, soft or subtle delete button (also under the pointer), and of a red badge.
      ...[...backgrounds, "red.subtle", "red.muted"].map((background): [string, string, number] => ["red.fg", background, 4.5]),
      // A solid button and the focus ring against the page.
      ...backgrounds.flatMap((background): [string, string, number][] => [
        [`${p}.solid`, background, 3],
        [`${p}.focusRing`, background, 3],
      ]),
    ];
    // Text on the theme's surface, and text on the page itself (page titles, forms) on every
    // colour of the page's background: its lightest and its darkest point among them.
    const surfaces = [surface(theme), ...pageColors];
    pairs.push(...["fg", "fg.muted"].flatMap((text) => surfaces.map((background): [string, string, number] => [text, background, 4.5])));
    // The edges of fields and selects, and of secondary and delete buttons in either button style (the soft style keeps the
    // edge around its fill: see "draws the edges"), against the surfaces and the page (#82).
    pairs.push(
      ...["border.control", `${p}.border`, "red.border"].flatMap((edge) =>
        [...backgrounds, ...surfaces].map((background): [string, string, number] => [edge, background, 3]),
      ),
    );
    const failing = pairs
      .map(([fg, bg, minimum]) => ({ fg, bg, minimum, ratio: contrast(color(theme, fg, mode), color(theme, bg, mode)) }))
      .filter(({ ratio, minimum }) => ratio < minimum)
      .map(({ fg, bg, ratio }) => `${fg} on ${bg}: ${ratio.toFixed(2)}`);
    expect(failing).toEqual([]);
  });

  test.each(["_light", "_dark"] as const)("has AA contrast for the header photo's credit and its link on the credit band, in %s mode", (mode) => {
    // Not on the photo itself (trip-header.test.tsx checks that): on an opaque band. The trip's name and dates under the
    // photo are text on the page, which the test above covers.
    const p = palette(theme);
    const pairs = [
      [creditBand.color, creditBand.bg],
      [`${p}.fg`, creditBand.bg],
    ];
    for (const [fg, bg] of pairs) expect(contrast(color(theme, fg, mode), color(theme, bg, mode)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  test.each(["_light", "_dark"] as const)("has 3:1 contrast for the timeline strip's line, segments and today's marker against the card, and edges the marker in the card's colour, in %s mode", (mode) => {
    const p = palette(theme);
    const parts = [stripColors.line, stripColors.segment.replace("colorPalette", p!), stripColors.today];
    const failing = parts
      .map((part) => ({ part, ratio: contrast(color(theme, part, mode), color(theme, surface(theme), mode)) }))
      .filter(({ ratio }) => ratio < 3)
      .map(({ part, ratio }) => `${part}: ${ratio.toFixed(2)}`);
    expect(failing).toEqual([]);
    // The marker's edge is the card's own colour: where it is on a segment, it stands apart from it.
    expect(color(theme, stripColors.edge, mode)).toBe(color(theme, surface(theme), mode));
  });

  test.each(["_light", "_dark"] as const)("has cards in a colour of their own, apart from every colour of the page, in %s mode", (mode) => {
    // Decoration, so no AA ratio: enough that a card does not melt into the page (#99). In dark mode, where a shadow hardly
    // shows, at least as much as the default theme's gray.900 on gray.950 (1.07); in light mode, where the pages of the holiday
    // themes are nearly white, a white card at the least, set apart by its shadow, border or tint.
    const least = mode === "_dark" ? 1.06 : 1.02;
    for (const page of pageColors) expect(contrast(color(theme, surface(theme), mode), color(theme, page, mode)), page).toBeGreaterThanOrEqual(least);
  });

  test.each(["_light", "_dark"] as const)("fills a selected row (a leg) apart from its card and from the chips in it, in %s mode", (mode) => {
    // Decoration (the row also has a bar and bold text), so no WCAG ratio: a CIE76 difference of at least 5, twice the ~2.3
    // that is just noticeable, against the card it is on and the chips on it.
    const fill = color(theme, selectedFill, mode);
    expect(difference(fill, color(theme, surface(theme), mode)), "card").toBeGreaterThanOrEqual(5);
    expect(difference(fill, color(theme, chipFill.replace("colorPalette", palette(theme)!), mode)), "chip").toBeGreaterThanOrEqual(5);
  });

  test.each(["_light", "_dark"] as const)("fills a header picture that is still loading apart from its card, in %s mode (#143)", (mode) => {
    // Decoration, so no WCAG ratio: the same CIE76 difference of at least 5 as a selected row, so the strip does not read as empty space.
    const fill = color(theme, loadingFill.replace("colorPalette", palette(theme)!), mode);
    expect(difference(fill, color(theme, surface(theme), mode))).toBeGreaterThanOrEqual(5);
  });

  test.skipIf(theme === "default").each(["_light", "_dark"] as const)("fills a selected row (a leg) with a colour of its own palette, not the default theme's grey, in %s mode", (mode) => {
    const own = [...backgrounds, "border", ...["subtle", "muted", "emphasized"].map((name) => `accent.${name}`)].map((name) => color(theme, name, mode));
    expect(own).toContain(color(theme, selectedFill, mode));
  });

  test.each(["_light", "_dark"] as const)("sets the text and edge of its delete buttons apart from its other buttons: their red differs clearly from its accent, in %s mode", (mode) => {
    // CIE76 colour difference of the text and of the edge (the parts a 3:1 or 4.5:1 rule holds to): at least 25, well past
    // the ~10 at which two colours read as different at a glance, so it holds on small text and a 1 px edge. On purpose not
    // the fill of a soft button: a fill is a light tint in every palette (in sunset the two are about 6 apart); text and edge carry it.
    const p = palette(theme);
    for (const part of ["fg", "border"]) expect(difference(color(theme, `red.${part}`, mode), color(theme, `${p}.${part}`, mode)), part).toBeGreaterThanOrEqual(25);
  });

  test("names its pattern exactly when its background is a pattern", () => {
    const { background, pattern } = looks[chosenTheme(theme)];
    expect(pattern !== undefined).toBe(background === "pattern");
  });

  test("names its button shape, page background and surface as codes, which its Chakra system follows", () => {
    const { buttonShape, background, surface: surfaceCode } = looks[chosenTheme(theme)];
    expect(["pill", "rounded", "square"]).toContain(buttonShape);
    expect(["plain", "gradient", "pattern"]).toContain(background);
    expect(["shadow", "border", "tint"]).toContain(surfaceCode);
    const system = themeSystem(chosenTheme(theme));
    expect(system.getRecipe("button").base?.borderRadius).toBe(buttonRadius[buttonShape]);
    // Tabs have the buttons' shape; the chosen one is filled with a colour that differs from the page's.
    const tabs = system.getSlotRecipe("tabs") as { defaultVariants: { variant: string }; variants: { variant: Record<string, { trigger: Record<string, unknown> }> } };
    const trigger = tabs.variants.variant[tabs.defaultVariants.variant]!.trigger;
    expect(trigger.borderRadius).toBe(buttonRadius[buttonShape]);
    expect(trigger._selected).toMatchObject({ bg: "colorPalette.muted" });
    expect(surface(theme)).toBe({ shadow: "bg.panel", border: "bg.panel", tint: "bg.muted" }[surfaceCode]);
    // A tinted card in a tinted card (a stay on the timeline) is a lighter block, not the same tint that hides it.
    const card = system.getSlotRecipe("card") as { variants: { variant: Record<string, { root: Record<string, unknown> }> } };
    expect(card.variants.variant.subtle!.root["& .chakra-card__root"]).toEqual({ bg: "bg.subtle" });
    // The page's background is made of the colour tokens the contrast check reads, and of no other colour.
    expect(pagePaint(theme)).toEqual({ tokens: new Set(background === "plain" ? ["bg-page"] : ["bg-page", "bg-page-edge"]), literal: false });
  });

  test("draws the edges of fields, selects and outline buttons with the colours the contrast check measures (#82)", () => {
    const system = themeSystem(chosenTheme(theme));
    type Variants = { variants: { variant: Record<string, Record<string, unknown>> } };
    for (const recipe of ["input", "textarea"]) {
      expect((system.getRecipe(recipe) as Variants).variants.variant.outline!.borderColor, recipe).toBe("border.control");
    }
    expect((system.getSlotRecipe("nativeSelect") as Variants).variants.variant.outline!.field).toMatchObject({ borderColor: "border.control" });
    // A secondary button's edge is its palette's border colour (Chakra's own; the older muted one only where that is missing),
    // in both button styles: a soft button keeps it around its fill.
    const outline = (system.getRecipe("button") as Variants).variants.variant.outline!;
    expect(outline["--outline-color"]).toBe("colors.colorPalette.border");
    expect(outline.borderColor).toBe("var(--outline-color, var(--outline-color-legacy))");
  });

  test("shows placeholder text in plain fg.muted, which the contrast check covers, not Chakra's fainter 80%", () => {
    expect(globalRule(theme, /::placeholder/).color).toBe("var(--chakra-colors-fg-muted)");
  });

  test("leaves every base colour as it is, so the map's markers, lines and area look the same on the light tiles", () => {
    for (const name of ["teal.600", "red.600", "purple.700", "blue.600", "orange.700", "white"]) {
      expect(color(theme, name, "_light"), name).toBe(color("default", name, "_light"));
    }
  });
});

describe.each(THEMES.filter((theme) => looks[chosenTheme(theme)].background === "gradient"))("the %s theme, with a gradient", (theme) => {
  test("ends its gradient in the colour that fills the page below it, so a page longer than the screen shows no band", () => {
    const page = globalRule(theme, /^&?html$/);
    // The gradient is one screen high, from the page's colour to its edge, over the edge colour everywhere.
    expect(page.backgroundImage).toBe("linear-gradient(to bottom, var(--chakra-colors-bg-page), var(--chakra-colors-bg-page-edge)), linear-gradient(var(--chakra-colors-bg-page-edge), var(--chakra-colors-bg-page-edge))");
    expect(page.backgroundSize).toBe("100% 100vh, auto");
    expect(page.backgroundRepeat).toBe("no-repeat");
  });
});

test("the default theme has the rounded look: pill buttons, cards with a light shadow on a softly tinted page, grey controls and the standard heading font", () => {
  const system = themeSystem("default");
  expect(looks.default).toMatchObject({ buttonShape: "pill", surface: "shadow", background: "gradient" });
  expect(palette("default")).toBe("gray");
  expect(color("default", "bg.page", "_light")).toBe("#f4f4f5");
  expect(color("default", "bg.panel", "_light")).toBe("#ffffff");
  expect(surface("default")).toBe("bg.panel");
  expect(color("default", "gray.solid", "_light")).toBe("#18181b");
  expect(system.tokens.getByName("fonts.heading")?.value).toBe(system.tokens.getByName("fonts.body")?.value);
});

test.each([
  ["rounded", "gradient"],
  ["square", "gradient"],
  ["pill", "plain"],
  ["pill", "pattern"],
] as const)("a look with %s buttons and a %s page background: the system follows both codes, painting the page only with its tokens", (buttonShape, background) => {
  const system = themeSystem("default", { ...looks.default, buttonShape, background });
  expect(system.getRecipe("button").base?.borderRadius).toBe(buttonRadius[buttonShape]);
  expect(pagePaint(system)).toEqual({ tokens: new Set(background === "plain" ? ["bg-page"] : ["bg-page", "bg-page-edge"]), literal: false });
});

// The seven holiday themes of #99 and the eight themes of #105.
const themesOf99 = ["beach", "forest", "mountains", "sunset", "camping", "river", "desert"] as const;
// Every theme from coast on, also one added later.
const newThemes = THEMES.slice(THEMES.indexOf("coast"));

test("the seven holiday themes spread the looks: icon and icon-text, gradient and pattern three times or more each, and every button shape at least once", () => {
  const holiday = themesOf99.map((theme) => looks[theme]);
  expect(holiday).toHaveLength(7);
  const count = (pick: (look: Look) => string, code: string) => holiday.filter((look) => pick(look) === code).length;
  for (const code of ["icon", "icon-text"]) expect(count((look) => look.actionLabels, code), code).toBeGreaterThanOrEqual(3);
  for (const code of ["gradient", "pattern"]) expect(count((look) => look.background, code), code).toBeGreaterThanOrEqual(3);
  for (const code of ["pill", "rounded", "square"]) expect(count((look) => look.buttonShape, code), code).toBeGreaterThanOrEqual(1);
  // Each a look of its own in its codes, not in its corners alone: no two themes share them all.
  const codes = ({ buttonShape, buttonStyle, background, pattern, surface, actionLabels }: Look) => JSON.stringify([buttonShape, buttonStyle, background, pattern, surface, actionLabels]);
  const distinct = new Set([looks.default, ...holiday].map(codes));
  expect(distinct.size).toBe(8);
});

// The looks chosen in the proposal of #100 for the themes of #105, with the corners of FR-74's table.
test.each([
  ["coast", { radii: { l1: "md", l2: "xl", l3: "2xl" }, buttonShape: "pill", buttonStyle: "outline", background: "plain", surface: "border", actionLabels: "icon" }],
  ["vineyard", { radii: { l1: "sm", l2: "lg", l3: "xl" }, buttonShape: "pill", buttonStyle: "soft", background: "plain", surface: "tint", actionLabels: "icon-text" }],
  ["safari", { radii: { l1: "sm", l2: "md", l3: "lg" }, buttonShape: "pill", buttonStyle: "outline", background: "pattern", pattern: "dots", surface: "tint", actionLabels: "icon" }],
  ["city", { radii: { l1: "sm", l2: "md", l3: "lg" }, buttonShape: "rounded", buttonStyle: "outline", background: "plain", surface: "shadow", actionLabels: "icon-text" }],
  ["winter", { radii: { l1: "md", l2: "lg", l3: "xl" }, buttonShape: "rounded", buttonStyle: "soft", background: "plain", surface: "tint", actionLabels: "icon" }],
  ["night", { radii: { l1: "xs", l2: "sm", l3: "md" }, buttonShape: "square", buttonStyle: "outline", background: "plain", surface: "shadow", actionLabels: "icon" }],
  ["roadtrip", { radii: { l1: "none", l2: "xs", l3: "sm" }, buttonShape: "square", buttonStyle: "soft", background: "plain", surface: "border", actionLabels: "icon-text" }],
  ["aurora", { radii: { l1: "xs", l2: "sm", l3: "md" }, buttonShape: "square", buttonStyle: "outline", background: "gradient", surface: "border", actionLabels: "icon" }],
] as const)("the %s theme has the look chosen for it", (theme, codes) => {
  expect(looks[theme]).toEqual(codes);
});

test.each(newThemes)("the %s theme differs from every other theme in at least two of the four codes: button shape, background, surface and action labels", (theme) => {
  const codes = ({ buttonShape, background, surface, actionLabels }: Look) => [buttonShape, background, surface, actionLabels];
  const own = codes(looks[theme]);
  const tooClose = THEMES.filter((other) => other !== theme).filter((other) => codes(looks[other]).filter((code, at) => code !== own[at]).length < 2);
  expect(tooClose).toEqual([]);
});

test.each(["outline", "soft"] as const)("a look with %s buttons: a secondary button has its palette's edge, and in the soft style a fill of its palette's subtle colour inside it", (buttonStyle) => {
  type Variants = { variants: { variant: Record<string, Record<string, unknown>> } };
  const outline = (themeSystem("default", { ...looks.default, buttonStyle }).getRecipe("button") as Variants).variants.variant.outline!;
  if (buttonStyle === "outline") {
    expect(outline.bg).toBeUndefined();
    expect(outline.borderColor).toBe("var(--outline-color, var(--outline-color-legacy))");
  } else {
    // Filled with the palette's subtle colour, its text the palette's fg (the contrast check covers that pair), inside the same edge.
    expect(outline).toMatchObject({ bg: "colorPalette.subtle", color: "colorPalette.fg", _hover: { bg: "colorPalette.muted" } });
    expect(outline.borderColor).toBe("var(--outline-color, var(--outline-color-legacy))");
  }
});

test.each([
  ["beach", "Fredoka"],
  ["forest", "Bitter"],
  ["mountains", "Oswald"],
  ["sunset", "Playfair Display"],
  ["camping", "Caveat"],
  ["river", "Josefin Sans"],
  ["desert", "Cinzel"],
  ["coast", "Libre Baskerville"],
  ["vineyard", "Cormorant Garamond"],
  ["safari", "Zilla Slab"],
  ["city", "Manrope"],
  ["winter", "Raleway"],
  ["night", "Space Grotesk"],
  ["roadtrip", "Barlow Condensed"],
  ["aurora", "Outfit"],
] as const)("headings in the %s theme use %s, with the standard font while it loads", (theme, font) => {
  const system = themeSystem(theme);
  const body = system.tokens.getByName("fonts.body")?.value;
  expect(system.tokens.getByName("fonts.heading")?.value).toBe(`"${font}", ${body}`);
  // Only headings: the text of the page keeps the standard font.
  expect(body).toBe(themeSystem("default").tokens.getByName("fonts.body")?.value);
  expect(palette(theme)).toBe("accent");
  // The font file the app serves declares that family, in every subset.
  const resolve = createRequire(import.meta.url).resolve;
  const file = `@fontsource/${font.toLowerCase().replace(/ /g, "-")}/600.css`;
  const css = readFileSync(resolve(file), "utf8");
  const families = [...css.matchAll(/font-family: '([^']+)'/g)].map((found) => found[1]);
  expect(families.length).toBeGreaterThan(0);
  expect(new Set(families)).toEqual(new Set([font]));
  // With the letters Dutch needs: the latin subset (é, ë, ï, ö, ü) and the latin-ext one (ĳ).
  for (const subset of ["latin", "latin-ext"]) expect(css, subset).toContain(`-${subset}-600-normal.woff2`);
  // And the app loads that file.
  expect(readFileSync(resolve("./components/provider.tsx"), "utf8")).toContain(`import "${file}";`);
});

test.each(THEMES)("the %s theme sizes its headings larger only where its heading font has a small x-height (camping, vineyard)", (theme) => {
  type Sizes = Record<string, { textStyle: string; fontSize?: string; lineHeight?: string }>;
  const sizes = (themeSystem(chosenTheme(theme)).getRecipe("heading") as { variants: { size: Sizes } }).variants.size;
  const scale = { camping: 1.4, vineyard: 1.35 }[theme as string];
  if (!scale) {
    // Chakra's text styles alone.
    for (const size of Object.values(sizes)) expect(size).toEqual({ textStyle: size.textStyle });
    return;
  }
  // Every size of heading, each larger by the same scale, its line height with it: the page title (xl) in camping 1.25rem × 1.4.
  expect(Object.keys(sizes)).toEqual(["xs", "sm", "md", "lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl", "7xl"]);
  expect(sizes.xl).toEqual({ textStyle: "xl", fontSize: `${+(1.25 * scale).toFixed(4)}rem`, lineHeight: `${+(1.875 * scale).toFixed(4)}rem` });
  expect(sizes.sm).toEqual({ textStyle: "sm", fontSize: `${+(0.875 * scale).toFixed(4)}rem`, lineHeight: `${+(1.25 * scale).toFixed(4)}rem` });
  // The size wins over the text style's own in the CSS Chakra makes for a heading; body text and fields keep theirs.
  const system = themeSystem(chosenTheme(theme));
  expect(system.css(sizes.xl!)).toEqual({ fontSize: sizes.xl!.fontSize, lineHeight: sizes.xl!.lineHeight });
  expect(system.getRecipe("input")!.variants!.size!.md).toMatchObject({ textStyle: "md" });
  expect(system.getRecipe("input")!.variants!.size!.md).not.toHaveProperty("fontSize");
});

test("the theme of a user: the stored code, and the default theme for none or an unknown one", () => {
  expect(chosenTheme("forest")).toBe("forest");
  expect(chosenTheme("default")).toBe("default");
  expect(chosenTheme(null)).toBe("default");
  expect(chosenTheme(undefined)).toBe("default");
  expect(chosenTheme("pink")).toBe("default");
});
