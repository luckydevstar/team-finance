/** Someone who can be in a transaction — an active member, admin or not — from finance_members(). */
export type Member = { id: string; name: string; email: string; role: string };

export type Direction = "in" | "out";

/** One member's part of a transaction. member_id is null once the account is gone. */
export type Share = { id: string; member_id: string | null; member_name: string; amount: number };

export type Transaction = {
  id: string;
  occurred_on: string;
  direction: Direction;
  /** The whole amount, before splitting; always positive. */
  amount: number;
  base_fee: boolean;
  /** An internal transfer: money moved within the team, not earned or spent. Never also a base fee. */
  transfer: boolean;
  reason: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  shares: Share[];
  /**
   * For a member's own view: how many it was split between. Their share is
   * the only one they get, and `amount` is that share, not the whole.
   */
  split?: number;
  /** For an admin: what the wallet held right after this one — null from before the wallet starts. */
  wallet_after?: number | null;
  /** For an admin: how many screenshots are kept with it. */
  screenshots?: number;
  /**
   * Set when this row is help between teammates shown among the
   * transactions (see helpRow()): not money in or out, so `direction`,
   * `shares` and the wallet mean nothing for it.
   */
  help?: Help;
};

/**
 * The figures, the same everywhere: money in and out with base fees and
 * internal transfers aside, the base fees, the transfers in and out, and
 * net — in minus out, base fees and transfers left out.
 */
export type Totals = {
  total_in: number;
  total_out: number;
  base_fee: number;
  transfer_in: number;
  transfer_out: number;
  net: number;
};

/** A month's figures, from finance_month_totals(). `period` is its first day, e.g. 2026-11-01 for November. */
export type MonthTotals = Totals & { period: string; starts_on: string; ends_on: string; transactions: number };

/**
 * A member's figures across every month, from finance_member_totals(), with
 * the help they got and gave: their reported earnings are net + help_in −
 * help_out; their real ones are net.
 */
export type MemberTotals = Totals & { member_id: string | null; member_name: string; help_in: number; help_out: number };

/** A help record as a row of the transactions table, keyed apart from the transactions. */
export function helpRow(h: Help): Transaction {
  return {
    id: `help:${h.id}`,
    occurred_on: h.occurred_on,
    direction: "in",
    amount: h.amount,
    base_fee: false,
    transfer: false,
    reason: h.reason,
    created_by: null,
    created_by_name: h.created_by_name,
    created_at: h.created_at,
    shares: [],
    help: h,
  };
}

/** Whether a member gave (−) or got (+) a help, from their side; 0 if it isn't theirs. */
export function helpSign(h: Help, member: { id: string | null; name: string }): number {
  const is = (id: string | null, name: string) => (member.id ? id === member.id : !id && name === member.name);
  if (is(h.from_member_id, h.from_member_name)) return -1;
  if (is(h.to_member_id, h.to_member_name)) return 1;
  return 0;
}

/**
 * Help between teammates, from finance_help: one member gives another part of
 * what they earned, for the report. It moves reported earnings only — never
 * the money, the wallet or the team's figures. An admin sees all of
 * it; a member, the help they gave or got.
 */
export type Help = {
  id: string;
  occurred_on: string;
  from_member_id: string | null;
  from_member_name: string;
  to_member_id: string | null;
  to_member_name: string;
  amount: number;
  reason: string | null;
  created_by_name: string | null;
  created_at: string;
};

/**
 * The team's wallet, from finance_wallet(): the day it starts (a month's
 * first day, the 20th), what it held then, every transaction's money in and
 * out since, and what it holds. Admins only.
 */
export type Wallet = {
  starts_on: string;
  opening_balance: number;
  total_in: number;
  total_out: number;
  balance: number;
  updated_by_name: string | null;
  updated_at: string;
};
