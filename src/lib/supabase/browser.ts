"use client";

import { createBrowserClient } from "@supabase/ssr";

/**
 * Supabase in the browser, for what has to happen there: signing in, so the
 * session lands in cookies the server can then read; changing your own
 * password; and sending a screenshot to a signed upload link the server made
 * (the bytes go straight to Storage; src/lib/screenshot-upload.ts).
 *
 * Everything else goes through the server. The upload isn't a second data
 * path: a link is good for one file, at one path, and the server decides
 * whether to make it.
 */
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
