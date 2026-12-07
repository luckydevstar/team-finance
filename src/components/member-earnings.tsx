"use client";

import { Card, Empty, Typography } from "antd";
import type { ApexOptions } from "apexcharts";
import dynamic from "next/dynamic";
import { useMemo } from "react";

import { Signed } from "@/components/figures";
import { MonthSwitcher } from "@/components/month-switcher";
import { money, signedMoney } from "@/lib/money";
import { monthLabel, monthSpan, type Month } from "@/lib/month";

// ApexCharts draws into the DOM, so it loads in the browser only.
const Chart = dynamic(() => import("react-apexcharts"), {
  ssr: false,
  loading: () => <div style={{ height: CHART_HEIGHT }} />,
});

const CHART_HEIGHT = 320;

/**
 * The two bars, by what they are, never by sign: real earnings in the app's
 * indigo, reported in orange — the reference palette's next slot, in its
 * dark-surface step. Validated as a pair on the card's #111729 (normal ΔE 35,
 * colour-blind ΔE 31, both above 3:1). A loss shows as a bar below zero and a
 * minus sign, not as a different colour.
 */
const REAL = "#6366f1";
const REPORTED = "#e76624";
const LOSS_TEXT = "var(--tw-out)";

/**
 * A member's month. `real` is their money in and out, base fees and transfers
 * aside — null where the viewer may not see it (anyone else's, for a member).
 * `reported` is what the report shows: real, plus help got, less help given.
 */
export type EarningsMember = {
  key: string;
  name: string;
  removed: boolean;
  real: { in: number; out: number } | null;
  reported: number;
  helpIn: number | null;
  helpOut: number | null;
};

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** $12k, −$850 — short enough for an axis. */
const compact = (value: number) => {
  const abs = Math.abs(value);
  const text =
    abs >= 1000
      ? `$${(abs / 1000).toFixed(abs >= 10_000 ? 0 : 1).replace(/\.0$/, "")}k`
      : `$${Math.round(abs)}`;
  return value < 0 ? `−${text}` : text;
};

/**
 * Round steps for the axis: about five gridlines from the lowest bar to the
 * highest, each a 1, 2, 2.5 or 5 of some power of ten — $0, $5k, $10k
 * rather than $4.6k, $9.8k.
 */
function niceScale(low: number, high: number) {
  const span = Math.max(high - Math.min(low, 0), 100);
  const rough = span / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * power >= rough)! * power;
  const min = low < 0 ? -Math.ceil(-low / step) * step : 0;
  const max = Math.max(Math.ceil(high / step) * step, step);
  return { min, max, ticks: Math.round((max - min) / step) };
}

/**
 * Every member's earnings for one month, two bars each: real — the month's in
 * minus out, base fees and transfers not counted — and reported, after help
 * between teammates. Everyone sees everyone's reported bar; the real one is
 * an admin's to see for all, a member's for themselves. Hover for
 * what's behind them. Months run from the 20th to the 19th.
 */
export function MemberEarnings({ month, members }: { month: Month; members: EarningsMember[] }) {
  const cents = (v: number) => Math.round(v * 100) / 100;
  const reals = members.map((m) => (m.real ? cents(m.real.in - m.real.out) : null));
  const reported = members.map((m) => cents(m.reported));

  // The axis, from every value either bar shows.
  const values = [...reported, ...reals.filter((v): v is number => v !== null)];
  const scale = niceScale(Math.min(0, ...values), Math.max(0, ...values));

  /**
   * What the bars draw: a non-zero value is never shorter than 3.5% of the
   * axis. A small month (+$110 on a $13k axis) would otherwise be under 2px —
   * and the 2px white gap between bars would hide it altogether. Only the
   * drawing is raised, never the figures: the tooltip and the total use the
   * values themselves.
   */
  const floor = (scale.max - scale.min) * 0.035;
  const drawn = (v: number | null) => (v === null || v === 0 ? v : Math.sign(v) * Math.max(Math.abs(v), floor));
  const total = cents(reported.reduce((sum, v) => sum + v, 0));
  const partial = members.some((m) => !m.real);
  const empty = members.every((m) => !m.reported && !m.real?.in && !m.real?.out);

  const options = useMemo<ApexOptions>(() => {
    const { min, max, ticks } = scale;
    return {
      chart: {
        type: "bar",
        toolbar: { show: false },
        zoom: { enabled: false },
        animations: { enabled: false },
        fontFamily: "inherit",
        parentHeightOffset: 0,
      },
      colors: [REAL, REPORTED],
      plotOptions: {
        bar: {
          columnWidth: members.length > 6 ? "78%" : "56%",
          borderRadius: 4,
          borderRadiusApplication: "end",
        },
      },
      // A 2px gap of the card's surface between a member's two bars.
      stroke: { show: true, width: 2, colors: ["#111729"] },
      dataLabels: { enabled: false },
      legend: {
        show: true,
        position: "top",
        horizontalAlign: "left",
        fontSize: "12px",
        labels: { colors: "#c4cbdb" },
        markers: { size: 6, shape: "square", offsetX: -2 },
        itemMargin: { horizontal: 10 },
        onItemClick: { toggleDataSeries: false },
      },
      grid: { borderColor: "#1d2640", strokeDashArray: 3, padding: { left: 8, right: 8, top: -8, bottom: 0 } },
      xaxis: {
        categories: members.map((m) => (m.removed ? `${m.name} (removed)` : m.name)),
        axisBorder: { show: false },
        axisTicks: { show: false },
        labels: { style: { colors: "#c4cbdb", fontSize: "12px" }, trim: true, hideOverlappingLabels: false },
        tooltip: { enabled: false },
        crosshairs: { show: false },
      },
      yaxis: {
        min,
        max,
        tickAmount: ticks,
        labels: { formatter: compact, style: { colors: "#8f99b3", fontSize: "11px" } },
      },
      states: { active: { filter: { type: "none" } } },
      tooltip: {
        // Anywhere in a member's column, so a bar of a few dollars can still be hovered.
        intersect: false,
        shared: true,
        theme: "dark",
        style: { background: "#182036" },
        custom: ({ dataPointIndex }: { dataPointIndex: number }) => {
          const member = members[dataPointIndex];
          const real = reals[dataPointIndex];
          const shown = reported[dataPointIndex];
          const row = (label: string, value: string, opts: { ink?: string; strong?: boolean; swatch?: string } = {}) => `
              <div style="display:flex;justify-content:space-between;gap:16px;align-items:center">
                <span style="color:var(--tw-muted);display:inline-flex;align-items:center;gap:6px">${
                  opts.swatch ? `<span style="width:8px;height:8px;border-radius:2px;background:${opts.swatch}"></span>` : ""
                }${escape(label)}</span>
                <${opts.strong ? "b" : "span"} style="color:${opts.ink ?? "var(--tw-ink)"}">${escape(value)}</${opts.strong ? "b" : "span"}>
              </div>`;
          const helped = member.helpIn || member.helpOut;
          return `
            <div style="padding:10px 12px;min-width:220px;font-size:12px;line-height:1.6;color:var(--tw-ink)">
              <div style="font-weight:600">${escape(member.name)}</div>
              <div style="color:var(--tw-muted);margin-bottom:6px">${escape(monthLabel(month))} · ${escape(monthSpan(month))}</div>
              ${
                real === null
                  ? row("Real", "Theirs to see", { swatch: REAL, ink: "var(--tw-faint)" })
                  : row("Real", signedMoney(real), { swatch: REAL, strong: true, ink: real < 0 ? LOSS_TEXT : undefined }) +
                    row("In", money(member.real!.in)) +
                    row("Out", money(member.real!.out))
              }
              ${helped ? row("Help got", money(member.helpIn ?? 0)) + row("Help given", money(member.helpOut ?? 0)) : ""}
              <div style="border-top:1px solid var(--tw-line-strong);margin-top:4px;padding-top:4px">
                ${row("Reported", signedMoney(shown), { swatch: REPORTED, strong: true, ink: shown < 0 ? LOSS_TEXT : undefined })}
              </div>
            </div>`;
        },
      },
    };
    // The members are the data; the options rebuild when they or the month change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, month]);

  return (
    <Card
      variant="borderless"
      title={
        <span>
          Earnings · {monthLabel(month)}{" "}
          <Typography.Text type="secondary" style={{ fontWeight: 400, fontSize: 13 }}>
            {monthSpan(month)}
          </Typography.Text>
        </span>
      }
      extra={<MonthSwitcher month={month} />}
    >
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
        <Typography.Text type="secondary" style={{ fontSize: 13 }}>
          {partial
            ? "Everyone's reported earnings, and your real ones beside yours"
            : "Real: in minus out, base fees and transfers not counted · Reported: plus help got, less help given"}{" "}
          · hover a member for more
        </Typography.Text>
        <span style={{ fontSize: 13 }}>
          <Typography.Text type="secondary">Everyone, reported </Typography.Text>
          <Signed value={total} strong />
        </span>
      </div>
      {empty ? (
        <div style={{ height: CHART_HEIGHT, display: "grid", placeItems: "center" }}>
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`Nothing recorded in ${monthLabel(month)}.`} />
        </div>
      ) : (
        <Chart
          type="bar"
          height={CHART_HEIGHT}
          options={options}
          series={[
            { name: "Real", data: reals.map(drawn) },
            { name: "Reported", data: reported.map(drawn) },
          ]}
        />
      )}
    </Card>
  );
}
