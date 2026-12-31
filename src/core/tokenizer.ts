import {
  ContentBlock,
  ConversationDocument,
  ConversationMessage,
  ExportConfig,
  isImageAttachmentBlock,
  TokenMetrics,
} from "./types";

const CHARS_PER_TOKEN = 3.85;

/**
 * Subword token estimation heuristic (~3.85 chars per token for mixed prose & code).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/**
 * Extracts raw character payload of a single block for baseline content accounting.
 */
export function getBlockRawTextLength(block: ContentBlock, includeOutput = true): number {
  switch (block.kind) {
    case "text":
    case "thought":
      return (block.customText ?? block.text).length;
    case "codeExecution": {
      const codeLen = (block.customCode ?? block.code).length;
      const outLen = includeOutput && !block.stripOutput
        ? (block.customOutput ?? block.output ?? "").length
        : 0;
      return codeLen + outLen;
    }
    case "attachment":
      return (
        block.idOrUri.length +
        (block.displayName?.length ?? 0) +
        (block.inlinedText?.length ?? 0)
      );
    case "toolCall":
      return (
        block.name.length +
        JSON.stringify(block.args ?? "").length +
        (block.response !== undefined ? JSON.stringify(block.response).length : 0)
      );
  }
}

/**
 * Estimates effective token count for a single block under active export config.
 */
export function estimateBlockTokens(block: ContentBlock, config?: ExportConfig): number {
  if (block.excluded) return 0;

  if (config) {
    if (block.kind === "thought" && config.thoughtMode === "omit") return 0;
    if (block.kind !== "thought" && config.thoughtMode === "only") return 0;
    if (block.kind === "codeExecution" && config.codeExecMode === "strip-all") return 0;
    if (block.kind === "attachment") {
      const isImg = isImageAttachmentBlock(block);
      if (isImg && !config.includeImages) return 0;
      if (!isImg && !config.includeFiles) return 0;
    }
  }

  // Prefer official tokenCount when present and block text has not been edited
  if (typeof block.tokenCount === "number") {
    const isUneditedText =
      (block.kind === "text" || block.kind === "thought") && block.customText === undefined;
    const isUneditedAttachment =
      block.kind === "attachment" && block.inlinedText === undefined;
    if (isUneditedText || isUneditedAttachment) {
      return block.tokenCount;
    }
  }

  const includeOutput =
    !config || (config.codeExecMode === "keep-all" && !(block.kind === "codeExecution" && block.stripOutput));

  return estimateTokens("x".repeat(getBlockRawTextLength(block, includeOutput)));
}

/**
 * Estimates effective token count for a single message under active export config.
 */
export function estimateMessageTokens(message: ConversationMessage, config?: ExportConfig): number {
  if (message.excluded) return 0;
  return message.blocks.reduce((sum, block) => sum + estimateBlockTokens(block, config), 0);
}

/**
 * Calculates document baseline content stats excluding JSON syntax, duplicate parts[], and thoughtSignatures.
 */
export function measureDocumentContent(doc: ConversationDocument): {
  contentChars: number;
  thoughtsCount: number;
  codeBlocksCount: number;
  attachmentsCount: number;
  toolCallsCount: number;
} {
  let contentChars = doc.systemInstruction.length;
  let thoughtsCount = 0;
  let codeBlocksCount = 0;
  let attachmentsCount = 0;
  let toolCallsCount = 0;

  for (const message of doc.messages) {
    for (const block of message.blocks) {
      contentChars += getBlockRawTextLength(block, true);
      if (block.kind === "thought") thoughtsCount++;
      else if (block.kind === "codeExecution") codeBlocksCount++;
      else if (block.kind === "attachment") attachmentsCount++;
      else if (block.kind === "toolCall") toolCallsCount++;
    }
  }

  return {
    contentChars,
    thoughtsCount,
    codeBlocksCount,
    attachmentsCount,
    toolCallsCount,
  };
}

/**
 * Computes honest token reduction metrics comparing exported output against both
 * actual conversation content and raw JSON size.
 */
export function calculateMetrics(
  doc: ConversationDocument,
  compiledOutput: string
): TokenMetrics {
  const {
    contentChars,
    thoughtsCount,
    codeBlocksCount,
    attachmentsCount,
    toolCallsCount,
  } = measureDocumentContent(doc);

  const rawJsonChars = doc.rawJsonString.length;
  const rawJsonTokensEst = estimateTokens(doc.rawJsonString);
  const contentTokensEst = contentChars > 0 ? Math.ceil(contentChars / CHARS_PER_TOKEN) : 0;
  const exportedChars = compiledOutput.length;
  const exportedTokensEst = estimateTokens(compiledOutput);

  const contentSavedPercent =
    contentTokensEst > 0
      ? Math.max(0, Math.round(((contentTokensEst - exportedTokensEst) / contentTokensEst) * 100))
      : 0;

  const rawJsonSavedPercent =
    rawJsonTokensEst > 0
      ? Math.max(0, Math.round(((rawJsonTokensEst - exportedTokensEst) / rawJsonTokensEst) * 100))
      : 0;

  return {
    rawJsonChars,
    rawJsonTokensEst,
    contentChars,
    contentTokensEst,
    officialTokensTotal: doc.officialTokensTotal,
    hasOfficialTokenCounts: doc.hasOfficialTokenCounts,
    exportedChars,
    exportedTokensEst,
    contentSavedPercent,
    rawJsonSavedPercent,
    totalMessagesCount: doc.messages.length,
    activeMessagesCount: doc.messages.filter((m) => !m.excluded).length,
    thoughtsCount,
    codeBlocksCount,
    attachmentsCount,
    toolCallsCount,
  };
}