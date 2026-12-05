"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { SCREENSHOT_BUCKET } from "@/lib/screenshots";
import { createClient, currentViewer } from "@/lib/supabase/server";

type Result = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const transactionInput = z.object({
  id: z.string().regex(UUID).nullable(),
  occurredOn: z.string().regex(DAY, "Pick a date."),
  direction: z.enum(["in", "out"]),
  amount: z.number().positive("Enter an amount above zero.").max(1_000_000_000),
  baseFee: z.boolean(),
  transfer: z.boolean(),
  reason: z.string().max(2000, "The reason is too long."),
  members: z.array(z.string().regex(UUID)).min(1, "Choose at least one member.").max(500),
}).refine((t) => !(t.baseFee && t.transfer), "A transaction is a base fee or an internal transfer, not both.");

const helpInput = z
  .object({
    id: z.string().regex(UUID).nullable(),
    occurredOn: z.string().regex(DAY, "Pick a date."),
    from: z.string().regex(UUID, "Choose who helps."),
    to: z.string().regex(UUID, "Choose who is helped."),
    amount: z.number().positive("Enter an amount above zero.").max(1_000_000_000),
    reason: z.string().max(2000, "The reason is too long."),
  })
  .refine((h) => h.from !== h.to, "Someone can't help themselves.");

const walletInput = z.object({
  startsOn: z.string().regex(DAY, "Pick the month it starts."),
  openingBalance: z.number().min(0, "The starting balance can't be below zero.").max(1_000_000_000),
});

/** Only an admin writes; the database says so too, this just says it first. */
async function writer() {
  const viewer = await currentViewer();
  return viewer?.canWrite ? viewer : null;
}

/**
 * Records a transaction, or saves an edit to one. The split between members
 * happens in the database (finance_save_transaction), in one statement, so
 * a transaction is never left without its shares.
 */
export async function saveTransaction(
  input: z.input<typeof transactionInput>,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!(await writer())) return { ok: false, error: "Only an admin records transactions." };
  const parsed = transactionInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form." };
  const t = parsed.data;

  const db = await createClient();
  const { data, error } = await db.rpc("finance_save_transaction", {
    p_id: t.id,
    p_occurred_on: t.occurredOn,
    p_direction: t.direction,
    p_amount: Math.round(t.amount * 100) / 100,
    p_base_fee: t.baseFee,
    p_reason: t.reason,
    p_members: t.members,
    p_transfer: t.transfer,
  });
  if (error) return { ok: false, error: error.message };
  // Both pages read these.
  revalidatePath("/", "layout");
  // Its id, new or as it was: a new transaction's screenshots go in its folder.
  return { ok: true, id: (data as string | null) ?? t.id! };
}

/**
 * Removes a transaction, its shares and its screenshots. The screenshot
 * files go first, since Storage can't be emptied from SQL: everything in the
 * transaction's folder, including any upload that never got recorded. If the
 * folder can't be read (no bucket yet, before the schema has run), the
 * transaction is removed anyway: there is nothing of it there.
 */
export async function deleteTransaction(id: string): Promise<Result> {
  if (!(await writer())) return { ok: false, error: "Only an admin removes transactions." };
  if (!UUID.test(id)) return { ok: false, error: "That isn't a transaction." };
  const db = await createClient();
  const { data: files, error: listError } = await db.storage.from(SCREENSHOT_BUCKET).list(id, { limit: 1000 });
  if (!listError && files?.length) {
    const { error: removeError } = await db.storage.from(SCREENSHOT_BUCKET).remove(files.map((f) => `${id}/${f.name}`));
    if (removeError) return { ok: false, error: `Its screenshots couldn't be removed: ${removeError.message}` };
  }
  const { data, error } = await db.from("finance_transaction").delete().eq("id", id).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "That transaction is already gone." };
  // Both pages read these.
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Records help between two members, or saves an edit to it. It moves their
 * reported earnings only (finance_save_help checks the rest).
 */
export async function saveHelp(input: z.input<typeof helpInput>): Promise<Result> {
  if (!(await writer())) return { ok: false, error: "Only an admin records help." };
  const parsed = helpInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form." };
  const h = parsed.data;

  const db = await createClient();
  const { error } = await db.rpc("finance_save_help", {
    p_id: h.id,
    p_occurred_on: h.occurredOn,
    p_from: h.from,
    p_to: h.to,
    p_amount: Math.round(h.amount * 100) / 100,
    p_reason: h.reason,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteHelp(id: string): Promise<Result> {
  if (!(await writer())) return { ok: false, error: "Only an admin removes help." };
  if (!UUID.test(id)) return { ok: false, error: "That isn't a help record." };
  const db = await createClient();
  const { data, error } = await db.from("finance_help").delete().eq("id", id).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "That help is already gone." };
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Sets where the wallet starts — a month's first day, the 20th — and what it
 * held then. Every transaction from that day on moves it, except base fees.
 */
export async function saveWallet(input: z.input<typeof walletInput>): Promise<Result> {
  if (!(await writer())) return { ok: false, error: "Only an admin sets the wallet." };
  const parsed = walletInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form." };

  const db = await createClient();
  const { error } = await db.rpc("finance_set_wallet", {
    p_starts_on: parsed.data.startsOn,
    p_opening_balance: Math.round(parsed.data.openingBalance * 100) / 100,
  });
  if (error) return { ok: false, error: error.message };
  // Both pages read it.
  revalidatePath("/", "layout");
  return { ok: true };
}
