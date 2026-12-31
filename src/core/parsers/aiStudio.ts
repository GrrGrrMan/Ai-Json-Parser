import {
  ContentBlock,
  ConversationDocument,
  ConversationMessage,
  GroundingCitation,
  RoleType,
  RunSettings,
} from "../types";

function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeRole(rawRole: unknown): RoleType {
  if (typeof rawRole !== "string") return "model";
  const lower = rawRole.toLowerCase();
  if (lower === "user") return "user";
  if (lower === "system") return "system";
  return "model";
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
  const rootSys = data.systemInstruction;
  if (typeof rootSys === "string") return rootSys.trim();
  if (rootSys && typeof rootSys === "object") {
    const parts = (rootSys as Record<string, unknown>).parts;
    if (Array.isArray(parts)) {
      return parts
        .map((p) => (typeof (p as Record<string, unknown>)?.text === "string" ? String((p as Record<string, unknown>).text).trim() : ""))
        .filter(Boolean)
        .join("\n\n");
    }
    const text = (rootSys as Record<string, unknown>).text;
    if (typeof text === "string") return text.trim();
  }

  const chunkedSys = (data.chunkedPrompt as Record<string, unknown> | undefined)?.systemInstruction;
  if (typeof chunkedSys === "string") return chunkedSys.trim();
  if (chunkedSys && typeof chunkedSys === "object") {
    const parts = (chunkedSys as Record<string, unknown>).parts;
    if (Array.isArray(parts)) {
      return parts
        .map((p) => (typeof (p as Record<string, unknown>)?.text === "string" ? String((p as Record<string, unknown>).text).trim() : ""))
        .filter(Boolean)
        .join("\n\n");
    }
  }

  return "";
}

function extractRunSettings(data: Record<string, unknown>): RunSettings | undefined {
  const raw = data.runSettings;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;

  const rs = raw as Record<string, unknown>;
  const tools: string[] = [];
  if (rs.enableCodeExecution) tools.push("codeExecution");
  if (rs.enableSearchAsATool || (rs.googleSearch && typeof rs.googleSearch === "object")) tools.push("googleSearch");
  if (rs.enableBrowseAsATool) tools.push("urlBrowse");
  if (rs.enableImageSearch) tools.push("imageSearch");
  if (rs.enableGoogleMaps) tools.push("googleMaps");

  const safetySettings = Array.isArray(rs.safetySettings)
    ? rs.safetySettings
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
        .map((s) => ({
          category: typeof s.category === "string" ? s.category : undefined,
          threshold: typeof s.threshold === "string" ? s.threshold : undefined,
        }))
    : undefined;

  return {
    model: typeof rs.model === "string" ? rs.model : undefined,
    temperature: typeof rs.temperature === "number" ? rs.temperature : undefined,
    topP: typeof rs.topP === "number" ? rs.topP : undefined,
    topK: typeof rs.topK === "number" ? rs.topK : undefined,
    maxOutputTokens: typeof rs.maxOutputTokens === "number" ? rs.maxOutputTokens : undefined,
    thinkingBudget: typeof rs.thinkingBudget === "number" ? rs.thinkingBudget : undefined,
    thinkingLevel: typeof rs.thinkingLevel === "string" ? rs.thinkingLevel : undefined,
    tools: tools.length > 0 ? Array.from(new Set(tools)) : undefined,
    safetySettings,
  };
}

function extractCitations(source: Record<string, unknown>): GroundingCitation[] {
  const grounding = source.grounding ?? source.groundingMetadata;
  if (!grounding || typeof grounding !== "object") return [];

  const g = grounding as Record<string, unknown>;
  const citations: GroundingCitation[] = [];

  if (Array.isArray(g.groundingChunks)) {
    for (const item of g.groundingChunks) {
      const web = (item as Record<string, unknown>)?.web as Record<string, unknown> | undefined;
      if (web && (typeof web.uri === "string" || typeof web.title === "string")) {
        citations.push({
          uri: typeof web.uri === "string" ? web.uri : undefined,
          title: typeof web.title === "string" ? web.title : undefined,
        });
      }
    }
  }

  if (Array.isArray(g.groundingSources)) {
    for (const item of g.groundingSources) {
      const src = item as Record<string, unknown>;
      if (src && (typeof src.uri === "string" || typeof src.title === "string")) {
        citations.push({
          uri: typeof src.uri === "string" ? src.uri : undefined,
          title: typeof src.title === "string" ? src.title : undefined,
        });
      }
    }
  }

  return citations;
}

function appendOrPairCodeExecution(
  blocks: ContentBlock[],
  execObj: Record<string, unknown> | undefined,
  resultObj: Record<string, unknown> | undefined,
  tokenCount: number | undefined,
  createTime: string | undefined
): boolean {
  const code = typeof execObj?.code === "string" ? execObj.code : "";
  const rawLang = typeof execObj?.language === "string" ? execObj.language : "python";
  const language = rawLang.trim().toLowerCase() || "python";
  const output = typeof resultObj?.output === "string" ? resultObj.output : undefined;
  const outcome = typeof resultObj?.outcome === "string" ? resultObj.outcome : undefined;

  if (!code && output === undefined && !outcome) return false;

  // Pair standalone codeExecutionResult with the immediately preceding codeExecution block if it lacks output
  if (!code && output !== undefined && blocks.length > 0) {
    const prev = blocks[blocks.length - 1];
    if (prev.kind === "codeExecution" && prev.output === undefined) {
      prev.output = output;
      prev.outcome = outcome ?? prev.outcome;
      if (typeof tokenCount === "number") {
        prev.tokenCount = (prev.tokenCount ?? 0) + tokenCount;
      }
      return true;
    }
  }

  blocks.push({
    id: makeId(),
    kind: "codeExecution",
    language,
    code,
    output,
    outcome,
    excluded: false,
    tokenCount,
    createTime,
  });
  return true;
}

function extractBlocksFromChunk(chunk: Record<string, unknown>, targetBlocks: ContentBlock[]): void {
  const tokenCount = typeof chunk.tokenCount === "number" ? chunk.tokenCount : undefined;
  const createTime = typeof chunk.createTime === "string" ? chunk.createTime : undefined;
  const isThought = Boolean(chunk.isThought || chunk.thought);

  let consumed = false;

  // 1. Primary top-level text (note: in AI Studio exports, parts[].text duplicates chunk.text)
  if (typeof chunk.text === "string" && chunk.text.trim().length > 0) {
    targetBlocks.push({
      id: makeId(),
      kind: isThought ? "thought" : "text",
      text: chunk.text.trim(),
      excluded: false,
      tokenCount,
      createTime,
    });
    consumed = true;
  }

  // 2. Code execution & results
  const execObj =
    chunk.executableCode && typeof chunk.executableCode === "object"
      ? (chunk.executableCode as Record<string, unknown>)
      : undefined;
  const resultObj =
    chunk.codeExecutionResult && typeof chunk.codeExecutionResult === "object"
      ? (chunk.codeExecutionResult as Record<string, unknown>)
      : undefined;

  if (execObj || resultObj) {
    if (appendOrPairCodeExecution(targetBlocks, execObj, resultObj, consumed ? undefined : tokenCount, createTime)) {
      consumed = true;
    }
  }

  // 3. Drive attachments (document, image, video, audio)
  const driveFields: Array<{
    key: "driveDocument" | "driveImage" | "driveVideo" | "driveAudio";
    defaultMime?: string;
  }> = [
    { key: "driveDocument" },
    { key: "driveImage", defaultMime: "image/*" },
    { key: "driveVideo", defaultMime: "video/*" },
    { key: "driveAudio", defaultMime: "audio/*" },
  ];

  for (const { key, defaultMime } of driveFields) {
    const rawDrive = chunk[key];
    if (rawDrive && typeof rawDrive === "object") {
      const ref = rawDrive as Record<string, unknown>;
      targetBlocks.push({
        id: makeId(),
        kind: "attachment",
        source: key,
        idOrUri: typeof ref.id === "string" ? ref.id : "unknown",
        displayName: typeof ref.displayName === "string" ? ref.displayName : undefined,
        mimeType: typeof ref.mimeType === "string" ? ref.mimeType : defaultMime,
        excluded: false,
        tokenCount: consumed ? undefined : tokenCount,
        createTime,
      });
      consumed = true;
    }
  }

  // 3b. Inline model/code-execution images (e.g. matplotlib/cv2 crops)
  if (chunk.inlineImage && typeof chunk.inlineImage === "object") {
    const img = chunk.inlineImage as Record<string, unknown>;
    const mimeType = typeof img.mimeType === "string" ? img.mimeType : "image/png";
    const rawData = typeof img.data === "string" ? img.data : undefined;
    const estBytes = rawData ? Math.floor((rawData.length * 3) / 4) : undefined;
    const ext = mimeType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
    // Keep base64 payload for thumbnail/copy/ZIP export when <= 4 MB decoded
    const keepInlineData = rawData && (estBytes ?? 0) <= 4 * 1024 * 1024 ? rawData : undefined;
    targetBlocks.push({
      id: makeId(),
      kind: "attachment",
      source: "inlineImage",
      idOrUri: `inline-image.${ext}`,
      displayName: typeof img.displayName === "string" ? img.displayName : `inline_image.${ext}`,
      mimeType,
      sizeBytes: estBytes,
      inlineData: keepInlineData,
      excluded: false,
      tokenCount: consumed ? undefined : tokenCount,
      createTime,
    });
    consumed = true;
  }

  // 4. FileData / InlineData
  if (chunk.fileData && typeof chunk.fileData === "object") {
    const fd = chunk.fileData as Record<string, unknown>;
    targetBlocks.push({
      id: makeId(),
      kind: "attachment",
      source: "fileData",
      idOrUri: typeof fd.fileUri === "string" ? fd.fileUri : "unknown",
      displayName: typeof fd.displayName === "string" ? fd.displayName : undefined,
      mimeType: typeof fd.mimeType === "string" ? fd.mimeType : undefined,
      excluded: false,
      tokenCount: consumed ? undefined : tokenCount,
      createTime,
    });
    consumed = true;
  }

  if (chunk.inlineData && typeof chunk.inlineData === "object") {
    const id = chunk.inlineData as Record<string, unknown>;
    const mimeType = typeof id.mimeType === "string" ? id.mimeType : undefined;
    targetBlocks.push({
      id: makeId(),
      kind: "attachment",
      source: "inlineData",
      idOrUri: `[inline ${mimeType || "binary"}]`,
      displayName: typeof id.displayName === "string" ? id.displayName : undefined,
      mimeType,
      excluded: false,
      tokenCount: consumed ? undefined : tokenCount,
      createTime,
    });
    consumed = true;
  }

  // 5. Function calls / responses
  if (chunk.functionCall && typeof chunk.functionCall === "object") {
    const fc = chunk.functionCall as Record<string, unknown>;
    targetBlocks.push({
      id: makeId(),
      kind: "toolCall",
      name: typeof fc.name === "string" ? fc.name : "tool",
      args: fc.args,
      excluded: false,
      tokenCount: consumed ? undefined : tokenCount,
      createTime,
    });
    consumed = true;
  }

  if (chunk.functionResponse && typeof chunk.functionResponse === "object") {
    const fr = chunk.functionResponse as Record<string, unknown>;
    const name = typeof fr.name === "string" ? fr.name : "tool";
    const prev = targetBlocks[targetBlocks.length - 1];
    if (prev && prev.kind === "toolCall" && prev.name === name && prev.response === undefined) {
      prev.response = fr.response;
    } else {
      targetBlocks.push({
        id: makeId(),
        kind: "toolCall",
        name,
        args: undefined,
        response: fr.response,
        excluded: false,
        tokenCount: consumed ? undefined : tokenCount,
        createTime,
      });
    }
    consumed = true;
  }

  // 6. Fallback: inspect parts[] only if top-level fields yielded nothing
  if (!consumed && Array.isArray(chunk.parts)) {
    const joinedText = chunk.parts
      .map((p) => (typeof (p as Record<string, unknown>)?.text === "string" ? String((p as Record<string, unknown>).text) : ""))
      .join("")
      .trim();

    if (joinedText) {
      targetBlocks.push({
        id: makeId(),
        kind: isThought ? "thought" : "text",
        text: joinedText,
        excluded: false,
        tokenCount,
        createTime,
      });
    }

    for (const part of chunk.parts) {
      if (!part || typeof part !== "object") continue;
      const p = part as Record<string, unknown>;
      if (p.executableCode || p.codeExecutionResult) {
        appendOrPairCodeExecution(
          targetBlocks,
          p.executableCode as Record<string, unknown> | undefined,
          p.codeExecutionResult as Record<string, unknown> | undefined,
          undefined,
          createTime
        );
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
        targetBlocks.push({
          id: makeId(),
          kind: "attachment",
          source: "inlineData",
          idOrUri: `[inline ${mimeType || "binary"}]`,
          mimeType,
          sizeBytes: estBytes,
          inlineData: keepInlineData,
          excluded: false,
          createTime,
        });
      }
      if (p.inlineImage && typeof p.inlineImage === "object") {
        const img = p.inlineImage as Record<string, unknown>;
        const mimeType = typeof img.mimeType === "string" ? img.mimeType : "image/png";
        const rawData = typeof img.data === "string" ? img.data : undefined;
        const estBytes = rawData ? Math.floor((rawData.length * 3) / 4) : undefined;
        const ext = mimeType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
        const keepInlineData = rawData && (estBytes ?? 0) <= 4 * 1024 * 1024 ? rawData : undefined;
        targetBlocks.push({
          id: makeId(),
          kind: "attachment",
          source: "inlineImage",
          idOrUri: `inline-image.${ext}`,
          displayName: `inline_image.${ext}`,
          mimeType,
          sizeBytes: estBytes,
          inlineData: keepInlineData,
          excluded: false,
          createTime,
        });
      }
      if (p.fileData && typeof p.fileData === "object") {
        const fd = p.fileData as Record<string, unknown>;
        targetBlocks.push({
          id: makeId(),
          kind: "attachment",
          source: "fileData",
          idOrUri: typeof fd.fileUri === "string" ? fd.fileUri : "unknown",
          mimeType: typeof fd.mimeType === "string" ? fd.mimeType : undefined,
          excluded: false,
          createTime,
        });
      }
    }
  }
}

export function parseAiStudioChunked(
  data: Record<string, unknown>,
  rawJsonString: string,
  rawJsonBytes: number,
  contentHash: string,
  fileName: string
): ConversationDocument {
  const chunkedPrompt = data.chunkedPrompt as Record<string, unknown>;
  const rawChunks = (Array.isArray(chunkedPrompt.chunks) ? chunkedPrompt.chunks : []).filter(
    (c): c is Record<string, unknown> => Boolean(c && typeof c === "object")
  );

  const systemInstruction = extractSystemInstruction(data);
  const runSettings = extractRunSettings(data);

  const pendingDrafts = Array.isArray(chunkedPrompt.pendingInputs)
    ? chunkedPrompt.pendingInputs
        .map((item) => (typeof (item as Record<string, unknown>)?.text === "string" ? String((item as Record<string, unknown>).text).trim() : ""))
        .filter(Boolean)
    : [];

  const messages: ConversationMessage[] = [];
  let hasOfficialTokenCounts = false;
  let officialTokensTotal = 0;

  for (const chunk of rawChunks) {
    const role = normalizeRole(chunk.role);
    const chunkTokens = typeof chunk.tokenCount === "number" ? chunk.tokenCount : undefined;
    if (chunkTokens !== undefined) {
      hasOfficialTokenCounts = true;
      officialTokensTotal += chunkTokens;
    }

    const citations = extractCitations(chunk);
    const tempBlocks: ContentBlock[] = [];
    const lastMessage = messages[messages.length - 1];
    const shouldMerge = lastMessage && lastMessage.role === role;

    if (shouldMerge) {
      const prevCount = lastMessage.blocks.length;
      extractBlocksFromChunk(chunk, lastMessage.blocks);
      const addedSomething = lastMessage.blocks.length > prevCount || lastMessage.blocks.some((b) => b.kind === "codeExecution");

      if (addedSomething && chunkTokens !== undefined) {
        lastMessage.officialTokenCount = (lastMessage.officialTokenCount ?? 0) + chunkTokens;
      }
      if (typeof chunk.finishReason === "string") {
        lastMessage.finishReason = chunk.finishReason;
      }
      if (citations.length > 0) {
        lastMessage.citations = [...(lastMessage.citations ?? []), ...citations];
      }
    } else {
      extractBlocksFromChunk(chunk, tempBlocks);
      if (tempBlocks.length === 0) continue;

      messages.push({
        id: makeId(),
        role,
        blocks: tempBlocks,
        excluded: false,
        createTime: typeof chunk.createTime === "string" ? chunk.createTime : undefined,
        finishReason: typeof chunk.finishReason === "string" ? chunk.finishReason : undefined,
        officialTokenCount: chunkTokens,
        citations: citations.length > 0 ? citations : undefined,
      });
    }
  }

  if (messages.length === 0 && !systemInstruction) {
    throw new Error("The conversation file contains no readable messages or prompt data.");
  }

  return {
    id: makeId(),
    contentHash,
    sourceSchema: "ai-studio-chunked",
    originalFileName: fileName,
    title: deriveTitle(fileName),
    systemInstruction,
    runSettings,
    pendingDrafts: pendingDrafts.length > 0 ? pendingDrafts : undefined,
    messages,
    rawJsonString,
    rawJsonBytes,
    rawChunkCount: rawChunks.length,
    hasOfficialTokenCounts,
    officialTokensTotal,
    createdAt: Date.now(),
  };
}