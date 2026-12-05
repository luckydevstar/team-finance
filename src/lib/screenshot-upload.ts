"use client";

import { attachScreenshots, prepareScreenshotUploads } from "@/app/screenshot-actions";
import { SCREENSHOT_BUCKET } from "@/lib/screenshots";
import { createClient } from "@/lib/supabase/browser";

/** How many files go up at once. */
const AT_ONCE = 3;

/**
 * Uploads screenshots to a saved transaction: signed upload links from the
 * server, each file straight to Storage, then the server records what
 * arrived. Says which files made it (`done`, in the order given), so a retry
 * sends only the rest.
 */
export async function uploadScreenshots(
  transactionId: string,
  files: File[],
): Promise<{ done: boolean[]; error: string | null }> {
  const none = files.map(() => false);
  const prepared = await prepareScreenshotUploads(
    transactionId,
    files.map((f) => ({ type: f.type, size: f.size })),
  );
  if (!prepared.ok) return { done: none, error: prepared.error };

  const bucket = createClient().storage.from(SCREENSHOT_BUCKET);
  const sent: boolean[] = [...none];
  let firstError: string | null = null;
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next++;
      const { path, token } = prepared.uploads[i];
      const { error } = await bucket.uploadToSignedUrl(path, token, files[i], { contentType: files[i].type });
      if (error) firstError ??= error.message;
      else sent[i] = true;
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, files.length) }, worker));

  const paths = prepared.uploads.filter((_, i) => sent[i]).map((u) => u.path);
  if (!paths.length) return { done: none, error: firstError ?? "The screenshots didn't upload." };
  const attached = await attachScreenshots(transactionId, paths);
  if (!attached.ok) return { done: none, error: attached.error };
  return {
    done: sent,
    error: firstError ?? (attached.missing ? "Some screenshots didn't arrive." : null),
  };
}
