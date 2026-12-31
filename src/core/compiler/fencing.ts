import { FenceStyle } from "../types";

/**
 * Returns a backtick fence strictly longer than any backtick run inside `content`
 * (minimum 3 backticks), preventing Markdown parser inversion.
 */
export function getSafeFence(content: string, style: FenceStyle = "auto"): string {
  if (style === "fixed-3") return "```";

  let maxRun = 0;
  const matches = content.match(/`+/g);
  if (matches) {
    for (const run of matches) {
      if (run.length > maxRun) maxRun = run.length;
    }
  }

  return "`".repeat(Math.max(3, maxRun + 1));
}

/**
 * Lowercases and sanitizes a code-fence language identifier.
 */
export function normalizeLanguage(rawLang: string | undefined): string {
  if (!rawLang) return "";
  return rawLang
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_+#.-]/g, "");
}

/**
 * Wraps content inside a safe Markdown fenced code block.
 */
export function wrapCodeFence(
  content: string,
  language = "",
  style: FenceStyle = "auto"
): string {
  const normalizedLang = normalizeLanguage(language);
  const body = content.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  const fence = getSafeFence(body, style);
  return `${fence}${normalizedLang}\n${body}\n${fence}`;
}