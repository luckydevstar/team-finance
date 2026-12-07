"use client";

import { SwapRightOutlined } from "@ant-design/icons";
import { App, Button, DatePicker, Input, InputNumber, Modal, Select, Space, Tooltip, Typography } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useState } from "react";

import { saveHelp } from "@/app/actions";
import { money } from "@/lib/money";
import type { Help, Member } from "@/lib/types";

type Draft = {
  id: string | null;
  date: Dayjs;
  from: string | null;
  to: string | null;
  amount: number | null;
  reason: string;
};

export function helpDraftFrom(help: Help | null, defaultDate: Dayjs): Draft {
  if (!help) return { id: null, date: defaultDate, from: null, to: null, amount: null, reason: "" };
  return {
    id: help.id,
    date: dayjs(help.occurred_on),
    from: help.from_member_id,
    to: help.to_member_id,
    amount: help.amount,
    reason: help.reason ?? "",
  };
}

/**
 * Recording help between teammates: who gives part of their earnings to
 * whom, how much, when and why. It moves the two members' reported earnings
 * — the giver's down, the receiver's up — and nothing else: not the money in
 * or out, not the wallet, not the team's figures.
 */
export function HelpDialog({
  open,
  initial,
  members,
  onClose,
}: {
  open: boolean;
  initial: Draft;
  members: Member[];
  onClose: (saved: boolean) => void;
}) {
  const { message } = App.useApp();
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const patch = (next: Partial<Draft>) => setDraft((d) => ({ ...d, ...next }));
  const nameOf = new Map(members.map((m) => [m.id, m.name]));

  const save = async () => {
    if (!draft.from) return void message.error("Choose who helps.");
    if (!draft.to) return void message.error("Choose who is helped.");
    if (draft.from === draft.to) return void message.error("Someone can't help themselves.");
    if (!draft.amount || draft.amount <= 0) return void message.error("Enter an amount above zero.");
    setSaving(true);
    const result = await saveHelp({
      id: draft.id,
      occurredOn: draft.date.format("YYYY-MM-DD"),
      from: draft.from,
      to: draft.to,
      amount: draft.amount,
      reason: draft.reason,
    });
    setSaving(false);
    if (!result.ok) return void message.error(result.error);
    message.success(draft.id ? "Help updated." : "Help recorded.");
    onClose(true);
  };

  const label = (text: string, required = false) => (
    <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 500, display: "block", marginBottom: 4 }}>
      {text}
      {required && <span style={{ color: "var(--tw-danger)" }}> *</span>}
    </Typography.Text>
  );

  const options = members.map((m) => ({ value: m.id, label: m.name }));
  const giver = draft.from ? nameOf.get(draft.from) : null;
  const receiver = draft.to ? nameOf.get(draft.to) : null;

  return (
    <Modal
      title={draft.id ? "Edit help" : "Add help between teammates"}
      open={open}
      onCancel={() => onClose(false)}
      width={560}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={() => onClose(false)}>Cancel</Button>
          <Tooltip title="Ctrl + Enter">
            <Button type="primary" loading={saving} onClick={save}>
              {draft.id ? "Save changes" : "Add help"}
            </Button>
          </Tooltip>
        </Space>
      }
    >
      <div
        style={{ display: "flex", flexDirection: "column", gap: 16, paddingTop: 8 }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void save();
        }}
      >
        <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: 8, alignItems: "end" }}>
          <div>
            {label("Who helps", true)}
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="Gives part of their earnings"
              style={{ width: "100%" }}
              value={draft.from ?? undefined}
              onChange={(from) => patch({ from })}
              options={options.map((o) => ({ ...o, disabled: o.value === draft.to }))}
            />
          </div>
          <SwapRightOutlined style={{ color: "var(--tw-faint)", fontSize: 18, paddingBottom: 8 }} aria-hidden />
          <div>
            {label("Who is helped", true)}
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="Gets it in the report"
              style={{ width: "100%" }}
              value={draft.to ?? undefined}
              onChange={(to) => patch({ to })}
              options={options.map((o) => ({ ...o, disabled: o.value === draft.from }))}
            />
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div>
            {label("Date", true)}
            <DatePicker
              value={draft.date}
              allowClear={false}
              format="MMM D, YYYY"
              style={{ width: "100%" }}
              onChange={(date) => date && patch({ date })}
            />
          </div>
          <div>
            {label("Amount", true)}
            <InputNumber<number>
              value={draft.amount}
              min={0.01}
              step={10}
              precision={2}
              prefix="$"
              placeholder="0.00"
              style={{ width: "100%" }}
              formatter={(v) => (v === undefined || v === null || `${v}` === "" ? "" : `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ","))}
              parser={(v) => Number((v ?? "").replace(/[^\d.]/g, ""))}
              onChange={(amount) => patch({ amount: amount ?? null })}
            />
          </div>
        </div>

        <div style={{ padding: "8px 12px", borderRadius: 10, background: "rgba(249, 115, 22, 0.1)", border: "1px solid rgba(249, 115, 22, 0.32)", fontSize: 13, color: "var(--tw-text)" }}>
          {giver && receiver && draft.amount ? (
            <>
              In the report, <b>{giver}</b> shows {money(draft.amount)} less and <b>{receiver}</b> {money(draft.amount)} more.
            </>
          ) : (
            "In the report, the helper shows this much less and the one helped this much more."
          )}{" "}
          Their real earnings, the wallet and the team&apos;s figures don&apos;t change — the money stays in the team.
        </div>

        <div>
          {label("Reason")}
          <Input.TextArea
            value={draft.reason}
            onChange={(e) => patch({ reason: e.target.value })}
            placeholder="e.g. Covering his base fee this month"
            autoSize={{ minRows: 2, maxRows: 5 }}
            maxLength={2000}
          />
        </div>
      </div>
    </Modal>
  );
}
