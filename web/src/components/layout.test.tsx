import { cleanup, render, screen, within } from "@testing-library/react";
import { Milestone } from "lucide-react";
import { afterEach, expect, test } from "vitest";
import { looks } from "../themes.ts";
import { Card, Chip, CompactList, ConfirmBox, Connector, EmptyState, FormRow, FormStack, ListRow, Notice, PageStack, PageTitle, RowButton, RowFacts, Section, SectionCard, SectionHeading, SubHeading, SummaryLine, Timeline, TimelineStep } from "./layout.tsx";
import { Provider } from "./provider.tsx";

afterEach(cleanup);

test("a page's title is its h1, a section's heading an h2 and a heading inside it an h3", () => {
  render(
    <Provider>
      <PageStack>
        <PageTitle>Zomer</PageTitle>
        <Section title="Stays">
          <SubHeading>Not assigned</SubHeading>
        </Section>
      </PageStack>
    </Provider>,
  );
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Zomer");
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Stays");
  expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("Not assigned");
  // The section is named by its heading's place in it.
  expect(screen.getByRole("heading", { level: 2 }).closest("section")).toBeTruthy();
});

test("a section with a title id is a region named by its heading; one without a title has no heading", () => {
  render(
    <Provider>
      <Section title="Log in" titleId="log-in">
        <p>form</p>
      </Section>
      <Section>
        <p>members</p>
      </Section>
    </Provider>,
  );
  expect(screen.getByRole("region", { name: "Log in" })).toBeTruthy();
  expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Log in"]);
});

test("a card's title is a section heading one step smaller", () => {
  render(
    <Provider>
      <SectionHeading>Stays</SectionHeading>
      <SectionHeading inCard>About this place</SectionHeading>
    </Provider>,
  );
  // The font size token each one's class sets, as Chakra writes it. Not jsdom's computed size: jsdom does not
  // order Chakra's cascade layers, so that depends on which styles earlier tests left behind.
  const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).flatMap((rule) => ("cssRules" in rule ? [...(rule as CSSGroupingRule).cssRules] : [rule]));
  const fontSize = (heading: HTMLElement) => {
    const set = rules.filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && [...heading.classList].some((name) => rule.selectorText === `.${name}`)).map((rule) => rule.style.fontSize).filter(Boolean);
    // Each test's render may add the same rule again.
    return [...new Set(set.map((value) => /^var\(--chakra-font-sizes-(\w+)\)$/.exec(value)?.[1]))];
  };
  // One step down Chakra's scale of font sizes (xs, sm, md, lg, ...).
  expect(screen.getAllByRole("heading", { level: 2 }).map(fontSize)).toEqual([["md"], ["sm"]]);
});

test("a compact list is a named list of rows, ordered when asked", () => {
  render(
    <Provider>
      <CompactList ordered aria-label="Legs">
        <ListRow>
          <RowFacts>
            <span>Thuis → De Berk</span>
            <span>35.8 km</span>
          </RowFacts>
        </ListRow>
        <ListRow>Second</ListRow>
      </CompactList>
      <CompactList aria-label="Members">
        <ListRow>Armand</ListRow>
      </CompactList>
    </Provider>,
  );
  const legs = screen.getByRole("list", { name: "Legs" });
  expect(legs.tagName).toBe("OL");
  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Thuis → De Berk35.8 km", "Second", "Armand"]);
  expect(screen.getByRole("list", { name: "Members" }).tagName).toBe("UL");
});

test("a form row holds its fields in the order they are given (side by side on a wide screen: e2e/tests/trips.spec.ts)", () => {
  render(
    <Provider>
      <FormStack wide>
        <FormRow data-testid="row">
          <input aria-label="Arrival" />
          <input aria-label="Departure" />
        </FormRow>
      </FormStack>
    </Provider>,
  );
  const row = screen.getByTestId("row");
  expect([...row.children].map((field) => field.getAttribute("aria-label"))).toEqual(["Arrival", "Departure"]);
});

// What the browser computes from the theme's tokens: white is bg.panel, rgb(244, 244, 245) bg.muted
// (gray.100) and rgb(228, 228, 231) the border token (gray.200) of the default theme in light mode.
const panel = "rgb(255, 255, 255)";

/**
 * The CSS the provider wrote for an element's classes. Its edge is read here, not computed: jsdom
 * lets Chakra's reset, which gives every element no edge, win over the card's style, where a
 * browser follows the order of Chakra's CSS layers.
 */
const declared = (element: Element) =>
  [...element.classList]
    .flatMap((name) => [...document.querySelectorAll("style")].flatMap((style) => style.textContent?.match(new RegExp(`\\.${name}\\{[^}]*\\}`, "g")) ?? []))
    .join("");
test.each([
  ["shadow", { backgroundColor: panel, shadow: true, edge: false }],
  ["border", { backgroundColor: panel, shadow: false, edge: true }],
  ["tint", { backgroundColor: "rgb(244, 244, 245)", shadow: false, edge: false }],
] as const)("a card in a look whose surface is %s takes that style from the provider, with the same corners, padding and gap in every look", (surface, style) => {
  render(
    <Provider look={{ ...looks.default, surface }}>
      <Card data-testid="card">
        <p>About this place</p>
      </Card>
    </Provider>,
  );
  const card = getComputedStyle(screen.getByTestId("card"));
  expect({
    backgroundColor: card.backgroundColor,
    // A light shadow: Chakra's sm.
    shadow: card.boxShadow.includes("0px 2px 4px"),
    edge: declared(screen.getByTestId("card")).includes("border-width:1px"),
  }).toEqual(style);
  expect({ radius: card.borderRadius, padding: card.padding, gap: card.gap }).toEqual({ radius: "12px", padding: "16px", gap: "12px" });
});

test("a tinted card inside a tinted card (a stay on the timeline) is a lighter block, apart from the tint around it", () => {
  render(
    <Provider look={{ ...looks.default, surface: "tint" }}>
      <Card data-testid="outer">
        <Card data-testid="inner">
          <p>Camping De Berk</p>
        </Card>
      </Card>
    </Provider>,
  );
  // The default theme's bg.muted (gray.100) around its bg.subtle (gray.50).
  expect(getComputedStyle(screen.getByTestId("outer")).backgroundColor).toBe("rgb(244, 244, 245)");
  expect(getComputedStyle(screen.getByTestId("inner")).backgroundColor).toBe("rgb(250, 250, 250)");
});

test("a section card is a card named by its title, the title an h2 with its icon in front; without a title (its tab names it) it has no heading", () => {
  render(
    <Provider>
      <SectionCard title="Legs" icon={Milestone}>
        <p>legs</p>
      </SectionCard>
      <SectionCard data-testid="untitled">
        <p>stays</p>
      </SectionCard>
    </Provider>,
  );
  const legs = screen.getByRole("region", { name: "Legs" });
  expect(legs.tagName).toBe("SECTION");
  expect(legs.dataset.block).toBe("section-card");
  const heading = within(legs).getByRole("heading", { level: 2 });
  // The icon is decoration: the heading's text is its title alone.
  expect(heading.textContent).toBe("Legs");
  expect(heading.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  // A card, so it looks as every card of the theme.
  expect(legs.className).toContain("chakra-card__root");
  const untitled = screen.getByTestId("untitled");
  expect(untitled.dataset.block).toBe("section-card");
  expect(within(untitled).queryByRole("heading")).toBeNull();
});

test("a row with an icon has the icon first, then its content; a row that is a button as a whole has it inside the button", () => {
  render(
    <Provider>
      <CompactList aria-label="Legs">
        <ListRow icon={Milestone}>Thuis → De Berk</ListRow>
        <RowButton icon={Milestone} aria-pressed={false}>
          De Berk → Thuis
        </RowButton>
      </CompactList>
    </Provider>,
  );
  const [row, buttonRow] = screen.getAllByRole("listitem");
  expect(row!.dataset.block).toBe("row");
  expect(row!.firstElementChild!.querySelector("svg")).toBeTruthy();
  expect(row!.textContent).toBe("Thuis → De Berk");
  const button = within(buttonRow!).getByRole("button", { name: "De Berk → Thuis" });
  expect(button.dataset.block).toBe("row");
  expect(button.firstElementChild!.querySelector("svg")).toBeTruthy();
});

test("a row's actions come after everything it says, for a keyboard and a screen reader", () => {
  render(
    <Provider>
      <CompactList aria-label="POIs">
        <ListRow icon={Milestone} actions={<a href="#map">Map</a>}>
          <RowFacts>Museum</RowFacts>
          <div>35.8 km</div>
        </ListRow>
      </CompactList>
    </Provider>,
  );
  const row = screen.getByRole("listitem");
  expect(row.textContent).toBe("Museum35.8 kmMap");
  expect(row.lastElementChild!.contains(screen.getByRole("link", { name: "Map" }))).toBe(true);
});

test("a chip shows its fact, after its icon when it has one", () => {
  render(
    <Provider>
      <Chip>35.8 km</Chip>
      <Chip icon={Milestone}>Camping</Chip>
    </Provider>,
  );
  const [plain, withIcon] = [screen.getByText("35.8 km"), screen.getByText("Camping")];
  expect(plain.dataset.block).toBe("chip");
  // Chakra's badge, whose look the theme gives; a fact can be selected and copied, and a long one wraps rather than widening its row.
  expect(plain.className).toContain("chakra-badge");
  // The palette's muted colour (gray.200 in the default theme's light mode), whose text contrast themes.test.ts checks.
  expect(getComputedStyle(plain).backgroundColor).toBe("rgb(228, 228, 231)");
  expect({ userSelect: getComputedStyle(plain).userSelect, whiteSpace: getComputedStyle(plain).whiteSpace }).toEqual({ userSelect: "text", whiteSpace: "normal" });
  expect(plain.querySelector("svg")).toBeNull();
  expect(withIcon.dataset.block).toBe("chip");
  expect(withIcon.firstElementChild!.tagName.toLowerCase()).toBe("svg");
});

test("an empty state is its icon and its one sentence; a summary line holds a total", () => {
  render(
    <Provider>
      <EmptyState icon={Milestone}>No stays yet.</EmptyState>
      <SummaryLine role="status">Total: 35.8 km</SummaryLine>
    </Provider>,
  );
  const empty = screen.getByText("No stays yet.").closest("[data-block]") as HTMLElement;
  expect(empty.dataset.block).toBe("empty");
  expect(empty.querySelector("svg")).toBeTruthy();
  expect(empty.textContent).toBe("No stays yet.");
  const summary = screen.getByRole("status");
  expect(summary.dataset.block).toBe("summary");
  expect(summary.textContent).toBe("Total: 35.8 km");
  expect(getComputedStyle(summary).fontWeight).toBe("700");
});

test("a confirm box is a card with its question, the reason it failed, and its buttons in that order", () => {
  render(
    <Provider>
      <ConfirmBox question="Delete Zomer?" error="Something went wrong">
        <button>Delete</button>
        <button>Cancel</button>
      </ConfirmBox>
      <ConfirmBox question="Remove Sanne?" data-testid="no-error">
        <button>Remove</button>
      </ConfirmBox>
    </Provider>,
  );
  const box = screen.getByText("Delete Zomer?").closest("[data-block]") as HTMLElement;
  expect(box.dataset.block).toBe("confirm");
  expect(box.className).toContain("chakra-card__root");
  expect(within(box).getByRole("alert").textContent).toBe("Something went wrong");
  expect(box.textContent).toBe("Delete Zomer?Something went wrongDeleteCancel");
  expect(within(screen.getByTestId("no-error")).queryByRole("alert")).toBeNull();
});

test("a timeline is a named ordered list of steps and the connectors between them, in reading order, each with its icon first", () => {
  render(
    <Provider>
      <Timeline aria-label="The trip">
        <TimelineStep icon={Milestone}>Thuis</TimelineStep>
        <Connector icon={Milestone}>
          <Chip>12 km</Chip>
        </Connector>
        <TimelineStep icon={Milestone}>De Berk</TimelineStep>
      </Timeline>
    </Provider>,
  );
  const list = screen.getByRole("list", { name: "The trip" });
  expect(list.tagName).toBe("OL");
  const items = within(list).getAllByRole("listitem");
  expect(items.map((item) => item.textContent)).toEqual(["Thuis", "12 km", "De Berk"]);
  expect(items.map((item) => item.dataset.block)).toEqual(["step", "connector", "step"]);
  // The icon is drawn in the rail before the content, and is decoration.
  for (const item of items) expect(item.querySelector("svg")!.compareDocumentPosition(within(item).getByText(/Thuis|12 km|De Berk/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(items[1]!.querySelector("[data-block=chip]")).toBeTruthy();
});

test("a notice is a warning sign and then its sentence", () => {
  render(
    <Provider>
      <Notice>This place is full.</Notice>
    </Provider>,
  );
  const notice = screen.getByText("This place is full.").closest("[data-block]") as HTMLElement;
  expect(notice.dataset.block).toBe("notice");
  expect([...notice.children].map((part) => part.tagName)).toEqual(["svg", "P"]);
  expect(notice.textContent).toBe("This place is full.");
});
