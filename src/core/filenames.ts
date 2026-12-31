const INVALID_FS_CHARS = /[<>:"/\\|?*\u0000-\u001F]/g;
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_BASE_LENGTH = 120;

/**
 * Produces a cross-platform safe filename stem (without extension).
 */
export function sanitizeFileName(name: string, fallback = "untitled_chat"): string {
  const cleaned = name
    .replace(INVALID_FS_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");

  if (!cleaned) return fallback;

  const truncated = cleaned.slice(0, MAX_BASE_LENGTH).replace(/[. ]+$/g, "") || fallback;
  return WINDOWS_RESERVED_NAMES.test(truncated) ? `_${truncated}` : truncated;
}

/**
 * Normalizes a file extension to always include a leading dot (or empty string).
 */
export function normalizeExtension(ext: string): string {
  const trimmed = ext.trim();
  if (!trimmed) return "";
  return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
}

/**
 * Ensures unique filenames across a batch (case-insensitive for Windows/macOS ZIP safety).
 */
export function buildUniqueFileNames(
  entries: Array<{ title: string; ext: string }>
): string[] {
  const used = new Map<string, number>();

  return entries.map(({ title, ext }) => {
    const safeStem = sanitizeFileName(title);
    const safeExt = normalizeExtension(ext);
    const baseCandidate = `${safeStem}${safeExt}`;
    const baseKey = baseCandidate.toLowerCase();

    if (!used.has(baseKey)) {
      used.set(baseKey, 1);
      return baseCandidate;
    }

    let suffix = used.get(baseKey)! + 1;
    let candidate = `${safeStem}_${suffix}${safeExt}`;
    while (used.has(candidate.toLowerCase())) {
      suffix++;
      candidate = `${safeStem}_${suffix}${safeExt}`;
    }

    used.set(baseKey, suffix);
    used.set(candidate.toLowerCase(), 1);
    return candidate;
  });
}