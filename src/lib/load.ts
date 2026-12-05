import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { Help, Member, MemberTotals, MonthTotals, Totals, Transaction, Wallet } from "@/lib/types";

/*
 * The reads the pages make, as the signed-in user — the policies in
 * supabase/schema.sql decide what comes back — shaped for the components.
 */

/** Numeric columns can arrive as strings; the pages want numbers. */
const num = (value: unknown) => Number(value ?? 0);

const totals = <T extends Record<keyof Totals, unknown>>(r: T) => ({
  ...r,
  total_in: num(r.total_in),
  total_out: num(r.total_out),
  base_fee: num(r.base_fee),
  transfer_in: num(r.transfer_in),
  transfer_out: num(r.transfer_out),
  net: num(r.net),
});

export const TRANSACTION_SELECT = "*, shares:finance_share(id, member_id, member_name, amount)";

export function toTransactions(rows: unknown[] | null): Transaction[] {
  return ((rows ?? []) as Transaction[]).map((t) => ({
    ...t,
    amount: num(t.amount),
    shares: [...(t.shares ?? [])]
      .map((s) => ({ ...s, amount: num(s.amount) }))
      .sort((a, b) => a.member_name.localeCompare(b.member_name)),
  }));
}

export async function loadMembers() {
  const db = await createClient();
  const { data, error } = await db.rpc("finance_members");
  return { members: (data ?? []) as Member[], error };
}

export async function loadTotals() {
  const db = await createClient();
  const [months, members] = await Promise.all([db.rpc("finance_month_totals"), db.rpc("finance_member_totals")]);
  return {
    error: months.error ?? members.error,
    months: ((months.data ?? []) as MonthTotals[]).map((m) => ({ ...totals(m), transactions: num(m.transactions) })),
    members: ((members.data ?? []) as MemberTotals[]).map((m) => ({
      ...totals(m),
      help_in: num(m.help_in),
      help_out: num(m.help_out),
    })),
  };
}

/** One member's month: money in and out, base fees and transfers aside. */
export type MemberMonth = { in: number; out: number };

/** A member's months, for the earnings charts. `key` is the account id, or `name:…` once it's gone. */
export type MemberSeries = { key: string; name: string; byMonth: Record<string, MemberMonth> };

/**
 * Every member's money in and out per month — months from the 20th to the
 * 19th, base fees and transfers left out. finance_member_months() decides whose: everyone's
 * for an admin, only the caller's own for a member.
 */
export async function loadMemberMonths(): Promise<{ series: MemberSeries[]; error: unknown }> {
  const db = await createClient();
  const { data, error } = await db.rpc("finance_member_months");
  if (error) return { series: [], error };
  type Row = { member_id: string | null; member_name: string; period: string; total_in: unknown; total_out: unknown };
  const series = new Map<string, MemberSeries>();
  for (const r of (data ?? []) as Row[]) {
    const key = r.member_id ?? `name:${r.member_name}`;
    const entry = series.get(key) ?? { key, name: r.member_name, byMonth: {} };
    entry.byMonth[r.period.slice(0, 7)] = { in: num(r.total_in), out: num(r.total_out) };
    series.set(key, entry);
  }
  return { series: [...series.values()], error: null };
}

/**
 * A member's reported month: what they earned plus help got, less help given.
 * `earned` and the help are null where the viewer may not see them — anyone
 * else's, for everyone but an admin.
 */
export type ReportMonth = { reported: number; earned: number | null; helpIn: number | null; helpOut: number | null };

export type ReportSeries = { key: string; name: string; byMonth: Record<string, ReportMonth> };

/**
 * Every member's reported earnings per month, from finance_report_months() —
 * the one figure every member sees of everyone; what lies behind it only for
 * an admin and for the viewer's own.
 */
export async function loadReportMonths(): Promise<{ series: ReportSeries[]; error: unknown }> {
  const db = await createClient();
  const { data, error } = await db.rpc("finance_report_months");
  if (error) return { series: [], error };
  type Row = {
    member_id: string | null;
    member_name: string;
    period: string;
    reported: unknown;
    earned: unknown;
    help_in: unknown;
    help_out: unknown;
  };
  const maybe = (v: unknown) => (v === null || v === undefined ? null : num(v));
  const series = new Map<string, ReportSeries>();
  for (const r of (data ?? []) as Row[]) {
    const key = r.member_id ?? `name:${r.member_name}`;
    const entry = series.get(key) ?? { key, name: r.member_name, byMonth: {} };
    entry.byMonth[r.period.slice(0, 7)] = {
      reported: num(r.reported),
      earned: maybe(r.earned),
      helpIn: maybe(r.help_in),
      helpOut: maybe(r.help_out),
    };
    series.set(key, entry);
  }
  return { series: [...series.values()], error: null };
}

/** The help between two dates the viewer may see: all of it for an admin, their own for a member. */
export async function loadHelp(from: string, to: string): Promise<{ help: Help[]; error: unknown }> {
  const db = await createClient();
  const { data, error } = await db
    .from("finance_help")
    .select("*")
    .gte("occurred_on", from)
    .lt("occurred_on", to)
    .order("occurred_on", { ascending: false })
    .order("created_at", { ascending: false });
  return { help: ((data ?? []) as Help[]).map((h) => ({ ...h, amount: num(h.amount) })), error };
}

/**
 * A member's own transactions between two dates, from finance_my_shares():
 * each as their share — the whole amount and anyone else's part stay out.
 * Shaped like an admin's transactions, with `split` saying how many
 * shared it.
 */
export async function loadMyTransactions(from: string, to: string): Promise<{ transactions: Transaction[]; error: unknown }> {
  const db = await createClient();
  const { data, error } = await db.rpc("finance_my_shares", { p_from: from, p_to: to });
  type Row = {
    transaction_id: string;
    occurred_on: string;
    direction: "in" | "out";
    base_fee: boolean;
    transfer: boolean;
    reason: string | null;
    created_by_name: string | null;
    created_at: string;
    share_id: string;
    member_id: string;
    member_name: string;
    amount: unknown;
    split: number;
  };
  return {
    error,
    transactions: ((data ?? []) as Row[]).map((r) => ({
      id: r.transaction_id,
      occurred_on: r.occurred_on,
      direction: r.direction,
      amount: num(r.amount),
      base_fee: r.base_fee,
      transfer: r.transfer,
      reason: r.reason,
      created_by: null,
      created_by_name: r.created_by_name,
      created_at: r.created_at,
      shares: [{ id: r.share_id, member_id: r.member_id, member_name: r.member_name, amount: num(r.amount) }],
      split: r.split,
    })),
  };
}

/**
 * The wallet, with everything recorded — or only up to `until` (not
 * included), for a month's closing balance. Null until it's set, and for
 * anyone but an admin.
 */
export async function loadWallet(until?: string): Promise<{ wallet: Wallet | null; error: unknown }> {
  const db = await createClient();
  const { data, error } = await db.rpc("finance_wallet", until ? { p_until: until } : {});
  const row = ((data ?? []) as Wallet[])[0];
  return {
    error,
    wallet: row
      ? {
          ...row,
          opening_balance: num(row.opening_balance),
          total_in: num(row.total_in),
          total_out: num(row.total_out),
          balance: num(row.balance),
        }
      : null,
  };
}

/**
 * How many screenshots each transaction between two dates has, by
 * transaction id. An admin's (the table's policy). Empty rather than
 * an error before the schema has screenshots, so the page works either way.
 */
export async function loadScreenshotCounts(from: string, to: string): Promise<Map<string, number>> {
  const db = await createClient();
  const { data, error } = await db
    .from("finance_screenshot")
    .select("transaction_id, finance_transaction!inner(occurred_on)")
    .gte("finance_transaction.occurred_on", from)
    .lt("finance_transaction.occurred_on", to);
  const counts = new Map<string, number>();
  if (error) return counts;
  for (const r of (data ?? []) as Array<{ transaction_id: string }>) {
    counts.set(r.transaction_id, (counts.get(r.transaction_id) ?? 0) + 1);
  }
  return counts;
}

/** What the wallet held right after each transaction between two dates, by transaction id. */
export async function loadWalletBalances(from: string, to: string): Promise<{ balances: Map<string, number>; error: unknown }> {
  const db = await createClient();
  const { data, error } = await db.rpc("finance_wallet_balances", { p_from: from, p_to: to });
  type Row = { transaction_id: string; balance: unknown };
  return { error, balances: new Map(((data ?? []) as Row[]).map((r) => [r.transaction_id, num(r.balance)])) };
}
