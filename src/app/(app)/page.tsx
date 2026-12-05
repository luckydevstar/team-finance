import { Dashboard } from "@/components/dashboard";
import type { EarningsMember } from "@/components/member-earnings";
import { loadMemberMonths, loadMembers, loadReportMonths, loadTotals, loadWallet } from "@/lib/load";
import { currentMonth, monthKey, parseMonth } from "@/lib/month";
import { currentViewer } from "@/lib/supabase/server";

export const metadata = { title: "Dashboard" };

/**
 * Everything so far: every member's earnings for the chosen month in one
 * chart, each month's figures, each member's totals. The layout has already
 * turned away anyone without finance access.
 */
export default async function DashboardPage({ searchParams }: PageProps<"/">) {
  const viewer = (await currentViewer())!;
  const params = await searchParams;
  // The chart's month (`?m=2026-11` — Oct 20 to Nov 19); this one by default.
  const month = parseMonth(typeof params.m === "string" ? params.m : null) ?? currentMonth();
  const [{ members, error: membersError }, { months, members: memberTotals, error }, earnings, report, wallet] = await Promise.all([
    loadMembers(),
    loadTotals(),
    loadMemberMonths(),
    loadReportMonths(),
    // The wallet is the whole team's money: admins only.
    viewer.canWrite ? loadWallet() : null,
  ]);

  // The chart: every member today (for a member, that list is only
  // themselves), then anyone else with a figure this month — teammates, and
  // for an admin anyone who isn't a member any more. Two bars each:
  // real (in − out, base fees and transfers aside) where the viewer may see
  // it — everyone's for an admin, their own for a member — and
  // reported, after help between teammates, for everyone.
  const key = monthKey(month);
  const realBy = new Map(earnings.series.map((s) => [s.key, s]));
  const reportBy = new Map(report.series.map((s) => [s.key, s]));
  const current = new Set(members.map((m) => m.id));
  const others = [...report.series, ...earnings.series]
    .filter((s, i, all) => !current.has(s.key) && s.byMonth[key] && all.findIndex((x) => x.key === s.key) === i)
    .sort((a, b) => a.name.localeCompare(b.name));
  const chartMembers: EarningsMember[] = [
    ...members.map((m) => ({ key: m.id, name: m.name, removed: false })),
    // A member can't tell a teammate from a former one, only a deleted account (keyed by name).
    ...others.map((s) => ({ key: s.key, name: s.name, removed: viewer.canWrite || s.key.startsWith("name:") })),
  ].map((m) => {
    const mayReal = viewer.canWrite || m.key === viewer.id;
    const real = mayReal ? (realBy.get(m.key)?.byMonth[key] ?? { in: 0, out: 0 }) : null;
    const reported = reportBy.get(m.key)?.byMonth[key];
    return {
      ...m,
      real,
      reported: reported?.reported ?? (real ? real.in - real.out : 0),
      helpIn: reported?.helpIn ?? null,
      helpOut: reported?.helpOut ?? null,
    };
  });

  return (
    <Dashboard
      canWrite={viewer.canWrite}
      // The schema not run yet shows as a missing function, not as nothing recorded.
      setupError={error || membersError || earnings.error || report.error || wallet?.error ? "missing" : null}
      members={members}
      months={months}
      memberTotals={memberTotals}
      chartMonth={month}
      chartMembers={chartMembers}
      wallet={wallet?.wallet ?? null}
    />
  );
}
