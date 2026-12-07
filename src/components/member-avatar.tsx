"use client";

import { Avatar, Tooltip } from "antd";

/** Soft tints, picked by name, so the same person is the same colour everywhere. */
const TINTS = [
  ["rgba(99, 102, 241, 0.2)", "#a5b4fc"],
  ["rgba(16, 185, 129, 0.18)", "#6ee7b7"],
  ["rgba(245, 158, 11, 0.18)", "#fcd34d"],
  ["rgba(236, 72, 153, 0.18)", "#f9a8d4"],
  ["rgba(14, 165, 233, 0.18)", "#7dd3fc"],
  ["rgba(168, 85, 247, 0.2)", "#d8b4fe"],
  ["rgba(249, 115, 22, 0.18)", "#fdba74"],
  ["rgba(148, 163, 184, 0.16)", "#cbd5e1"],
] as const;

function tintOf(name: string) {
  let hash = 0;
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return TINTS[Math.abs(hash) % TINTS.length];
}

/** Up to two initials: "Ana Lopez" → AL, "JCG" → JC. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  return (words[0] ?? "?").slice(0, 2).toUpperCase();
}

export function MemberAvatar({ name, size = 26, removed = false }: { name: string; size?: number; removed?: boolean }) {
  const [bg, ink] = removed ? (["rgba(148, 163, 184, 0.1)", "#64748b"] as const) : tintOf(name);
  return (
    <Avatar size={size} style={{ background: bg, color: ink, fontSize: size * 0.4, fontWeight: 600, flex: "none" }}>
      {initials(name)}
    </Avatar>
  );
}

/** A member with their avatar; greyed, and said so, once the account is gone. */
export function MemberName({ name, removed = false }: { name: string; removed?: boolean }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 0 }}>
      <MemberAvatar name={name} removed={removed} />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: removed ? "#94a3b8" : undefined }}>
        {name}
      </span>
      {removed && (
        <Tooltip title="This account was removed; its history stays.">
          <span style={{ fontSize: 11, color: "#94a3b8" }}>(removed)</span>
        </Tooltip>
      )}
    </span>
  );
}
