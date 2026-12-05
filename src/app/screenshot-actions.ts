"use server";

import { revalidatePath } from "next/cache";

import {
  isScreenshotType,
  MAX_SCREENSHOT_BYTES,
  MAX_SCREENSHOTS,
  SCREENSHOT_BUCKET,
  screenshotBase,
  screenshotExtension,
  screenshotNames,
  type ScreenshotView,
} from "@/lib/screenshots";
import { createClient, currentViewer } from "@/lib/supabase/server";

/*
 * Screenshots kept with transactions. For admins only: the bucket's
 * policies and the table's say so (supabase/schema.sql), and these check it
 * first. Everything here runs as the signed-in user, so Storage applies those
 * policies to every signing, listing and removal.
 *
 * The bytes never pass through here. The browser gets a signed upload link
 * per file and sends it straight to Storage (no request-size limit in the
 * way), then attachScreenshots() records what arrived. Viewing and
 * downloading go through signed links that last an hour.
 */

type Fail = { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** How long a link to view or download a screenshot works. */
const LINK_SECONDS = 60 * 60;

const NOT_SET_UP =
  "Screenshots aren't set up in the database yet: run supabase/schema.sql in the Supabase SQL editor.";

type Row = { id: string; path: string; content_type: string; size_bytes: number; position: number };

async function writer() {
  const viewer = await currentViewer();
  return viewer?.canWrite ? viewer : null;
}

const fail = (error: string): Fail => ({ ok: false, error });

/** An error as something to show. A missing table or bucket means the schema hasn't been run yet. */
function problem(error: { message?: string; code?: string } | null | undefined): Fail {
  const message = error?.message ?? "Something went wrong.";
  if (error?.code === "PGRST205" || error?.code === "42P01" || /could not find the table|bucket not found/i.test(message)) {
    return fail(NOT_SET_UP);
  }
  return fail(message);
}

type Db = Awaited<ReturnType<typeof createClient>>;

/** A link that works for an hour for each path, by path. A file that's missing gets none. */
async function links(db: Db, paths: string[]): Promise<Map<string, string> | Fail> {
  if (!paths.length) return new Map();
  const { data, error } = await db.storage.from(SCREENSHOT_BUCKET).createSignedUrls(paths, LINK_SECONDS);
  if (error) return problem(error);
  return new Map((data ?? []).flatMap((d) => (d.path && d.signedUrl && !d.error ? [[d.path, d.signedUrl] as const] : [])));
}

const SHOT_COLUMNS = "id, path, content_type, size_bytes, position";

/** A transaction's screenshots in the order they were added, each with a link and its name. */
export async function transactionScreenshots(transactionId: string): Promise<{ ok: true; screenshots: ScreenshotView[] } | Fail> {
  if (!(await writer())) return fail("Only an admin sees screenshots.");
  if (!UUID.test(transactionId)) return fail("That isn't a transaction.");
  const db = await createClient();

  const [{ data: transaction }, { data, error }] = await Promise.all([
    db.from("finance_transaction").select("occurred_on, reason").eq("id", transactionId).maybeSingle(),
    db.from("finance_screenshot").select(SHOT_COLUMNS).eq("transaction_id", transactionId).order("position").order("created_at"),
  ]);
  if (error) return problem(error);
  if (!transaction) return fail("That transaction is gone.");

  const rows = (data ?? []) as Row[];
  const signed = await links(db, rows.map((r) => r.path));
  if (!(signed instanceof Map)) return signed;
  const base = screenshotBase(transaction.reason as string | null, transaction.occurred_on as string);
  const names = screenshotNames(rows.map((r) => ({ base, type: r.content_type })));
  return {
    ok: true,
    screenshots: rows.map((r, i) => ({
      id: r.id,
      url: signed.get(r.path) ?? null,
      name: names[i],
      type: r.content_type,
      size: Number(r.size_bytes),
    })),
  };
}

/**
 * Somewhere to upload each file: a path in the transaction's folder and a
 * signed upload token for it. Checks the kind, the size and how many the
 * transaction would have; Storage checks the same again on upload.
 */
export async function prepareScreenshotUploads(
  transactionId: string,
  files: Array<{ type: string; size: number }>,
): Promise<{ ok: true; uploads: Array<{ path: string; token: string }> } | Fail> {
  if (!(await writer())) return fail("Only an admin adds screenshots.");
  if (!UUID.test(transactionId)) return fail("That isn't a transaction.");
  if (!Array.isArray(files) || !files.length) return fail("No screenshots to add.");
  for (const f of files) {
    if (!isScreenshotType(f?.type)) return fail("Screenshots are PNG, JPEG, WebP or GIF images.");
    if (!(f.size > 0) || f.size > MAX_SCREENSHOT_BYTES) return fail("Each screenshot can be 10 MB at most.");
  }
  const db = await createClient();

  const [{ data: transaction }, { count, error }] = await Promise.all([
    db.from("finance_transaction").select("id").eq("id", transactionId).maybeSingle(),
    db.from("finance_screenshot").select("id", { count: "exact", head: true }).eq("transaction_id", transactionId),
  ]);
  if (error) return problem(error);
  if (!transaction) return fail("That transaction is gone.");
  if ((count ?? 0) + files.length > MAX_SCREENSHOTS) {
    return fail(`A transaction keeps ${MAX_SCREENSHOTS} screenshots at most.`);
  }

  const uploads: Array<{ path: string; token: string }> = [];
  for (const f of files) {
    const path = `${transactionId}/${crypto.randomUUID()}.${screenshotExtension(f.type)}`;
    const { data, error: signError } = await db.storage.from(SCREENSHOT_BUCKET).createSignedUploadUrl(path);
    if (signError || !data) return problem(signError);
    uploads.push({ path, token: data.token });
  }
  return { ok: true, uploads };
}

/**
 * Records the screenshots that arrived, after the browser has uploaded them:
 * each path is checked against what is really in the transaction's folder,
 * and its kind and size are taken from there, not from the browser.
 */
export async function attachScreenshots(
  transactionId: string,
  paths: string[],
): Promise<{ ok: true; attached: number; missing: number } | Fail> {
  const viewer = await writer();
  if (!viewer) return fail("Only an admin adds screenshots.");
  if (!UUID.test(transactionId)) return fail("That isn't a transaction.");
  const own = new RegExp(`^${transactionId}/[0-9a-f-]{36}\\.(png|jpg|webp|gif)$`, "i");
  if (!Array.isArray(paths) || !paths.length || paths.length > MAX_SCREENSHOTS || !paths.every((p) => own.test(p))) {
    return fail("Those aren't this transaction's screenshots.");
  }
  const db = await createClient();

  const [{ data: files, error: listError }, { data: last, error }] = await Promise.all([
    db.storage.from(SCREENSHOT_BUCKET).list(transactionId, { limit: 1000 }),
    db.from("finance_screenshot").select("position").eq("transaction_id", transactionId).order("position", { ascending: false }).limit(1),
  ]);
  if (listError) return problem(listError);
  if (error) return problem(error);

  const there = new Map((files ?? []).map((f) => [`${transactionId}/${f.name}`, f.metadata]));
  let position = ((last ?? [])[0]?.position as number | undefined) ?? -1;
  const rows = paths.flatMap((path) => {
    const meta = there.get(path) as { size?: number; mimetype?: string } | null | undefined;
    const size = Number(meta?.size ?? 0);
    if (!meta || !isScreenshotType(meta.mimetype ?? "") || !(size > 0) || size > MAX_SCREENSHOT_BYTES) return [];
    position += 1;
    return [
      {
        transaction_id: transactionId,
        path,
        content_type: meta.mimetype,
        size_bytes: size,
        position,
        created_by_name: viewer.name?.trim() || viewer.email,
      },
    ];
  });
  if (rows.length) {
    const { error: insertError } = await db.from("finance_screenshot").insert(rows);
    if (insertError) return problem(insertError);
  }
  revalidatePath("/", "layout");
  return { ok: true, attached: rows.length, missing: paths.length - rows.length };
}

/** Removes screenshots from a transaction: the files first, then their rows. */
export async function removeScreenshots(transactionId: string, ids: string[]): Promise<{ ok: true } | Fail> {
  if (!(await writer())) return fail("Only an admin removes screenshots.");
  if (!UUID.test(transactionId) || !Array.isArray(ids) || !ids.length || !ids.every((id) => UUID.test(id))) {
    return fail("Those aren't screenshots.");
  }
  const db = await createClient();
  const { data, error } = await db.from("finance_screenshot").select("id, path").eq("transaction_id", transactionId).in("id", ids);
  if (error) return problem(error);
  const rows = (data ?? []) as Array<{ id: string; path: string }>;
  if (!rows.length) return { ok: true };

  const { error: storageError } = await db.storage.from(SCREENSHOT_BUCKET).remove(rows.map((r) => r.path));
  if (storageError) return problem(storageError);
  const { error: deleteError } = await db.from("finance_screenshot").delete().in("id", rows.map((r) => r.id));
  if (deleteError) return problem(deleteError);
  revalidatePath("/", "layout");
  return { ok: true };
}

/** One file of a period's download. */
export type PeriodFile = { name: string; url: string; size: number };

/**
 * Every screenshot of the transactions dated between two days, both
 * included, for a download: in the order the transactions happened, each
 * named after its transaction's note, numbered where notes repeat.
 */
export async function periodScreenshots(
  from: string,
  to: string,
): Promise<{ ok: true; files: PeriodFile[]; transactions: number; missing: number } | Fail> {
  if (!(await writer())) return fail("Only an admin downloads screenshots.");
  if (!DAY.test(from) || !DAY.test(to) || from > to) return fail("Pick the first and last day.");
  const db = await createClient();

  const { data, error } = await db
    .from("finance_screenshot")
    .select(`${SHOT_COLUMNS}, created_at, finance_transaction!inner(id, occurred_on, reason, created_at)`)
    .gte("finance_transaction.occurred_on", from)
    .lte("finance_transaction.occurred_on", to);
  if (error) return problem(error);

  type Joined = Row & {
    created_at: string;
    finance_transaction: { id: string; occurred_on: string; reason: string | null; created_at: string };
  };
  const rows = ((data ?? []) as unknown as Joined[])
    .map((r) => ({ ...r, transaction: r.finance_transaction }))
    .sort(
    (a, b) =>
      a.transaction.occurred_on.localeCompare(b.transaction.occurred_on) ||
      a.transaction.created_at.localeCompare(b.transaction.created_at) ||
      a.transaction.id.localeCompare(b.transaction.id) ||
      a.position - b.position ||
      a.created_at.localeCompare(b.created_at),
  );

  const signed = await links(db, rows.map((r) => r.path));
  if (!(signed instanceof Map)) return signed;
  const names = screenshotNames(
    rows.map((r) => ({ base: screenshotBase(r.transaction.reason, r.transaction.occurred_on), type: r.content_type })),
  );
  const files = rows.flatMap((r, i) => {
    const url = signed.get(r.path);
    return url ? [{ name: names[i], url, size: Number(r.size_bytes) }] : [];
  });
  return {
    ok: true,
    files,
    transactions: new Set(rows.map((r) => r.transaction.id)).size,
    missing: rows.length - files.length,
  };
}
