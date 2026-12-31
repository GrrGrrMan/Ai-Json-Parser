import { ExportConfig } from "../../types";
import type { NormalizedDocument } from "../index";

/**
 * Emits a stripped, schema-clean JSON export without duplicate parts[] arrays
 * or thoughtSignature base64 blobs.
 */
export function renderCleanJson(doc: NormalizedDocument, config: ExportConfig): string {
  const payload: Record<string, unknown> = {
    title: doc.title,
    sourceFile: doc.originalFileName,
    sourceSchema: doc.sourceSchema,
  };

  if (doc.hasOfficialTokenCounts) {
    payload.officialTokensTotal = doc.officialTokensTotal;
  }

  if (doc.runSettings) {
    payload.runSettings = doc.runSettings;
  }

  if (doc.systemInstruction) {
    payload.systemInstruction = doc.systemInstruction;
  }

  payload.messages = doc.messages.map((msg) => {
    const out: Record<string, unknown> = {
      index: msg.index,
      role: msg.role,
      blocks: msg.blocks,
    };
    if (config.includeTimestamps && msg.createTime) out.createTime = msg.createTime;
    if (msg.finishReason) out.finishReason = msg.finishReason;
    if (msg.officialTokenCount !== undefined) out.tokenCount = msg.officialTokenCount;
    if (msg.citations?.length) out.citations = msg.citations;
    return out;
  });

  return JSON.stringify(payload, null, 2);
}