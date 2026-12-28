"use client";

import { Field, Flex, Input, RadioCard, Text } from "@chakra-ui/react";
import { MAX_CATEGORY_TEXT_LENGTH, OTHER_CATEGORY, POI_ICONS, type ApiError, type ManagedPoiCategory } from "@holiday-planner/shared";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { actionIcons, poiIcons } from "../icons.ts";
import type { Locale, Messages } from "../messages.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./button.tsx";
import { Chip, CompactList, ConfirmBox, FormRow, FormStack, ListRow, RowFacts, SectionCard } from "./layout.tsx";
import { send } from "./new-user-form.tsx";

type Texts = { messages: Messages["categories"]; errors: Messages["errors"] };

/** What is said about a refused change, and at which field of the form. */
function refusalOf({ code, field, reason }: ApiError, { messages: t, errors }: Texts): { field?: string; text: string } {
  if (field?.startsWith("names.")) {
    const text = (t.invalid.names as Record<string, string | undefined>)[code === "name_taken" ? "taken" : (reason ?? "")];
    if (text) return { field, text };
  }
  if (field === "icon" || field === "photoWords") return { field, text: t.invalid[field] };
  return { text: (t.refused as Record<string, string | undefined>)[code] ?? (errors as Record<string, string | undefined>)[code] ?? errors.unknown };
}

/** The code that stands for the category that is being made. */
const NEW = "new";

/**
 * The admin's POI categories in their order: add one, change it, move it up or down, disable and
 * enable it, and delete one that no POI has, after a confirmation. "Other" is only changed. Every answer of the API is the
 * whole list, so what another admin did meanwhile shows too. While a form or a question is open the rest waits.
 */
export function CategoriesAdmin({ categories: initial, locale, ...texts }: { categories: ManagedPoiCategory[]; locale: Locale } & Texts) {
  const { messages: t } = texts;
  const [categories, setCategories] = useState(initial);
  const [open, setOpen] = useState<{ code: string; deleting?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string; answer: ApiError } | null>(null);
  const [moved, setMoved] = useState("");
  const card = useRef<HTMLDivElement>(null);
  // Where a keyboard goes on once the page shows the change: the first of these that can be used (`data-focus`).
  const [focusNext, setFocusNext] = useState<string[]>([]);
  useEffect(() => {
    if (busy) return;
    const next = focusNext.map((name) => card.current?.querySelector<HTMLElement>(`[data-focus="${name}"]:not(:disabled)`)).find(Boolean);
    next?.focus({ preventScroll: true });
    // Asked for by itself: Safari does not scroll to what gets the focus this way.
    next?.scrollIntoView({ block: "nearest" });
  }, [busy, focusNext]);

  /** Sends a change of the category `code`. The focus goes to `done`, or when it is refused to `refused` or the field it is about. */
  async function change(code: string, method: "POST" | "PUT" | "DELETE", path: string, body: unknown, done: (after: ManagedPoiCategory[]) => string[], refused: string) {
    setBusy(true);
    setError(null);
    setMoved("");
    setFocusNext([]);
    const answer = await send<ManagedPoiCategory[]>(method, `/api/poi-categories${path}`, body);
    setBusy(false);
    if ("code" in answer) {
      setError({ code, answer });
      setFocusNext([answer.field ?? refused, refused]);
      return null;
    }
    setCategories(answer);
    setOpen(null);
    setFocusNext(done(answer));
    return answer;
  }

  const show = (code: string, deleting?: boolean) => {
    setError(null);
    setMoved("");
    setOpen({ code, deleting });
    setFocusNext(["start", "names.nl"]);
  };
  const close = (back: string) => {
    setError(null);
    setOpen(null);
    setFocusNext([back]);
  };
  const refusalAt = (code: string) => (error?.code === code ? refusalOf(error.answer, texts) : null);
  const waiting = busy || !!open;
  const other = locale === "nl" ? "en" : "nl";

  const row = (category: ManagedPoiCategory, index: number) => {
    const { code, names, icon, disabled, pois } = category;
    // A function, so a name like "$&" is not read as a pattern.
    const named = (text: string) => text.replace("{name}", () => names[locale]);
    const isOther = code === OTHER_CATEGORY;
    const refusal = refusalAt(code);
    const move = async (direction: "up" | "down") => {
      const after = await change(code, "POST", `/${code}/move`, { direction }, () => [`${code}-${direction}`, `${code}-up`, `${code}-down`], `${code}-${direction}`);
      if (after) setMoved(named(t.moved.replace("{place}", String(after.findIndex((each) => each.code === code) + 1)).replace("{count}", String(after.length))));
    };
    const moveButton = (direction: "up" | "down", unavailable: boolean) => (
      <ActionButton
        row
        icon={actionIcons[direction]}
        variant="outline"
        aria-label={named(t[`${direction}Label`])}
        data-focus={`${code}-${direction}`}
        disabled={waiting || unavailable}
        onClick={() => move(direction)}
      >
        {t[direction]}
      </ActionButton>
    );
    const [toggle, untoggle] = disabled ? (["enable", "disable"] as const) : (["disable", "enable"] as const);
    return (
      <ListRow key={code} icon={poiIcons[icon]}>
        <RowFacts align="center" columnGap="2" rowGap="1">
          <RowFacts align="center" columnGap="2" me="auto">
            <Text fontWeight="bold" minW="0" overflowWrap="anywhere">
              {names[locale]}
            </Text>
            <Text lang={other} color="fg.muted" minW="0" overflowWrap="anywhere">
              {names[other]}
            </Text>
            <Chip>{pois === 1 ? t.count : t.counts.replace("{count}", String(pois))}</Chip>
            {disabled && <Chip colorPalette="red">{t.disabled}</Chip>}
          </RowFacts>
          {open?.code !== code && (
            <Flex wrap="wrap" gap="2">
              <ActionButton row icon={actionIcons.edit} variant="outline" aria-label={named(t.editLabel)} data-focus={`${code}-edit`} disabled={waiting} onClick={() => show(code)}>
                {t.edit}
              </ActionButton>
              {!isOther && (
                <>
                  {moveButton("up", index === 0)}
                  {moveButton("down", index === categories.length - 2)}
                  <Button
                    variant="outline"
                    aria-label={named(t[`${toggle}Label`])}
                    data-focus={`${code}-${toggle}`}
                    disabled={waiting}
                    onClick={() => change(code, "PUT", `/${code}`, { disabled: !disabled }, () => [`${code}-${untoggle}`], `${code}-${toggle}`)}
                  >
                    {t[toggle]}
                  </Button>
                  {pois === 0 && (
                    <ActionButton row icon={actionIcons.delete} variant="outline" colorPalette="red" aria-label={named(t.deleteLabel)} data-focus={`${code}-delete`} disabled={waiting} onClick={() => show(code, true)}>
                      {t.delete}
                    </ActionButton>
                  )}
                </>
              )}
            </Flex>
          )}
        </RowFacts>
        {open?.code === code &&
          (open.deleting ? (
            <ConfirmBox question={named(t.deleteConfirm)} error={refusal?.text} mt="2">
              <ActionButton
                icon={actionIcons.delete}
                colorPalette="red"
                loading={busy}
                // On to the category that takes its place.
                onClick={() => change(code, "DELETE", `/${code}`, undefined, (after) => [`${after[Math.min(index, after.length - 1)]!.code}-edit`], "start")}
              >
                {t.deleteConfirmed}
              </ActionButton>
              <Button variant="outline" data-focus="start" disabled={busy} onClick={() => close(`${code}-delete`)}>
                {t.cancel}
              </Button>
            </ConfirmBox>
          ) : (
            <CategoryForm
              category={category}
              refusal={refusal}
              busy={busy}
              onSave={(values) => change(code, "PUT", `/${code}`, values, () => [`${code}-edit`], "save")}
              onCancel={() => close(`${code}-edit`)}
              {...texts}
            />
          ))}
        {refusal && open?.code !== code && (
          <Text role="alert" color="fg.error" mt="2">
            {refusal.text}
          </Text>
        )}
      </ListRow>
    );
  };

  return (
    <div ref={card}>
      {/* Without a title: the page's names it. */}
      <SectionCard alignItems="start">
        <CompactList ordered aria-label={t.list}>
          {categories.map(row)}
        </CompactList>
        <Text role="status" srOnly>
          {moved}
        </Text>
        {open?.code === NEW ? (
          <CategoryForm
            refusal={refusalAt(NEW)}
            busy={busy}
            // The new one is the last before "other".
            onSave={(values) => change(NEW, "POST", "", values, (after) => [`${after.at(-2)!.code}-edit`], "save")}
            onCancel={() => close(NEW)}
            {...texts}
          />
        ) : (
          <ActionButton icon={actionIcons.add} data-focus={NEW} disabled={waiting} onClick={() => show(NEW)}>
            {t.new}
          </ActionButton>
        )}
      </SectionCard>
    </div>
  );
}

/** The names, icon and search words of a new category, or of `category`. "Other" has no search words. */
function CategoryForm({
  category,
  refusal,
  busy,
  onSave,
  onCancel,
  messages: t,
}: {
  category?: ManagedPoiCategory;
  refusal: ReturnType<typeof refusalOf> | null;
  busy: boolean;
  onSave: (values: object) => void;
  onCancel: () => void;
} & Texts) {
  const iconErrorId = useId();
  const at = (name: string) => (refusal?.field === name ? refusal.text : undefined);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { "names.nl": nl, "names.en": en, ...rest } = Object.fromEntries(new FormData(event.currentTarget));
    onSave({ names: { nl, en }, ...rest });
  }

  const field = (name: string, label: string, value = "", hint?: string) => (
    <Field.Root invalid={!!at(name)}>
      <Field.Label>{label}</Field.Label>
      <Input name={name} defaultValue={value} maxLength={MAX_CATEGORY_TEXT_LENGTH} autoComplete="off" data-focus={name} />
      {hint && <Field.HelperText>{hint}</Field.HelperText>}
      <Field.ErrorText>{at(name)}</Field.ErrorText>
    </Field.Root>
  );
  return (
    <form method="post" onSubmit={submit} style={{ alignSelf: "stretch" }}>
      <FormStack wide mt="2">
        <FormRow>
          {field("names.nl", t.nameNl, category?.names.nl)}
          {field("names.en", t.nameEn, category?.names.en)}
        </FormRow>
        <RadioCard.Root name="icon" defaultValue={category?.icon} variant="solid" aria-describedby={at("icon") && iconErrorId} aria-invalid={!!at("icon")}>
          <RadioCard.Label>{t.icon}</RadioCard.Label>
          <Flex wrap="wrap" gap="2">
            {POI_ICONS.map((code) => {
              const Icon = poiIcons[code];
              return (
                // As large as a thumb needs.
                <RadioCard.Item key={code} value={code} flex="none" boxSize="11" alignItems="center" justifyContent="center" borderColor="border.control" _icon={{ boxSize: "5" }} _focusVisible={{ outline: "2px solid", outlineColor: "colorPalette.focusRing", outlineOffset: "2px" }}>
                  <RadioCard.ItemHiddenInput />
                  <Icon />
                  <RadioCard.ItemText srOnly>{t.icons[code]}</RadioCard.ItemText>
                </RadioCard.Item>
              );
            })}
          </Flex>
          {at("icon") && (
            <Text id={iconErrorId} role="alert" textStyle="xs" color="fg.error">
              {at("icon")}
            </Text>
          )}
        </RadioCard.Root>
        {category?.code !== OTHER_CATEGORY && field("photoWords", t.photoWords, category?.photoWords, t.photoWordsHint)}
        {refusal && !refusal.field && (
          <Text role="alert" color="fg.error">
            {refusal.text}
          </Text>
        )}
        <Flex gap="2">
          <Button type="submit" loading={busy} data-focus="save">
            {t.save}
          </Button>
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            {t.cancel}
          </Button>
        </Flex>
      </FormStack>
    </form>
  );
}
