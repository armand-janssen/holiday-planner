import { Badge, Box, Card as ChakraCard, Flex, Heading, Image, Stack, Text, type BadgeProps, type BoxProps, type ButtonProps, type CardRootProps, type FlexProps, type HeadingProps, type ImageProps, type StackProps, type TextProps } from "@chakra-ui/react";
import type { LucideIcon } from "lucide-react";
import { useId, type ReactNode, type RefAttributes } from "react";
import { noticeIcon } from "../icons.ts";
import { Button } from "./button.tsx";

// The density of every screen, set here once: the sizes of the headings, the gaps between the
// parts of a page and of a section, and how a list row looks. Screens use these and set no sizes
// of their own.

/** The column of a page: its title and parts under each other. */
export function PageStack(props: StackProps) {
  return <Stack gap="3" {...props} />;
}

/** The title of a page: its one h1. */
export function PageTitle(props: HeadingProps) {
  return <Heading as="h1" size="xl" overflowWrap="anywhere" {...props} />;
}

/** The heading of a section of a page (h2); `inCard` for the title of a card, one step smaller; with its `icon` in front. */
export function SectionHeading({ inCard, icon: Icon, children, ...props }: { inCard?: boolean; icon?: LucideIcon } & HeadingProps & RefAttributes<HTMLHeadingElement>) {
  return (
    <Heading as="h2" size={inCard ? "sm" : "md"} display={Icon && "flex"} alignItems="center" gap="2" _icon={{ boxSize: "1.25em" }} {...props}>
      {Icon && <Icon />}
      {children}
    </Heading>
  );
}

/** A heading inside a section (h3). */
export function SubHeading(props: HeadingProps) {
  return <Heading as="h3" size="sm" {...props} />;
}

/**
 * A section of a page with its heading, by which it is named (`titleId` gives the heading the id
 * that names it). Without `title` where something else on the screen names it: the tab it is in.
 */
export function Section({ title, titleId, children, ...props }: { title?: ReactNode; titleId?: string } & StackProps) {
  return (
    <Stack as="section" gap="2" aria-labelledby={titleId} {...props}>
      {title !== undefined && <SectionHeading id={titleId}>{title}</SectionHeading>}
      {children}
    </Stack>
  );
}

/**
 * A surface: a card on the page. Its style (a shadow, a border or a tint) and its corners are the
 * theme's (themes.ts); its padding and the gap between the parts inside it are the same in every theme.
 */
export function Card(props: CardRootProps) {
  return <ChakraCard.Root p="4" gap="3" {...props} />;
}

/**
 * A section of a screen as a card (the theme's surface), named by its `title` with its `icon` in
 * front. Without `title` where something else on the screen names it: the tab it is in (FR-80).
 */
export function SectionCard({ title, icon, children, ...props }: { title?: ReactNode; icon?: LucideIcon } & CardRootProps) {
  const titleId = useId();
  const titled = title !== undefined;
  return (
    <Card as="section" aria-labelledby={titled ? titleId : undefined} data-block="section-card" {...props}>
      {titled && (
        <SectionHeading inCard icon={icon} id={titleId}>
          {title}
        </SectionHeading>
      )}
      {children}
    </Card>
  );
}

/** A card about a place with its picture (the place's details, a POI's photo): its parts closer together, at most a reading width wide. */
export function PictureCard(props: { title?: ReactNode; icon?: LucideIcon } & CardRootProps) {
  return <SectionCard gap="2" alignSelf="stretch" maxW="2xl" {...props} />;
}

/**
 * The ref of a picture (`<img>`) that has an `onError`: a picture that failed before React attached that
 * (while the server-rendered page loaded) fires its `error` again, so an early failure is handled like a late one.
 */
export function refireEarlyError(img: HTMLImageElement | null) {
  if (img?.complete && img.naturalWidth === 0) img.dispatchEvent(new Event("error"));
}

/** The picture of a `PictureCard`, in a fixed shape so the page does not jump when it has loaded, with its `credit` under it. */
export function CardPicture({ credit, alt, ...props }: { credit: ReactNode; alt: string; onError: NonNullable<ImageProps["onError"]> } & Omit<ImageProps, "ref">) {
  return (
    <Box as="figure">
      <Image alt={alt} w="full" aspectRatio={4 / 3} maxH="sm" objectFit="cover" {...smallCorners} bg="bg.muted" {...props} ref={refireEarlyError} />
      <Text as="figcaption" textStyle="sm" color="fg.muted" mt="1" overflowWrap="anywhere">
        {credit}
      </Text>
    </Box>
  );
}

/** A question to confirm (deleting, removing) as a card: the question, why it failed when it did, and the buttons (`children`). */
export function ConfirmBox({ question, error, children, ...props }: { question: ReactNode; error?: ReactNode } & CardRootProps) {
  return (
    <Card data-block="confirm" {...props}>
      <Text overflowWrap="anywhere">{question}</Text>
      {error && (
        <Text role="alert" color="fg.error">
          {error}
        </Text>
      )}
      <Flex wrap="wrap" gap="2">
        {children}
      </Flex>
    </Card>
  );
}

/** A list of compact rows (`ListRow`), one item a row, divided by a line. */
export function CompactList({ ordered, ...props }: { ordered?: boolean } & StackProps) {
  return <Stack as={ordered ? "ol" : "ul"} gap="0" listStyleType="none" alignSelf="stretch" borderTopWidth="1px" {...props} />;
}

/** How a row of a `CompactList` looks, also when the row is a button (a leg). */
const listRowStyle = { py: "1.5", px: "1", borderBottomWidth: "1px" } as const;

/** The leading icon of a row: decoration, the row's text says what the item is. */
function RowIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <Box as="span" display="inline-flex" flexShrink="0" color="fg.muted" _icon={{ boxSize: "4" }}>
      <Icon />
    </Box>
  );
}

/**
 * One item of a `CompactList`; with `icon`, that icon first, beside the item's first line, and
 * the parts of the item (`children`) under each other beside it. Its `actions` (icon buttons) are at the
 * right edge, level with the item's first line whatever is under it, and make the row no higher: they are
 * taller than a line by what their margin takes back, for which the row has a little more padding. Its
 * `checkbox`, while several rows can be selected, comes before the icon.
 */
export function ListRow({ icon, actions, checkbox, children, ...props }: BoxProps & ({ icon: LucideIcon; actions?: ReactNode; checkbox?: ReactNode } | { icon?: undefined; actions?: undefined; checkbox?: undefined })) {
  if (!icon)
    return (
      <Box as="li" {...listRowStyle} {...props}>
        {children}
      </Box>
    );
  return (
    <Box
      as="li"
      display="grid"
      gridTemplateColumns={actions ? "auto minmax(0, 1fr) auto" : "auto minmax(0, 1fr)"}
      columnGap="2"
      alignItems="center"
      css={{ "& > :not(:first-child)": { gridColumn: "2" }, "& > [data-actions]": { gridColumn: "3", gridRow: "1" } }}
      data-block="row"
      {...listRowStyle}
      {...(actions && { py: "2" })}
      {...props}
    >
      {checkbox ? (
        <Flex as="span" align="center">
          {checkbox}
          <RowIcon icon={icon} />
        </Flex>
      ) : (
        <RowIcon icon={icon} />
      )}
      {children}
      {actions && (
        <Flex as="span" data-actions="" alignSelf="start" my="-1.5" gap="1">
          {actions}
        </Flex>
      )}
    </Box>
  );
}

/** One item of a `CompactList` that is a button as a whole (a leg to select), with its icon first. */
export function RowButton({ icon, children, ...props }: { icon: LucideIcon } & ButtonProps) {
  return (
    <li>
      <Button
        variant="ghost"
        w="full"
        h="auto"
        {...listRowStyle}
        rounded="none"
        justifyContent="start"
        textAlign="start"
        whiteSpace="normal"
        gap="2"
        data-block="row"
        {...props}
      >
        <RowIcon icon={icon} />
        {children}
      </Button>
    </li>
  );
}

/** The facts of a row on one line, each after the other, wrapping where the width ends. */
export function RowFacts(props: FlexProps) {
  return <Flex wrap="wrap" align="baseline" columnGap="3" rowGap="0" minW="0" {...props} />;
}

/** The fill of a chip, which a selected row (`selectedFill`) differs from (themes.test.ts). */
export const chipFill = "colorPalette.muted";

/** The fill of a selected row of a `CompactList` (a leg), apart from the card and from the chips in it (themes.test.ts). */
export const selectedFill = "bg.selected";

/** A fact as a chip (a distance, a time, a date range, a role, a category, a state), after its icon when it has one. */
export function Chip({ icon: Icon, children, ...props }: { icon?: LucideIcon } & BadgeProps) {
  return (
    // On the palette's muted colour, which stands out from a card in both modes (subtle is the card's own colour in dark mode);
    // selectable, so a fact can be copied; wrapping, so a long one never decides a row's width.
    <Badge data-block="chip" variant="subtle" bg={chipFill} userSelect="text" whiteSpace="normal" _icon={{ boxSize: "1em" }} {...props}>
      {Icon && <Icon />}
      {children}
    </Badge>
  );
}

/** What a section shows when it has nothing yet: its icon (unless its title has it already) and one sentence. */
export function EmptyState({ icon: Icon, children, ...props }: { icon?: LucideIcon } & FlexProps) {
  return (
    <Flex data-block="empty" align="center" gap="2" color="fg.muted" _icon={{ boxSize: "4", flexShrink: "0" }} {...props}>
      {Icon && <Icon />}
      <Text>{children}</Text>
    </Flex>
  );
}

/** Something that needs attention, in words after a warning sign. */
export function Notice({ children, ...props }: FlexProps) {
  const Icon = noticeIcon;
  return (
    <Flex data-block="notice" align="center" gap="2" _icon={{ boxSize: "4", flexShrink: "0", color: "fg.warning" }} {...props}>
      <Icon />
      <Text fontWeight="medium">{children}</Text>
    </Flex>
  );
}

/** The line with a total under a list (the legs' distance). */
export function SummaryLine(props: TextProps) {
  return <Text data-block="summary" fontWeight="bold" {...props} />;
}

/** The small corners of the theme, for something small on a picture or a small picture (a credit band, a thumbnail). */
export const smallCorners = { rounded: "l1" } as const;

/** Short form fields next to each other on a wide screen, under each other on a phone. */
export function FormRow(props: StackProps) {
  return <Stack direction={{ base: "column", md: "row" }} gap="3" align={{ md: "start" }} css={{ "& > *": { flex: "1", minW: "0" } }} {...props} />;
}

/** The fields of a form under each other; `wide` for a form with rows of short fields (`FormRow`). */
export function FormStack({ wide, ...props }: { wide?: boolean } & StackProps) {
  return <Stack gap="3" maxW={wide ? "2xl" : "sm"} {...props} />;
}

/**
 * The header image strips (FR-82): on the trip page, low enough that on a phone the map stays on
 * the first screen and on a wide screen the page need not scroll; in a list, a small picture at the
 * start of a row (`PictureRow`).
 */
export const headerStrip = { h: { base: "16", lg: "24" }, rounded: "l3" } as const;
export const listStrip = { w: "16", h: "8", rounded: "l2" } as const;
/** A place's picture as a strip across the top of its card (a stay on the timeline). */
export const cardStrip = { h: { base: "24", md: "32" }, rounded: "l2" } as const;
/** Where the band with the credit of a trip's own header photo sits (a corner of its `headerStrip`), how wide it may be, its padding, corners and text style. */
export const creditBandPlacement = { bottom: "1", right: "1", maxW: "calc(100% - 0.5rem)", textStyle: "xs", px: "1.5", ...smallCorners } as const;

/** A row of a `CompactList` with a picture (`listStrip`) before its facts; with `icon`, that icon first. */
export function PictureRow(props: { icon?: LucideIcon } & BoxProps) {
  return <ListRow display="flex" alignItems="center" gap="3" {...props} />;
}

/**
 * A journey from top to bottom (the trip's timeline, FR-83): an ordered list of steps
 * (`TimelineStep`) with the connectors between them (`Connector`), joined by a line in a rail at
 * their start. It reads in its order for a keyboard and a screen reader; the rail is decoration.
 */
export function Timeline(props: StackProps) {
  // The last item draws no line on to a next one.
  return <Stack as="ol" gap="0" listStyleType="none" css={{ "& > li:last-of-type [data-line]": { visibility: "hidden" } }} {...props} />;
}

/** How an item of a `Timeline` is laid out: its rail, as wide as a step's icon, then its content. */
const timelineItem = { display: "grid", gridTemplateColumns: "2.25rem minmax(0, 1fr)", columnGap: "3" } as const;

/**
 * A step of a `Timeline` (home, a stay, a gap): its icon in a circle on the rail, the line on to the
 * next item, and its content beside them. A `muted` step (a gap) has a quiet, dashed circle.
 */
export function TimelineStep({ icon: Icon, muted, children, ...props }: { icon: LucideIcon; muted?: boolean } & BoxProps) {
  const circle = muted ? { color: "fg.muted", borderWidth: "2px", borderStyle: "dashed", borderColor: "border.emphasized" } : { bg: "colorPalette.solid", color: "colorPalette.contrast" };
  return (
    <Box as="li" {...timelineItem} data-block="step" {...props}>
      <Flex direction="column" align="center">
        <Flex boxSize="9" flexShrink="0" rounded="full" align="center" justify="center" {...circle} _icon={{ boxSize: "4" }}>
          <Icon />
        </Flex>
        <Box data-line flex="1" w="2px" minH="2" bg="border.emphasized" />
      </Flex>
      {/* Its first line beside the middle of the circle; room under it before the next item. */}
      <Box minW="0" pt="1.5" pb="4">
        {children}
      </Box>
    </Box>
  );
}

/** The way between two steps of a `Timeline` (a leg): a dashed stretch of the rail with its icon (the travel mode) on it, and its facts (`children`, chips) beside it. */
export function Connector({ icon: Icon, children, ...props }: { icon: LucideIcon } & BoxProps) {
  const dashes = <Box flex="1" minH="2" borderStartWidth="2px" borderStyle="dashed" borderColor="border.emphasized" />;
  return (
    <Box as="li" {...timelineItem} data-block="connector" {...props}>
      <Flex direction="column" align="center" color="fg.muted" _icon={{ boxSize: "4", flexShrink: "0", my: "1" }}>
        {dashes}
        <Icon />
        <Box data-line display="contents">
          {dashes}
        </Box>
      </Flex>
      <Flex minW="0" align="center" wrap="wrap" gap="2" py="3">
        {children}
      </Flex>
    </Box>
  );
}

/** The colours of a `TimelineStrip`'s parts, each with 3:1 against the card it is on (themes.test.ts). */
export const stripColors = { line: "border.control", segment: "colorPalette.solid", today: "fg", edge: "bg.card" } as const;

const percent = (part: number) => `${part * 100}%`;

/**
 * The trip's days as a line across (the timeline strip, FR-83), with `segments` on it: each from
 * `start` and as wide as `width`, as parts of the line from 0 to 1, as high as the strip; the line
 * stays empty between them. `today`, a part of the line too, is a marker over everything, higher
 * than the strip, so it takes no room. Only on a wide screen: below lg it is not there, also not
 * for a screen reader.
 */
export function TimelineStrip({
  segments,
  today,
  ...props
}: { segments: { start: number; width: number; content: ReactNode }[]; today: number | null } & BoxProps) {
  return (
    <Box position="relative" hideBelow="lg" data-block="strip" {...props}>
      <Box position="absolute" insetX="0" top="50%" h="0.5" mt="-1px" rounded="full" bg={stripColors.line} />
      {segments.map(({ start, width, content }, index) => (
        <Box key={index} position="absolute" insetY="0" left={percent(start)} w={percent(width)} display="flex" data-segment="">
          {content}
        </Box>
      ))}
      {today !== null && (
        // Edged in the card's colour, so it stands apart where it is on a segment of the same colour.
        <Box position="absolute" top="-1" bottom="-1" left={percent(today)} w="1" ml="-0.5" rounded="full" bg={stripColors.today} outline="2px solid" outlineColor={stripColors.edge} aria-hidden data-today="" />
      )}
    </Box>
  );
}

/** A segment of a `TimelineStrip` as it is seen: a bar across its middle, a pixel short at each end, so stays that follow each other stay apart. `striped` (a crossing) is told from a full one without its colour. */
export function StripBar({ striped, ...props }: { striped: boolean } & BoxProps) {
  const pattern = striped && {
    bg: stripColors.edge,
    bgImage: `repeating-linear-gradient(135deg, {colors.${stripColors.segment}} 0 2px, transparent 2px 4px)`,
    borderWidth: "1px",
    borderColor: stripColors.segment,
    "data-striped": "",
  };
  return <Box flex="1" alignSelf="center" mx="px" rounded="l1" bg={stripColors.segment} {...pattern} {...props} />;
}
