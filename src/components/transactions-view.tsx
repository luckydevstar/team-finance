"use client";

import { ArrowDownOutlined, ArrowUpOutlined, SearchOutlined, SwapOutlined, WalletOutlined } from "@ant-design/icons";
import { Alert, Card, Col, Input, Row, Segmented, Select, Typography } from "antd";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";

import { FinanceActions } from "@/components/finance-actions";
import { Signed } from "@/components/figures";
import { MonthSwitcher } from "@/components/month-switcher";
import { shareOf, TransactionsTable, type Focus } from "@/components/transactions-table";
import { Balance } from "@/components/wallet";
import { money } from "@/lib/money";
import { currentMonth, monthKey, monthLabel, monthOf, monthRange, monthSpan, type Month } from "@/lib/month";
import { helpRow, helpSign, type Help, type Member, type Transaction, type Wallet } from "@/lib/types";

type Kind = "all" | "in" | "out" | "fee" | "transfer" | "help";

type Props = {
  canWrite: boolean;
  month: Month;
  setupError: string | null;
  members: Member[];
  transactions: Transaction[];
  /** `?member=` — an account id, or `name:…` for one that's gone. */
  member: string | null;
  /** An admin's: the wallet as it stood at the month's end, or null until it's set. */
  wallet: Wallet | null;
  /** Help between teammates this month — all of it for an admin, a member's own for them. */
  help: Help[];
};

function Figure({ label, value, note, icon, tint, ink }: { label: string; value: ReactNode; note?: ReactNode; icon: ReactNode; tint: string; ink: string }) {
  return (
    <Card variant="borderless" style={{ height: "100%" }} styles={{ body: { padding: "16px 18px" } }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Typography.Text type="secondary" style={{ fontSize: 13, fontWeight: 500 }}>
          {label}
        </Typography.Text>
        <span aria-hidden style={{ width: 30, height: 30, borderRadius: 9, display: "grid", placeItems: "center", background: tint, color: ink }}>
          {icon}
        </span>
      </div>
      <div className="tw-num" style={{ fontSize: 26, fontWeight: 650, letterSpacing: "-0.02em", margin: "6px 0 2px" }}>
        {value}
      </div>
      {note && (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {note}
        </Typography.Text>
      )}
    </Card>
  );
}

/**
 * A month's transactions — months run from the 20th to the 19th — with the
 * month's money in, money out and net at the top, and for an admin what
 * the wallet held at its end and after each transaction. Filter by
 * type, member and text; narrowed to one member, the figures and amounts are
 * their share — the wallet stays the whole team's.
 */
export function TransactionsView({ canWrite, month, setupError, members, transactions, member, wallet, help }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [kind, setKind] = useState<Kind>("all");
  const [query, setQuery] = useState("");

  // Everyone who appears this month or can be a member today — a removed
  // account can still be looked up by name.
  const memberOptions = useMemo(() => {
    const options = new Map<string, string>(members.map((m) => [m.id, m.name]));
    const add = (id: string | null, name: string) => {
      const key = id ?? `name:${name}`;
      if (!options.has(key)) options.set(key, id ? name : `${name} (removed)`);
    };
    for (const t of transactions) for (const s of t.shares) add(s.member_id, s.member_name);
    for (const h of help) {
      add(h.from_member_id, h.from_member_name);
      add(h.to_member_id, h.to_member_name);
    }
    return [...options].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [members, transactions, help]);

  const focus: Focus = member
    ? member.startsWith("name:")
      ? { id: null, name: member.slice(5) }
      : { id: member, name: memberOptions.find((o) => o.value === member)?.label ?? "Member" }
    : null;

  const setMember = (value: string | undefined) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set("member", value);
    else next.delete("member");
    router.push(`${pathname}?${next.toString()}`);
  };

  // The member's part of the month, or the whole month: transactions, then
  // help between teammates among them — newest first, as the table lists them.
  const mine = useMemo(() => {
    const own = focus ? transactions.filter((t) => shareOf(t, focus)) : transactions;
    const helps = (focus ? help.filter((h) => helpSign(h, focus) !== 0) : help).map(helpRow);
    return [...own, ...helps].sort(
      (a, b) => b.occurred_on.localeCompare(a.occurred_on) || b.created_at.localeCompare(a.created_at),
    );
    // focus is derived from `member` each render; its identity changes, its meaning doesn't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactions, help, member]);

  // A member's own page: help amounts shown from their side.
  const perspective = !canWrite && members[0] ? { id: members[0].id, name: members[0].name } : null;

  /** The month's figures — the same rule as the dashboard: base fees and transfers aside, net is in minus out. */
  const totals = useMemo(() => {
    const t = { in: 0, out: 0, fee: 0, transferIn: 0, transferOut: 0 };
    for (const tx of mine) {
      // Help moves no money: none of these figures count it.
      if (tx.help) continue;
      const amount = focus ? (shareOf(tx, focus)?.amount ?? 0) : tx.amount;
      if (tx.base_fee) t.fee += amount;
      else if (tx.transfer) t[tx.direction === "in" ? "transferIn" : "transferOut"] += amount;
      else if (tx.direction === "in") t.in += amount;
      else t.out += amount;
    }
    return { ...t, net: t.in - t.out };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine, member]);

  // The wallet means nothing for a month that ended before it started.
  const walletStarted = wallet !== null && monthRange(month).to > wallet.starts_on;
  const isThisMonth = monthKey(month) === monthKey(currentMonth());
  const figureSpan = canWrite ? { xs: 24, sm: 12, xl: 6 } : { xs: 24, sm: 8 };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mine.filter((t) => {
      if (t.help) {
        if (kind !== "all" && kind !== "help") return false;
        if (!q) return true;
        return (
          (t.reason ?? "").toLowerCase().includes(q) ||
          t.help.from_member_name.toLowerCase().includes(q) ||
          t.help.to_member_name.toLowerCase().includes(q) ||
          (t.created_by_name ?? "").toLowerCase().includes(q)
        );
      }
      if (kind === "help") return false;
      const counted = !t.base_fee && !t.transfer;
      if (kind === "in" && (t.direction !== "in" || !counted)) return false;
      if (kind === "out" && (t.direction !== "out" || !counted)) return false;
      if (kind === "fee" && !t.base_fee) return false;
      if (kind === "transfer" && !t.transfer) return false;
      if (!q) return true;
      return (
        (t.reason ?? "").toLowerCase().includes(q) ||
        t.shares.some((s) => s.member_name.toLowerCase().includes(q)) ||
        (t.created_by_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [mine, kind, query]);

  return (
    <>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "flex-end",
          justifyContent: "space-between",
          gap: "12px 16px",
          marginBottom: 20,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <Typography.Title level={3} style={{ margin: 0, letterSpacing: "-0.02em" }}>
            {monthLabel(month)}
          </Typography.Title>
          <Typography.Text type="secondary">
            {monthSpan(month)}
            {focus ? ` · ${focus.name}'s share` : " · every transaction"}
          </Typography.Text>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <MonthSwitcher month={month} />
          {canWrite && <FinanceActions month={month} members={members} />}
        </div>
      </div>

      {setupError && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          title="The database isn't set up yet"
          description="Run supabase/schema.sql in the Supabase SQL editor, then reload."
        />
      )}

      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col {...figureSpan}>
          <Figure
            label="In this month"
            value={money(totals.in)}
            note={totals.transferIn ? `Not counted: ${money(totals.transferIn)} in transfers` : "Internal transfers not counted"}
            icon={<ArrowDownOutlined />}
            tint="rgba(34, 197, 94, 0.16)"
            ink="#86efac"
          />
        </Col>
        <Col {...figureSpan}>
          <Figure
            label="Out this month"
            value={money(totals.out)}
            note={
              totals.fee || totals.transferOut
                ? `Not counted: ${[
                    totals.fee && `${money(totals.fee)} in base fees`,
                    totals.transferOut && `${money(totals.transferOut)} in transfers`,
                  ]
                    .filter(Boolean)
                    .join(", ")}`
                : "Base fees and transfers not counted"
            }
            icon={<ArrowUpOutlined />}
            tint="rgba(239, 68, 68, 0.16)"
            ink="#fca5a5"
          />
        </Col>
        <Col {...figureSpan}>
          <Figure
            label="Net"
            value={<Signed value={totals.net} />}
            note="In minus out — base fees and transfers not counted"
            icon={<SwapOutlined />}
            tint="rgba(99, 102, 241, 0.2)"
            ink="#a5b4fc"
          />
        </Col>
        {canWrite && (
          <Col {...figureSpan}>
            <Figure
              label={isThisMonth ? "Wallet now" : "Wallet at month's end"}
              value={walletStarted ? <Balance value={wallet.balance} /> : "—"}
              note={
                !wallet
                  ? "Set its starting balance on the dashboard"
                  : !walletStarted
                    ? `Starts in ${monthLabel(monthOf(wallet.starts_on))}`
                    : "Every transaction counts — transfers too, base fees don't"
              }
              icon={<WalletOutlined />}
              tint="rgba(148, 163, 184, 0.16)"
              ink="#cbd5e1"
            />
          </Col>
        )}
      </Row>

      <Card
        variant="borderless"
        styles={{ body: { padding: 0 } }}
        title={
          <span>
            Transactions{" "}
            <Typography.Text type="secondary" style={{ fontWeight: 400, fontSize: 13 }}>
              · {shown.length}
              {shown.length !== mine.length ? ` of ${mine.length}` : ""}
            </Typography.Text>
          </span>
        }
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", padding: "12px 16px" }}>
          <Segmented<Kind>
            value={kind}
            onChange={setKind}
            options={[
              { value: "all", label: "All" },
              { value: "in", label: "In" },
              { value: "out", label: "Out" },
              { value: "fee", label: "Base fees" },
              { value: "transfer", label: "Transfers" },
              { value: "help", label: "Help" },
            ]}
          />
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="Every member"
            value={member ?? undefined}
            onChange={setMember}
            options={memberOptions}
            style={{ minWidth: 200 }}
          />
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Search reason, member or who recorded it"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ flex: "1 1 220px", maxWidth: 360 }}
          />
        </div>
        <TransactionsTable
          transactions={shown}
          members={members}
          canWrite={canWrite}
          showWallet={canWrite}
          focus={focus}
          perspective={perspective}
          empty={mine.length ? "Nothing matches these filters." : `No transactions in ${monthLabel(month)}.`}
        />
      </Card>
    </>
  );
}
