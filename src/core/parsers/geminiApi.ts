import {
  ContentBlock,
  ConversationDocument,
  ConversationMessage,
  RoleType,
} from "../types";

function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeRole(rawRole: unknown): RoleType {
  if (typeof rawRole !== "string") return "user";
  const lower = rawRole.toLowerCase();
  if (lower === "model" || lower === "assistant") return "model";
  if (lower === "system") return "system";
  return "user";
}

function deriveTitle(fileName: string): string {
  const stem = fileName
    .replace(/\.[^/.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stem || "Untitled Chat";
}

function extractSystemInstruction(data: Record<string, unknown>): string {
  const sys = data.systemInstruction;
  if (typeof sys === "string") return sys.trim();
  if (!sys || typeof sys !== "object") return "";
  const parts = (sys as Record<string, unknown>).parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) => (typeof (p as Record<string, unknown>)?.text === "string" ? String((p as Record<string, unknown>).text).trim() : ""))
    .filter(Boolean)
    .join("\n\n");
}

export function parseGeminiApiContents(
  data: Record<string, unknown>,
  rawJsonString: string,
  rawJsonBytes: number,
  contentHash: string,
  fileName: string
): ConversationDocument {
  const rawContents = (Array.isArray(data.contents) ? data.contents : []).filter(
    (c): c is Record<string, unknown> => Boolean(c && typeof c === "object")
  );

  const systemInstruction = extractSystemInstruction(data);
  const messages: ConversationMessage[] = [];
  let rawChunkCount = 0;

  for (const content of rawContents) {
    const role = normalizeRole(content.role);
    const parts = Array.isArray(content.parts) ? content.parts : [];
    const blocks: ContentBlock[] = [];

    for (const part of parts) {
      if (!part || typeof part !== "object") continue;
      rawChunkCount++;
      const p = part as Record<string, unknown>;

      if (typeof p.text === "string" && p.text.trim().length > 0) {
        blocks.push({
          id: makeId(),
          kind: p.thought ? "thought" : "text",
          text: p.text.trim(),
          excluded: false,
        });
      }

      if (p.executableCode && typeof p.executableCode === "object") {
        const ec = p.executableCode as Record<string, unknown>;
        const language = (typeof ec.language === "string" ? ec.language : "python").trim().toLowerCase() || "python";
        blocks.push({
          id: makeId(),
          kind: "codeExecution",
          language,
          code: typeof ec.code === "string" ? ec.code : "",
          excluded: false,
        });
      }

      if (p.codeExecutionResult && typeof p.codeExecutionResult === "object") {
        const res = p.codeExecutionResult as Record<string, unknown>;
        const output = typeof res.output === "string" ? res.output : "";
        const outcome = typeof res.outcome === "string" ? res.outcome : undefined;
        const prev = blocks[blocks.length - 1];
        if (prev && prev.kind === "codeExecution" && prev.output === undefined) {
          prev.output = output;
          prev.outcome = outcome;
        } else {
          blocks.push({
            id: makeId(),
            kind: "codeExecution",
            language: "python",
            code: "",
            output,
            outcome,
            excluded: false,
          });
        }
      }

      if (p.fileData && typeof p.fileData === "object") {
        const fd = p.fileData as Record<string, unknown>;
        blocks.push({
          id: makeId(),
          kind: "attachment",
          source: "fileData",
          idOrUri: typeof fd.fileUri === "string" ? fd.fileUri : "unknown",
          mimeType: typeof fd.mimeType === "string" ? fd.mimeType : undefined,
          excluded: false,
        });
      }

      if (p.inlineData && typeof p.inlineData === "object") {
        const id = p.inlineData as Record<string, unknown>;
        const mimeType = typeof id.mimeType === "string" ? id.mimeType : undefined;
        const rawData = typeof id.data === "string" ? id.data : undefined;
        const estBytes = rawData ? Math.floor((rawData.length * 3) / 4) : undefined;
        const keepInlineData =
          rawData && mimeType?.startsWith("image/") && (estBytes ?? 0) <= 4 * 1024 * 1024
            ? rawData
            : undefined;
        blocks.push({
          id: makeId(),
          kind: "attachment",
          source: "inlineData",
          idOrUri: `[inline ${mimeType || "binary"}]`,
          mimeType,
          sizeBytes: estBytes,
          inlineData: keepInlineData,
          excluded: false,
        });
      }

      if (p.functionCall && typeof p.functionCall === "object") {
        const fc = p.functionCall as Record<string, unknown>;
        blocks.push({
          id: makeId(),
          kind: "toolCall",
          name: typeof fc.name === "string" ? fc.name : "tool",
          args: fc.args,
          excluded: false,
        });
      }

      if (p.functionResponse && typeof p.functionResponse === "object") {
        const fr = p.functionResponse as Record<string, unknown>;
        const name = typeof fr.name === "string" ? fr.name : "tool";
        const prev = blocks[blocks.length - 1];
        if (prev && prev.kind === "toolCall" && prev.name === name && prev.response === undefined) {
          prev.response = fr.response;
        } else {
          blocks.push({
            id: makeId(),
            kind: "toolCall",
            name,
            args: undefined,
            response: fr.response,
            excluded: false,
          });
        }
      }
    }

    if (blocks.length === 0) continue;

    const lastMessage = messages[messages.length - 1];
    if (lastMessage && lastMessage.role === role) {
      lastMessage.blocks.push(...blocks);
    } else {
      messages.push({
        id: makeId(),
        role,
        blocks,
        excluded: false,
      });
    }
  }

  if (messages.length === 0 && !systemInstruction) {
    throw new Error("The conversation file contains no readable messages or prompt data.");
  }

  return {
    id: makeId(),
    contentHash,
    sourceSchema: "gemini-api-contents",
    originalFileName: fileName,
    title: deriveTitle(fileName),
    systemInstruction,
    messages,
    rawJsonString,
    rawJsonBytes,
    rawChunkCount,
    hasOfficialTokenCounts: false,
    officialTokensTotal: 0,
    createdAt: Date.now(),
  };
}