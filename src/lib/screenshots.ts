/**
 * Screenshots kept with transactions: the rules both ends share, and their
 * names. Pure.
 *
 * A screenshot has no name of its own. It is named after its transaction's
 * reason (the note), the way files are named: lowercase words joined by
 * hyphens, letters and digits only, so "IPRoyal proxies — Nov" is
 * "iproyal-proxies-nov.png". The name is worked out whenever it is shown, so
 * editing the reason renames it. Where names would repeat, as with several
 * screenshots on one transaction or several transactions with the same
 * reason in one download, they are numbered in order: "upwork-connects-1.png",
 * "upwork-connects-2.png".
 */

/** The private Storage bucket they live in. supabase/schema.sql creates it. */
export const SCREENSHOT_BUCKET = "finance-screenshots";

/** What can be kept, and as what extension. The bucket and the table allow the same. */
export const SCREENSHOT_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
} as const;

export type ScreenshotType = keyof typeof SCREENSHOT_TYPES;

export const isScreenshotType = (type: string): type is ScreenshotType => type in SCREENSHOT_TYPES;

/** 10 MB, as the bucket and the table say. */
export const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024;

/** On one transaction. */
export const MAX_SCREENSHOTS = 20;

/** The longest a name gets before its number and extension. */
const MAX_BASE = 80;

/**
 * The note as a file name, without an extension: "Client's payment (Nov)" →
 * "clients-payment-nov". Accents are dropped rather than the letters
 * ("Café" → "cafe"), and a long note is cut at a word. A transaction with no
 * note that leaves anything is named for its date: "transaction-2026-11-03".
 */
export function screenshotBase(reason: string | null | undefined, occurredOn: string): string {
  const slug = (reason ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const cut =
    slug.length <= MAX_BASE
      ? slug
      : (/^(.*)-/.exec(slug.slice(0, MAX_BASE + 1))?.[1] ?? slug.slice(0, MAX_BASE)).replace(/-+$/, "");
  return cut || `transaction-${occurredOn}`;
}

export const screenshotExtension = (type: string) => (isScreenshotType(type) ? SCREENSHOT_TYPES[type] : "png");

/**
 * File names for screenshots in order, each given its base and type. A base
 * used once is the name as it is; a base used several times is numbered 1, 2,
 * 3… in the order given. No two names come out the same, even where a note
 * already ends in a number ("Proxy 1" beside two "Proxy").
 */
export function screenshotNames(items: Array<{ base: string; type: string }>): string[] {
  const counts = new Map<string, number>();
  for (const { base } of items) counts.set(base, (counts.get(base) ?? 0) + 1);

  const seen = new Map<string, number>();
  const taken = new Set<string>();
  return items.map(({ base, type }) => {
    const ext = screenshotExtension(type);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const stem = counts.get(base)! > 1 ? `${base}-${n}` : base;
    let name = `${stem}.${ext}`;
    for (let k = 2; taken.has(name); k++) name = `${stem}-${k}.${ext}`;
    taken.add(name);
    return name;
  });
}

/** "2.4 MB", "830 KB". */
export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * A screenshot on its way to the browser: its id, a link that works for an
 * hour (null if the file has gone missing from Storage), and its name.
 */
export type ScreenshotView = { id: string; url: string | null; name: string; type: string; size: number };
