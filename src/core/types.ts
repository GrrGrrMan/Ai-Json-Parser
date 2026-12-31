export type RoleType = "user" | "model" | "system";

export type OutputFormat = "markdown" | "plaintext" | "xml" | "clean-json";

export type ThoughtMode = "collapsible" | "omit" | "inline" | "only";

export type CodeExecMode = "keep-all" | "strip-output" | "strip-all";

export type ExportPreset = "custom" | "obsidian" | "llm-context" | "clean-prose" | "raw";

export type XmlEscapeMode = "escape" | "cdata";

export type FenceStyle = "auto" | "fixed-3";

export interface GroundingCitation {
  startIndex?: number;
  endIndex?: number;
  uri?: string;
  title?: string;
}

export interface TextBlock {
  id: string;
  kind: "text";
  text: string;
  customText?: string;
  excluded: boolean;
  tokenCount?: number;
  createTime?: string;
}

export interface ThoughtBlock {
  id: string;
  kind: "thought";
  text: string;
  customText?: string;
  excluded: boolean;
  tokenCount?: number;
  createTime?: string;
}

export interface CodeExecutionBlock {
  id: string;
  kind: "codeExecution";
  language: string;
  code: string;
  customCode?: string;
  output?: string;
  customOutput?: string;
  outcome?: string;
  excluded: boolean;
  stripOutput?: boolean;
  tokenCount?: number;
  createTime?: string;
}

export type AttachmentSource =
  | "driveDocument"
  | "driveImage"
  | "driveVideo"
  | "driveAudio"
  | "fileData"
  | "inlineData"
  | "inlineImage";

export interface AttachmentBlock {
  id: string;
  kind: "attachment";
  source: AttachmentSource;
  idOrUri: string;
  displayName?: string;
  mimeType?: string;
  sizeBytes?: number;
  inlineData?: string; // base64 payload for inlineImage / small inlineData images
  inlinedText?: string; // opt-in cached text fetched from Drive (text/* / json)
  excluded: boolean;
  tokenCount?: number;
  createTime?: string;
}

export interface ToolCallBlock {
  id: string;
  kind: "toolCall";
  name: string;
  args: unknown;
  response?: unknown;
  excluded: boolean;
  tokenCount?: number;
  createTime?: string;
}

export type ContentBlock =
  | TextBlock
  | ThoughtBlock
  | CodeExecutionBlock
  | AttachmentBlock
  | ToolCallBlock;

export interface ConversationMessage {
  id: string;
  role: RoleType;
  blocks: ContentBlock[];
  excluded: boolean;
  createTime?: string;
  finishReason?: string;
  officialTokenCount?: number;
  citations?: GroundingCitation[];
}

export interface RunSettings {
  model?: string;
  temperature?: number;
  topP?: number;
  topK?: number;
  maxOutputTokens?: number;
  thinkingBudget?: number;
  thinkingLevel?: string;
  tools?: string[];
  safetySettings?: Array<{ category?: string; threshold?: string }>;
  [key: string]: unknown;
}

export type SourceSchema = "ai-studio-chunked" | "gemini-api-contents";

export interface ConversationDocument {
  id: string;
  contentHash: string;
  sourceSchema: SourceSchema;
  originalFileName: string;
  title: string;
  systemInstruction: string;
  runSettings?: RunSettings;
  pendingDrafts?: string[];
  messages: ConversationMessage[];
  rawJsonString: string;
  rawJsonBytes: number;
  rawChunkCount: number;
  hasOfficialTokenCounts: boolean;
  officialTokensTotal: number;
  createdAt: number;
}

export interface ExportConfig {
  preset: ExportPreset;
  format: OutputFormat;
  thoughtMode: ThoughtMode;
  codeExecMode: CodeExecMode;
  includeRoleHeaders: boolean;
  includeSystemPrompt: boolean;
  includeFrontmatter: boolean;
  includeRunSettings: boolean;
  includeTimestamps: boolean;
  includeImages: boolean;
  includeFiles: boolean;
  bundleImagesInZip: boolean;
  bundleFilesInZip: boolean;
  includeCitations: boolean;
  includeTurnNumbers: boolean;
  maskSecrets: boolean;
  normalizeBlankLines: boolean;
  fenceStyle: FenceStyle;
  xmlEscapeMode: XmlEscapeMode;
  sliceLastNTurns: number; // Logical messages (0 = keep all)
}

export interface TokenMetrics {
  rawJsonChars: number;
  rawJsonTokensEst: number;
  contentChars: number;
  contentTokensEst: number;
  officialTokensTotal: number;
  hasOfficialTokenCounts: boolean;
  exportedChars: number;
  exportedTokensEst: number;
  contentSavedPercent: number;
  rawJsonSavedPercent: number;
  totalMessagesCount: number;
  activeMessagesCount: number;
  thoughtsCount: number;
  codeBlocksCount: number;
  attachmentsCount: number;
  toolCallsCount: number;
}

export interface IngestionWarning {
  fileName: string;
  reason: string;
}

/**
 * Shared predicate identifying image attachment blocks across parser, tokenizer, compiler, and UI.
 */
export function isImageAttachmentBlock(
  block: Pick<AttachmentBlock, "source" | "mimeType">
): boolean {
  return (
    block.source === "driveImage" ||
    block.source === "inlineImage" ||
    Boolean(block.mimeType?.startsWith("image/"))
  );
}