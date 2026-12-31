import {
  AttachmentSource,
  ContentBlock,
  ConversationDocument,
  ExportConfig,
  ExportPreset,
  GroundingCitation,
  isImageAttachmentBlock,
  OutputFormat,
  RoleType,
  RunSettings,
} from "../types";
import { redactSecrets } from "./redactor";
import { renderMarkdown } from "./renderers/markdown";
import { renderXml } from "./renderers/xml";
import { renderPlaintext } from "./renderers/plaintext";
import { renderCleanJson } from "./renderers/cleanJson";

export const PRESET_CONFIGS: Record<ExportPreset, Partial<ExportConfig>> = {
  custom: {},
  obsidian: {
    format: "markdown",
    thoughtMode: "collapsible",
    codeExecMode: "keep-all",
    includeRoleHeaders: true,
    includeSystemPrompt: true,
    includeFrontmatter: true,
    includeRunSettings: true,
    includeTimestamps: false,
    includeImages: true,
    includeFiles: true,
    includeCitations: true,
    includeTurnNumbers: false,
    normalizeBlankLines: true,
    maskSecrets: true,
    fenceStyle: "auto",
  },
  "llm-context": {
    format: "xml",
    thoughtMode: "omit",
    codeExecMode: "strip-output",
    includeRoleHeaders: false,
    includeSystemPrompt: true,
    includeFrontmatter: false,
    includeRunSettings: false,
    includeTimestamps: false,
    includeImages: true,
    includeFiles: true,
    includeCitations: false,
    includeTurnNumbers: false,
    normalizeBlankLines: true,
    maskSecrets: true,
    xmlEscapeMode: "escape",
  },
  "clean-prose": {
    format: "markdown",
    thoughtMode: "omit",
    codeExecMode: "strip-output",
    includeRoleHeaders: true,
    includeSystemPrompt: false,
    includeFrontmatter: false,
    includeRunSettings: false,
    includeTimestamps: false,
    includeImages: true,
    includeFiles: true,
    includeCitations: true,
    includeTurnNumbers: false,
    normalizeBlankLines: true,
    maskSecrets: false,
    fenceStyle: "auto",
  },
  raw: {
    format: "plaintext",
    thoughtMode: "inline",
    codeExecMode: "keep-all",
    includeRoleHeaders: true,
    includeSystemPrompt: true,
    includeFrontmatter: false,
    includeRunSettings: true,
    includeTimestamps: true,
    includeImages: true,
    includeFiles: true,
    includeCitations: true,
    includeTurnNumbers: true,
    normalizeBlankLines: false,
    maskSecrets: false,
  },
};

export type NormalizedBlock =
  | { kind: "text"; text: string; tokenCount?: number }
  | { kind: "thought"; text: string; tokenCount?: number }
  | {
      kind: "codeExecution";
      language: string;
      code: string;
      output?: string;
      outcome?: string;
      tokenCount?: number;
    }
  | {
      kind: "attachment";
      source: AttachmentSource;
      idOrUri: string;
      displayName?: string;
      mimeType?: string;
      sizeBytes?: number;
      localPath?: string;
      inlinedText?: string;
      tokenCount?: number;
    }
  | {
      kind: "toolCall";
      name: string;
      args?: unknown;
      response?: unknown;
      tokenCount?: number;
    };

export interface NormalizedMessage {
  index: number;
  role: RoleType;
  blocks: NormalizedBlock[];
  createTime?: string;
  finishReason?: string;
  officialTokenCount?: number;
  citations?: GroundingCitation[];
}

export interface NormalizedDocument {
  title: string;
  originalFileName: string;
  sourceSchema: ConversationDocument["sourceSchema"];
  createdAt: number;
  systemInstruction: string;
  runSettings?: RunSettings;
  pendingDrafts?: string[];
  messages: NormalizedMessage[];
  hasOfficialTokenCounts: boolean;
  officialTokensTotal: number;
}

export function getFormatExtension(format: OutputFormat): string {
  switch (format) {
    case "markdown":
      return ".md";
    case "xml":
      return ".xml";
    case "clean-json":
      return ".json";
    case "plaintext":
      return ".txt";
  }
}

export function normalizeSpacing(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function maybeRedact(text: string, maskSecrets: boolean): string {
  return maskSecrets ? redactSecrets(text) : text;
}

function normalizeJsonValue(value: unknown, maskSecrets: boolean): unknown {
  if (value === undefined) return undefined;
  if (!maskSecrets) return value;
  const serialized = JSON.stringify(value);
  if (serialized === undefined) return undefined;
  try {
    return JSON.parse(redactSecrets(serialized));
  } catch {
    return redactSecrets(serialized);
  }
}

export interface CompileOptions {
  assetPaths?: Record<string, string>; // maps block.id or Drive fileId -> relative "./assets/..." path
}

function normalizeBlock(
  block: ContentBlock,
  config: ExportConfig,
  assetPaths?: Record<string, string>
): NormalizedBlock | null {
  if (block.excluded) return null;

  if (block.kind === "thought" && config.thoughtMode === "omit") return null;
  if (block.kind !== "thought" && config.thoughtMode === "only") return null;

  switch (block.kind) {
    case "text": {
      const content = maybeRedact(block.customText ?? block.text, config.maskSecrets).trim();
      if (!content) return null;
      return { kind: "text", text: content, tokenCount: block.tokenCount };
    }
    case "thought": {
      const content = maybeRedact(block.customText ?? block.text, config.maskSecrets).trim();
      if (!content) return null;
      return { kind: "thought", text: content, tokenCount: block.tokenCount };
    }
    case "codeExecution": {
      if (config.codeExecMode === "strip-all") return null;
      const code = maybeRedact(block.customCode ?? block.code, config.maskSecrets).trim();
      const rawOutput =
        config.codeExecMode === "keep-all" && !block.stripOutput
          ? (block.customOutput ?? block.output)
          : undefined;
      const output =
        rawOutput !== undefined ? maybeRedact(rawOutput, config.maskSecrets).trim() : undefined;

      if (!code && !output) return null;
      return {
        kind: "codeExecution",
        language: block.language || "python",
        code,
        output: output || undefined,
        outcome: block.outcome,
        tokenCount: block.tokenCount,
      };
    }
    case "attachment": {
      const isImg = isImageAttachmentBlock(block);
      if (isImg && !config.includeImages) return null;
      if (!isImg && !config.includeFiles) return null;

      const inlinedText =
        block.inlinedText !== undefined
          ? maybeRedact(block.inlinedText, config.maskSecrets).trim()
          : undefined;
      const localPath = assetPaths?.[block.id] ?? assetPaths?.[block.idOrUri];

      return {
        kind: "attachment",
        source: block.source,
        idOrUri: block.idOrUri,
        displayName: block.displayName,
        mimeType: block.mimeType,
        sizeBytes: block.sizeBytes,
        localPath,
        inlinedText: inlinedText || undefined,
        tokenCount: block.tokenCount,
      };
    }
    case "toolCall": {
      return {
        kind: "toolCall",
        name: block.name,
        args: normalizeJsonValue(block.args, config.maskSecrets),
        response: normalizeJsonValue(block.response, config.maskSecrets),
        tokenCount: block.tokenCount,
      };
    }
  }
}

/**
 * Computes which message IDs are active (non-excluded and containing renderable blocks)
 * and which fall inside the `sliceLastNTurns` window.
 */
export function getWindowedActiveMessageIds(
  doc: ConversationDocument,
  config: ExportConfig
): { activeIds: Set<string>; outsideWindowIds: Set<string> } {
  const renderableIds: string[] = [];

  for (const msg of doc.messages) {
    if (msg.excluded) continue;
    const hasBlock = msg.blocks.some((b) => normalizeBlock(b, config) !== null);
    if (hasBlock) {
      renderableIds.push(msg.id);
    }
  }

  const outsideWindowIds = new Set<string>();
  let kept = renderableIds;
  if (config.sliceLastNTurns > 0 && renderableIds.length > config.sliceLastNTurns) {
    const cutoff = renderableIds.length - config.sliceLastNTurns;
    for (let i = 0; i < cutoff; i++) {
      outsideWindowIds.add(renderableIds[i]);
    }
    kept = renderableIds.slice(cutoff);
  }

  return { activeIds: new Set(kept), outsideWindowIds };
}

/**
 * Applies exclusions, filters, redaction, and turn windowing before dispatching to a renderer.
 */
export function normalizeDocument(
  doc: ConversationDocument,
  config: ExportConfig,
  options?: CompileOptions
): NormalizedDocument {
  const filtered: Omit<NormalizedMessage, "index">[] = [];

  for (const msg of doc.messages) {
    if (msg.excluded) continue;

    const blocks: NormalizedBlock[] = [];
    for (const rawBlock of msg.blocks) {
      const normalized = normalizeBlock(rawBlock, config, options?.assetPaths);
      if (normalized) blocks.push(normalized);
    }

    if (blocks.length === 0) continue;

    filtered.push({
      role: msg.role,
      blocks,
      createTime: msg.createTime,
      finishReason: msg.finishReason,
      officialTokenCount: msg.officialTokenCount,
      citations: config.includeCitations ? msg.citations : undefined,
    });
  }

  const windowed =
    config.sliceLastNTurns > 0 && filtered.length > config.sliceLastNTurns
      ? filtered.slice(-config.sliceLastNTurns)
      : filtered;

  const messages: NormalizedMessage[] = windowed.map((m, idx) => ({
    ...m,
    index: idx + 1,
  }));

  const systemInstruction =
    config.includeSystemPrompt && doc.systemInstruction && config.thoughtMode !== "only"
      ? maybeRedact(doc.systemInstruction, config.maskSecrets).trim()
      : "";

  return {
    title: doc.title,
    originalFileName: doc.originalFileName,
    sourceSchema: doc.sourceSchema,
    createdAt: doc.createdAt,
    systemInstruction,
    runSettings: config.includeRunSettings ? doc.runSettings : undefined,
    pendingDrafts: doc.pendingDrafts,
    messages,
    hasOfficialTokenCounts: doc.hasOfficialTokenCounts,
    officialTokensTotal: doc.officialTokensTotal,
  };
}

/**
 * Compiles a ConversationDocument into the configured output format.
 */
export function compileDocument(
  doc: ConversationDocument,
  config: ExportConfig,
  options?: CompileOptions
): string {
  const normalized = normalizeDocument(doc, config, options);

  let output: string;
  switch (config.format) {
    case "markdown":
      output = renderMarkdown(normalized, config);
      break;
    case "xml":
      output = renderXml(normalized, config);
      break;
    case "clean-json":
      output = renderCleanJson(normalized, config);
      break;
    case "plaintext":
      output = renderPlaintext(normalized, config);
      break;
  }

  if (config.format !== "clean-json" && config.normalizeBlankLines) {
    output = normalizeSpacing(output);
  }

  return output ? `${output}\n` : "";
}