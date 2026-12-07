"use client";

import { CloseOutlined, PictureOutlined, SnippetsOutlined, UploadOutlined } from "@ant-design/icons";
import { App, Button, Image, Space, Spin, Tooltip, Typography } from "antd";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { fileSize, isScreenshotType, MAX_SCREENSHOT_BYTES, MAX_SCREENSHOTS } from "@/lib/screenshots";

/** A screenshot in the dialog: one already kept with the transaction, or one added and not yet saved. */
export type PickedShot =
  | { kind: "saved"; id: string; url: string | null; type: string; size: number }
  | { kind: "new"; key: string; file: File; url: string; type: string; size: number };

export const shotKey = (s: PickedShot) => (s.kind === "saved" ? s.id : s.key);

/** "⌘V" on a Mac, "Ctrl+V" elsewhere, and on the server, so a server render matches the first client one. */
const usePasteKey = () =>
  useSyncExternalStore(
    () => () => {},
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘V" : "Ctrl+V"),
    () => "Ctrl+V",
  );

/**
 * Screenshots for a transaction: paste them (the shortcut works anywhere in
 * the dialog, or the Paste button), choose several files at once, or drop
 * them in. Each shows as a thumbnail under the name it will have; clicking
 * one opens it full size, with the others a step away. Checks the kind, size
 * and count before anything is added.
 */
export function ScreenshotPicker({
  shots,
  names,
  loading,
  disabled,
  onAdd,
  onRemove,
}: {
  shots: PickedShot[];
  /** The name each will have, in the same order. */
  names: string[];
  /** The transaction's saved screenshots are still on their way. */
  loading: boolean;
  disabled: boolean;
  onAdd: (files: File[]) => void;
  onRemove: (shot: PickedShot) => void;
}) {
  const { message } = App.useApp();
  const PASTE_KEY = usePasteKey();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  /** Keeps what can be kept, says why about the rest. */
  const add = (files: File[]) => {
    if (disabled || !files.length) return;
    const images = files.filter((f) => isScreenshotType(f.type));
    const fitting = images.filter((f) => f.size > 0 && f.size <= MAX_SCREENSHOT_BYTES);
    const room = Math.max(0, MAX_SCREENSHOTS - shots.length);
    const kept = fitting.slice(0, room);
    const notes = [
      images.length < files.length && `${files.length - images.length} not a PNG, JPEG, WebP or GIF image`,
      fitting.length < images.length && `${images.length - fitting.length} over 10 MB`,
      kept.length < fitting.length && `${fitting.length - kept.length} past the ${MAX_SCREENSHOTS} a transaction keeps`,
    ].filter(Boolean);
    if (notes.length) message.warning(`Left out: ${notes.join(", ")}.`);
    if (kept.length) onAdd(kept);
  };

  // The paste shortcut, wherever the focus is in the dialog. Text pasted
  // into a field stays text: an image comes along with it when copying from
  // a spreadsheet, and isn't a screenshot.
  const addRef = useRef(add);
  useEffect(() => {
    addRef.current = add;
  });
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const data = e.clipboardData;
      if (!data) return;
      const files = [...data.items]
        .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
        .map((item) => item.getAsFile())
        .filter((f): f is File => Boolean(f));
      if (!files.length) return;
      const target = e.target as HTMLElement | null;
      const typing = Boolean(target && (target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(target.tagName)));
      if (typing && data.types.includes("text/plain")) return;
      e.preventDefault();
      addRef.current(files);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  /** The Paste button: reads the clipboard, which the browser may ask about the first time. */
  const pasteFromClipboard = async () => {
    try {
      const items = await navigator.clipboard.read();
      const files: File[] = [];
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (!type) continue;
        const blob = await item.getType(type);
        files.push(new File([blob], "pasted", { type: blob.type || type }));
      }
      if (!files.length) return void message.info("There's no image on the clipboard. Copy a screenshot first.");
      add(files);
    } catch {
      message.info(`The browser didn't let the page read the clipboard. Press ${PASTE_KEY} to paste instead.`);
    }
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
        <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 500 }}>
          Screenshots{shots.length ? ` · ${shots.length}` : ""}
        </Typography.Text>
        <Space size={4}>
          <Tooltip title={`Or press ${PASTE_KEY} anywhere in this window`}>
            <Button size="small" icon={<SnippetsOutlined />} disabled={disabled} onClick={pasteFromClipboard}>
              Paste
            </Button>
          </Tooltip>
          <Button size="small" icon={<UploadOutlined />} disabled={disabled} onClick={() => input.current?.click()}>
            Upload
          </Button>
        </Space>
      </div>

      <input
        ref={input}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={(e) => {
          add([...(e.target.files ?? [])]);
          // So choosing the same file again still counts as a change.
          e.target.value = "";
        }}
      />

      <div
        onDragOver={(e) => {
          if (disabled || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          if (disabled) return;
          e.preventDefault();
          setOver(false);
          add([...e.dataTransfer.files]);
        }}
        style={{
          border: `1px dashed ${over ? "var(--tw-accent)" : "var(--tw-line-strong)"}`,
          background: over ? "var(--tw-accent-soft)" : "var(--tw-elevated)",
          borderRadius: 10,
          padding: 10,
          transition: "background 120ms, border-color 120ms",
        }}
      >
        {loading ? (
          <div style={{ display: "grid", placeItems: "center", height: 96 }}>
            <Spin size="small" />
          </div>
        ) : shots.length ? (
          <Image.PreviewGroup
            preview={{ countRender: (current, total) => `${names[current - 1] ?? ""} · ${current} of ${total}` }}
          >
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(104px, 1fr))", gap: 10 }}>
              {shots.map((shot, i) => (
                <div key={shotKey(shot)} style={{ minWidth: 0 }}>
                  <div
                    style={{
                      position: "relative",
                      height: 78,
                      borderRadius: 8,
                      overflow: "hidden",
                      background: "var(--tw-surface)",
                      boxShadow: "0 0 0 1px var(--tw-line-strong)",
                    }}
                  >
                    {shot.url ? (
                      <Image
                        src={shot.url}
                        alt={names[i]}
                        width="100%"
                        height={78}
                        style={{ objectFit: "cover", display: "block" }}
                      />
                    ) : (
                      <Tooltip title="This file is missing from storage. Remove it and add it again.">
                        <div style={{ height: "100%", display: "grid", placeItems: "center", color: "var(--tw-faint)", fontSize: 12 }}>
                          <PictureOutlined style={{ fontSize: 18 }} />
                          Missing
                        </div>
                      </Tooltip>
                    )}
                    {shot.kind === "new" && (
                      <span
                        style={{
                          position: "absolute",
                          left: 4,
                          bottom: 4,
                          fontSize: 10,
                          fontWeight: 600,
                          lineHeight: "16px",
                          padding: "0 5px",
                          borderRadius: 4,
                          background: "rgba(99, 102, 241, 0.9)",
                          color: "#fff",
                          pointerEvents: "none",
                        }}
                      >
                        New
                      </span>
                    )}
                    <Tooltip title="Remove">
                      <Button
                        size="small"
                        shape="circle"
                        icon={<CloseOutlined style={{ fontSize: 10 }} />}
                        aria-label={`Remove ${names[i]}`}
                        disabled={disabled}
                        onClick={() => onRemove(shot)}
                        style={{ position: "absolute", top: 4, right: 4, width: 22, minWidth: 22, height: 22 }}
                      />
                    </Tooltip>
                  </div>
                  <Tooltip title={`${names[i]} · ${fileSize(shot.size)}`}>
                    <div
                      style={{
                        marginTop: 4,
                        fontSize: 11,
                        color: "var(--tw-text)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {names[i]}
                    </div>
                  </Tooltip>
                </div>
              ))}
            </div>
          </Image.PreviewGroup>
        ) : (
          <div style={{ display: "grid", placeItems: "center", gap: 2, padding: "14px 8px", textAlign: "center" }}>
            <PictureOutlined style={{ fontSize: 22, color: "var(--tw-faint)" }} />
            <Typography.Text type="secondary" style={{ fontSize: 13 }}>
              Press <b>{PASTE_KEY}</b> to paste a screenshot, drop images here, or upload. You can add several at once.
            </Typography.Text>
          </div>
        )}
      </div>
      <Typography.Text type="secondary" style={{ display: "block", fontSize: 11, marginTop: 4 }}>
        Named after the reason. PNG, JPEG, WebP or GIF, up to 10 MB each and {MAX_SCREENSHOTS} per transaction.
      </Typography.Text>
    </div>
  );
}
