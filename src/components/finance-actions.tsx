"use client";

import { PlusOutlined, SwapOutlined } from "@ant-design/icons";
import { Button, Space } from "antd";
import dayjs from "dayjs";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { HelpDialog, helpDraftFrom } from "@/components/help-dialog";
import { ScreenshotsDownload } from "@/components/screenshots-download";
import { draftFrom, TransactionDialog } from "@/components/transaction-dialog";
import { currentMonth, monthKey, monthRange, type Month } from "@/lib/month";
import type { Member } from "@/lib/types";

/**
 * An admin's Add transaction and Add help, on both pages. A new one is
 * dated today when the page shows the current month, otherwise the month's
 * first day — the 20th of the month before. Beside them, the screenshots of
 * any period as a zip, opening on the month shown.
 */
export function FinanceActions({ month, members }: { month: Month | null; members: Member[] }) {
  const router = useRouter();
  const [adding, setAdding] = useState<number | null>(null);
  const [helping, setHelping] = useState<number | null>(null);

  const isThisMonth = !month || monthKey(month) === monthKey(currentMonth());
  const defaultDate = isThisMonth ? dayjs() : dayjs(monthRange(month!).from);

  return (
    <>
      <Space wrap>
        <ScreenshotsDownload month={month} />
        <Button icon={<SwapOutlined />} onClick={() => setHelping(Date.now())}>
          Add help
        </Button>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(Date.now())}>
          Add transaction
        </Button>
      </Space>
      {helping !== null && (
        <HelpDialog
          key={helping}
          open
          initial={helpDraftFrom(null, defaultDate)}
          members={members}
          onClose={(saved) => {
            setHelping(null);
            if (saved) router.refresh();
          }}
        />
      )}
      {adding !== null && (
        <TransactionDialog
          key={adding}
          open
          initial={draftFrom(null, defaultDate)}
          members={members}
          onClose={(saved) => {
            setAdding(null);
            if (saved) router.refresh();
          }}
        />
      )}
    </>
  );
}
