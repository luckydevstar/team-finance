"use client";

import { FileZipOutlined } from "@ant-design/icons";
import { App, Button, DatePicker, Empty, Modal, Progress, Space, Spin, Typography } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { zipSync } from "fflate";
import { useEffect, useRef, useState } from "react";

import { periodScreenshots, type PeriodFile } from "@/app/screenshot-actions";
import { currentMonth, monthKey, monthLabel, monthRange, shiftMonth, type Month } from "@/lib/month";
import { fileSize } from "@/lib/screenshots";

/** How many files are fetched at once. */
const AT_ONCE = 4;

const DAY = "YYYY-MM-DD";

/** The finance month a range is exactly, if it is one (the 20th to the 19th). */
function monthOfRange(from: string, to: string): Month | null {
  const m = { year: Number(to.slice(0, 4)), month: Number(to.slice(5, 7)) };
  const range = monthRange(m);
  return range.from === from && range.last === to ? m : null;
}

/** "screenshots-november-2026.zip" for a month, "screenshots-2026-11-03-to-2026-11-12.zip" otherwise. */
function zipName(from: string, to: string): string {
  const month = monthOfRange(from, to);
  return month
    ? `screenshots-${monthLabel(month).toLowerCase().replace(/\s+/g, "-")}.zip`
    : `screenshots-${from}-to-${to}.zip`;
}

/** What a range holds, keyed by the range it was asked for. */
type Found = { range: string; files: PeriodFile[]; transactions: number; missing: number; error: string | null };

/**
 * An admin's screenshots between two days, as one zip for the report:
 * every screenshot of every transaction dated in the range, both days
 * included, each named after its transaction's note, numbered where notes
 * repeat. Opens on the month being viewed; any range can be picked, and the
 * last few months are a click away. Shows what it found before downloading.
 */
export function ScreenshotsDownload({ month }: { month: Month | null }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <Button icon={<FileZipOutlined />} onClick={() => setOpen(Date.now())}>
        Screenshots
      </Button>
      {open !== null && <DownloadDialog key={open} month={month ?? currentMonth()} onClose={() => setOpen(null)} />}
    </>
  );
}

function DownloadDialog({ month, onClose }: { month: Month; onClose: () => void }) {
  const { message } = App.useApp();
  const start = monthRange(month);
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs(start.from), dayjs(start.last)]);
  const [answer, setAnswer] = useState<Found | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const ask = useRef(0);

  const from = range[0].format(DAY);
  const to = range[1].format(DAY);
  const key = `${from}|${to}`;

  // What the range holds, asked again whenever it changes; only the latest
  // answer counts, and an answer for other days shows as loading.
  useEffect(() => {
    const mine = ++ask.current;
    void periodScreenshots(from, to).then((result) => {
      if (mine !== ask.current) return;
      setAnswer(
        result.ok
          ? { range: `${from}|${to}`, files: result.files, transactions: result.transactions, missing: result.missing, error: null }
          : { range: `${from}|${to}`, files: [], transactions: 0, missing: 0, error: result.error },
      );
    });
  }, [from, to]);
  const found = answer?.range === key && !answer.error ? answer : null;
  const error = answer?.range === key ? answer.error : null;

  const presets = Array.from({ length: 6 }, (_, i) => {
    const m = shiftMonth(currentMonth(), -i);
    const r = monthRange(m);
    return { label: monthLabel(m), value: [dayjs(r.from), dayjs(r.last)] as [Dayjs, Dayjs], key: monthKey(m) };
  });

  const download = async () => {
    setProgress(0);
    // Fresh links: the ones shown may be close to their hour.
    const result = await periodScreenshots(from, to);
    if (!result.ok) {
      setProgress(null);
      return void message.error(result.error);
    }
    if (!result.files.length) {
      setProgress(null);
      return void message.info("No screenshots in these days.");
    }

    const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
    let failed = 0;
    let done = 0;
    let next = 0;
    const worker = async () => {
      while (next < result.files.length) {
        const file = result.files[next++];
        try {
          const response = await fetch(file.url);
          if (!response.ok) throw new Error(String(response.status));
          // Images are compressed already: stored as they are, which is quick.
          entries[file.name] = [new Uint8Array(await response.arrayBuffer()), { level: 0 }];
        } catch {
          failed += 1;
        }
        done += 1;
        setProgress(Math.round((done / result.files.length) * 100));
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, result.files.length) }, worker));

    if (!Object.keys(entries).length) {
      setProgress(null);
      return void message.error("None of the screenshots could be downloaded. Try again.");
    }
    // In the order they happened, not the order they arrived.
    const ordered = Object.fromEntries(result.files.filter((f) => entries[f.name]).map((f) => [f.name, entries[f.name]]));
    const zipped = zipSync(ordered);
    const url = URL.createObjectURL(new Blob([zipped as BlobPart], { type: "application/zip" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = zipName(from, to);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setProgress(null);

    if (failed) message.warning(`Downloaded ${Object.keys(entries).length}; ${failed} couldn't be fetched. Try again for those.`);
    else message.success(`Downloaded ${Object.keys(entries).length} screenshot${Object.keys(entries).length === 1 ? "" : "s"}.`);
    onClose();
  };

  const busy = progress !== null;
  const total = found?.files.reduce((sum, f) => sum + f.size, 0) ?? 0;

  return (
    <Modal
      title="Download screenshots"
      open
      onCancel={busy ? undefined : onClose}
      closable={!busy}
      mask={{ closable: !busy }}
      width={520}
      footer={
        <Space>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="primary"
            icon={<FileZipOutlined />}
            loading={busy}
            disabled={!found?.files.length}
            onClick={download}
          >
            Download .zip
          </Button>
        </Space>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 8 }}>
        <div>
          <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 500, display: "block", marginBottom: 4 }}>
            Transactions dated
          </Typography.Text>
          <DatePicker.RangePicker
            value={range}
            allowClear={false}
            format="MMM D, YYYY"
            style={{ width: "100%" }}
            disabled={busy}
            presets={presets.map(({ label, value }) => ({ label, value }))}
            onChange={(value) => {
              if (value?.[0] && value[1]) setRange([value[0], value[1]]);
            }}
          />
          <Typography.Text type="secondary" style={{ display: "block", fontSize: 12, marginTop: 4 }}>
            Both days included. A month runs from the 20th to the 19th; pick one from the list on the left of the
            calendar.
          </Typography.Text>
        </div>

        {busy ? (
          <Progress percent={progress} size="small" status="active" />
        ) : error ? (
          <Typography.Text type="danger">{error}</Typography.Text>
        ) : !found ? (
          <div style={{ display: "grid", placeItems: "center", height: 80 }}>
            <Spin size="small" />
          </div>
        ) : !found.files.length ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No screenshots in these days." />
        ) : (
          <div>
            <Typography.Text>
              <b>{found.files.length}</b> screenshot{found.files.length === 1 ? "" : "s"} from{" "}
              <b>{found.transactions}</b> transaction{found.transactions === 1 ? "" : "s"} · {fileSize(total)}
            </Typography.Text>
            {found.missing > 0 && (
              <Typography.Text type="warning" style={{ display: "block", fontSize: 12 }}>
                {found.missing} more {found.missing === 1 ? "is" : "are"} missing from storage and will be left out.
              </Typography.Text>
            )}
            <div
              style={{
                marginTop: 8,
                maxHeight: 220,
                overflowY: "auto",
                border: "1px solid var(--tw-line-strong)",
                borderRadius: 8,
                padding: "6px 10px",
                background: "var(--tw-elevated)",
                fontSize: 12,
                lineHeight: 1.8,
              }}
            >
              {found.files.map((f) => (
                <div key={f.name} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</span>
                  <span className="tw-num" style={{ color: "var(--tw-faint)", flex: "none" }}>
                    {fileSize(f.size)}
                  </span>
                </div>
              ))}
            </div>
            <Typography.Text type="secondary" style={{ display: "block", fontSize: 12, marginTop: 6 }}>
              Saved as {zipName(from, to)}
            </Typography.Text>
          </div>
        )}
      </div>
    </Modal>
  );
}
