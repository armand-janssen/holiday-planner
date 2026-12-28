import { randomUUID } from "node:crypto";
import { MAX_CATEGORY_TEXT_LENGTH, OTHER_CATEGORY, POI_ICONS, type ApiError, type ManagedPoiCategory, type PoiCategory, type PoiIcon } from "@holiday-planner/shared";
import { notFound, type Answer } from "./answers.ts";
import { inTransaction, type Db, type Transaction } from "./auth.ts";
import { nameProblem } from "./validation.ts";

const columns = "code, json_build_object('nl', name_nl, 'en', name_en) as names, icon, disabled";

/** The categories a POI can have, in their order, with the disabled ones: a POI can have one still. */
export async function listPoiCategories(db: Db): Promise<PoiCategory[]> {
  const found = await db.query<PoiCategory>(`select ${columns} from poi_categories order by position`);
  return found.rows;
}

/** The categories in their order, as an admin manages them. */
export async function listManagedCategories(db: Pick<Db, "query">): Promise<ManagedPoiCategory[]> {
  const found = await db.query<ManagedPoiCategory>(
    `select ${columns}, photo_words as "photoWords", coalesce(pois, 0) as pois
       from poi_categories left join (select category, count(*)::int as pois from pois group by category) as counted on category = code
      order by position`,
  );
  return found.rows;
}

type CategoryChanges = { names?: PoiCategory["names"]; icon?: PoiIcon; photoWords?: string; disabled?: boolean };

/** What a request body says about a category, or the error to answer with. A key that is left out is not in the answer. */
function categoryInput(body: Record<string, unknown>): CategoryChanges | ApiError {
  const invalid = (field: string, reason: string) => ({ code: "validation_failed", field, reason });
  const changes: CategoryChanges = {};
  if (body.names !== undefined) {
    const sent = (body.names ?? {}) as Record<string, unknown>;
    const names = { nl: "", en: "" };
    for (const language of ["nl", "en"] as const) {
      const name = sent[language];
      names[language] = typeof name === "string" ? name.trim() : "";
      const reason = nameProblem(names[language], MAX_CATEGORY_TEXT_LENGTH);
      if (reason) return invalid(`names.${language}`, reason);
    }
    changes.names = names;
  }
  if (body.icon !== undefined) {
    // An icon the app does not have would break every page that shows the category.
    changes.icon = POI_ICONS.find((code) => code === body.icon);
    if (!changes.icon) return invalid("icon", "invalid");
  }
  if (body.photoWords !== undefined) {
    const words = body.photoWords ?? "";
    if (typeof words !== "string") return invalid("photoWords", "invalid");
    changes.photoWords = words.trim();
    const reason = nameProblem(changes.photoWords, MAX_CATEGORY_TEXT_LENGTH);
    if (reason && reason !== "required") return invalid("photoWords", reason);
  }
  if (body.disabled !== undefined) {
    if (typeof body.disabled !== "boolean") return invalid("disabled", "invalid");
    changes.disabled = body.disabled;
  }
  return changes;
}

/** Capitals and runs of space do not make another name. */
const folded = (name: string) => name.normalize().toLowerCase().replace(/\s+/g, " ");

/** The refusal when another of `categories` than `code` has one of these names in the same language. */
function nameTaken(categories: PoiCategory[], names: PoiCategory["names"], code?: string): ApiError | null {
  for (const language of ["nl", "en"] as const) {
    if (categories.some((other) => other.code !== code && folded(other.names[language]) === folded(names[language])))
      return { code: "name_taken", field: `names.${language}` };
  }
  return null;
}

const fixed: ApiError = { code: "category_fixed" };

/**
 * Runs one admin's change, which is given the categories as they are; answers its refusal, or the
 * categories as they are after it. Admins wait for each other, so no place in the order is lost or
 * taken twice; whoever reads the categories or saves a POI does not wait for the lock on the table.
 */
function changeCategories(db: Db, work: (transaction: Transaction, categories: ManagedPoiCategory[]) => Promise<ApiError | null>): Promise<ApiError | ManagedPoiCategory[]> {
  return inTransaction(db, async (transaction) => {
    await transaction.query("lock table poi_categories in share row exclusive mode");
    return (await work(transaction, await listManagedCategories(transaction))) ?? listManagedCategories(transaction);
  });
}

function addCategory(db: Db, { names, icon, photoWords = "" }: CategoryChanges & Required<Pick<CategoryChanges, "names" | "icon">>) {
  return changeCategories(db, async (transaction, categories) => {
    const taken = nameTaken(categories, names);
    if (taken) return taken;
    // "Other" makes room, so the new one is the last before it.
    await transaction.query("update poi_categories set position = position + 1 where code = $1", [OTHER_CATEGORY]);
    // A code that says nothing: the names can change.
    await transaction.query(
      `insert into poi_categories (code, name_nl, name_en, icon, photo_words, position)
       select $1, $2, $3, $4, $5, position - 1 from poi_categories where code = $6`,
      [randomUUID(), names.nl, names.en, icon, photoWords, OTHER_CATEGORY],
    );
    return null;
  });
}

function updateCategory(db: Db, code: string, { names, icon, photoWords, disabled }: CategoryChanges) {
  return changeCategories(db, async (transaction, categories) => {
    if (!categories.some((category) => category.code === code)) return { code: "not_found" };
    if (code === OTHER_CATEGORY && (disabled || photoWords)) return fixed;
    const taken = names && nameTaken(categories, names, code);
    if (taken) return taken;
    await transaction.query(
      `update poi_categories set name_nl = coalesce($2, name_nl), name_en = coalesce($3, name_en), icon = coalesce($4, icon),
         photo_words = coalesce($5, photo_words), disabled = coalesce($6, disabled) where code = $1`,
      [code, names?.nl, names?.en, icon, photoWords, disabled],
    );
    return null;
  });
}

/** Changes places with the category before or after it. At the start, and before "other", it stays. */
function moveCategory(db: Db, code: string, direction: "up" | "down") {
  return changeCategories(db, async (transaction, categories) => {
    const index = categories.findIndex((category) => category.code === code);
    if (index < 0) return { code: "not_found" };
    if (code === OTHER_CATEGORY) return fixed;
    const neighbour = categories[index + (direction === "up" ? -1 : 1)]?.code;
    if (!neighbour || neighbour === OTHER_CATEGORY) return null;
    await transaction.query(
      `update poi_categories as moved set position = other.position from poi_categories as other
        where (moved.code = $1 and other.code = $2) or (moved.code = $2 and other.code = $1)`,
      [code, neighbour],
    );
    return null;
  });
}

async function deleteCategory(db: Db, code: string): Promise<ApiError | ManagedPoiCategory[]> {
  try {
    return await changeCategories(db, async (transaction, categories) => {
      const category = categories.find((other) => other.code === code);
      if (!category) return { code: "not_found" };
      if (code === OTHER_CATEGORY) return fixed;
      if (category.pois > 0) return { code: "category_in_use" };
      await transaction.query("delete from poi_categories where code = $1", [code]);
      return null;
    });
  } catch (error) {
    // The database decides: a POI got the category since they were counted.
    if ((error as { constraint?: unknown } | null)?.constraint === "pois_category_fkey") return { code: "category_in_use" };
    throw error;
  }
}

/**
 * An admin's request for the categories: `path` is what follows `/poi-categories` in its address. Answers what
 * to send, every change with all categories as they are then, or nothing when `readObject` already sent a refusal.
 */
export async function categoryRoute(
  db: Db,
  method: string | undefined,
  path: string,
  readObject: () => Promise<Record<string, unknown> | null>,
): Promise<Answer | undefined> {
  const answer = (changed: ApiError | ManagedPoiCategory[], status = 200): Answer =>
    !("code" in changed) ? { status, body: changed } : changed.code === "not_found" ? notFound : { status: 409, body: changed };
  if (path === "/details" && method === "GET") return { status: 200, body: await listManagedCategories(db) };
  const [, code, moving] = /^\/([a-z0-9-]{1,50})(\/move)?$/.exec(path) ?? [];
  if (code && !moving && method === "DELETE") return answer(await deleteCategory(db, code));
  if (!(method === "POST" && (path === "" || moving)) && !(method === "PUT" && code && !moving)) return notFound;
  const body = await readObject();
  if (!body) return;
  if (code && moving) {
    const { direction } = body;
    if (direction !== "up" && direction !== "down") return { status: 400, body: { code: "validation_failed", field: "direction", reason: "invalid" } };
    return answer(await moveCategory(db, code, direction));
  }
  // A new category has both names and an icon.
  const input = categoryInput(code ? body : { ...body, names: body.names ?? null });
  if ("code" in input) return { status: 400, body: input };
  if (code) return answer(await updateCategory(db, code, input));
  const { names, icon, photoWords } = input;
  if (!names || !icon) return { status: 400, body: { code: "validation_failed", field: "icon", reason: "required" } };
  return answer(await addCategory(db, { names, icon, photoWords }), 201);
}
