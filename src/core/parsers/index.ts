import { ConversationDocument } from "../types";
import { parseAiStudioChunked } from "./aiStudio";
import { parseGeminiApiContents } from "./geminiApi";

/**
 * Strips UTF-8 BOM and surrounding whitespace.
 */
export function stripBomAndTrim(raw: string): string {
  return raw.replace(/^\uFEFF/, "").trim();
}

/**
 * Fast, deterministic 32-bit FNV-1a hash for duplicate ingestion detection.
 */
export function computeContentHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(16).padStart(8, "0")}_${input.length}`;
}

/**
 * String-aware JSONC sanitizer that strips // comments, /* block *\/ comments,
 * and trailing commas WITHOUT mutating characters inside JSON string literals.
 */
export function sanitizeJsonString(raw: string): string {
  const input = stripBomAndTrim(raw);
  let out = "";
  let i = 0;
  const n = input.length;

  let inString = false;
  let escaped = false;

  while (i < n) {
    const ch = input[i];
    const next = i + 1 < n ? input[i + 1] : "";

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i++;
      continue;
    }

    // String start
    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }

    // Single-line comment
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && input[i] !== "\n") {
        i++;
      }
      continue;
    }

    // Multi-line comment
    if (ch === "/" && next === "*") {
      i += 2;
      while (i + 1 < n && !(input[i] === "*" && input[i + 1] === "/")) {
        i++;
      }
      i += 2;
      continue;
    }

    // Trailing comma before } or ] (skip whitespace/comments ahead)
    if (ch === ",") {
      let j = i + 1;
      while (j < n && /\s/.test(input[j])) j++;
      if (j < n && (input[j] === "}" || input[j] === "]")) {
        i++;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return out.trim();
}

/**
 * Parses a raw JSON payload (strict first, then string-aware JSONC fallback).
 */
export function parseJsonPayload(rawText: string): { data: Record<string, unknown>; cleaned: string } {
  const cleaned = stripBomAndTrim(rawText);
  if (!cleaned.startsWith("{")) {
    throw new Error("File content is not a valid JSON object (expected opening '{').");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    parsed = JSON.parse(sanitizeJsonString(cleaned));
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("File content is not a valid JSON object.");
  }

  return { data: parsed as Record<string, unknown>, cleaned };
}

/**
 * Auto-detects schema and parses Google AI Studio or Gemini API exports into a unified AST.
 */
export function parseConversationJson(rawText: string, fileName: string): ConversationDocument {
  const { data, cleaned } = parseJsonPayload(rawText);
  const contentHash = computeContentHash(cleaned);
  const rawJsonBytes = new TextEncoder().encode(cleaned).byteLength;

  const chunkedPrompt = data.chunkedPrompt as Record<string, unknown> | undefined;
  if (chunkedPrompt && Array.isArray(chunkedPrompt.chunks)) {
    return parseAiStudioChunked(data, cleaned, rawJsonBytes, contentHash, fileName);
  }

  if (Array.isArray(data.contents)) {
    return parseGeminiApiContents(data, cleaned, rawJsonBytes, contentHash, fileName);
  }

  throw new Error("Unrecognized schema: expected 'chunkedPrompt.chunks' or 'contents' array.");
}