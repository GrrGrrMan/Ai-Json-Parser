import { ExportConfig } from "../../types";
import type { NormalizedBlock, NormalizedDocument } from "../index";

function formatBlock(block: NormalizedBlock): string {
  switch (block.kind) {
    case "text":
      return block.text;
    case "thought":
      return `[Thinking Process]\n${block.text}`;
    case "codeExecution": {
      const parts: string[] = [];
      if (block.code) {
        parts.push(`[Code: ${block.language}]\n${block.code}`);
      }
      if (block.output) {
        const label = block.outcome ? `[Execution Output: ${block.outcome}]` : "[Execution Output]";
        parts.push(`${label}\n${block.output}`);
      }
      return parts.join("\n\n");
    }
    case "attachment": {
      const parts = [block.source, block.idOrUri];
      if (block.displayName) parts.push(block.displayName);
      if (block.mimeType) parts.push(block.mimeType);
      if (block.localPath) parts.push(`file: ${block.localPath}`);
      if (block.tokenCount !== undefined) parts.push(`${block.tokenCount} tokens`);
      const header = `[Attachment: ${parts.join(" | ")}]`;
      return block.inlinedText ? `${header}\n${block.inlinedText}` : header;
    }
    case "toolCall": {
      const parts = [`[Tool Call: ${block.name}]`];
      if (block.args !== undefined) parts.push(`Args: ${JSON.stringify(block.args)}`);
      if (block.response !== undefined) parts.push(`Response: ${JSON.stringify(block.response)}`);
      return parts.join("\n");
    }
  }
}

export function renderPlaintext(doc: NormalizedDocument, config: ExportConfig): string {
  const sections: string[] = [];

  if (doc.runSettings) {
    const entries: string[] = [];
    if (doc.runSettings.model) entries.push(`model=${doc.runSettings.model}`);
    if (doc.runSettings.temperature !== undefined) entries.push(`temperature=${doc.runSettings.temperature}`);
    if (doc.runSettings.thinkingLevel) entries.push(`thinkingLevel=${doc.runSettings.thinkingLevel}`);
    if (doc.runSettings.tools?.length) entries.push(`tools=${doc.runSettings.tools.join(",")}`);
    if (entries.length > 0) {
      sections.push(`--- RUN SETTINGS ---\n${entries.join(" | ")}`);
    }
  }

  if (doc.systemInstruction) {
    const header = config.includeRoleHeaders ? "--- SYSTEM INSTRUCTION ---\n" : "";
    sections.push(`${header}${doc.systemInstruction}`);
  }

  for (const message of doc.messages) {
    const blockStrings = message.blocks.map(formatBlock).filter(Boolean);
    if (blockStrings.length === 0) continue;

    let body = blockStrings.join("\n\n");
    if (message.citations?.length) {
      const citLines = message.citations.map((c) => c.uri ? `- ${c.title || c.uri}: ${c.uri}` : `- ${c.title}`);
      body += `\n\nSources:\n${citLines.join("\n")}`;
    }

    if (config.includeRoleHeaders) {
      const prefix = config.includeTurnNumbers ? `Turn ${message.index}: ` : "";
      const timeSuffix =
        config.includeTimestamps && message.createTime ? ` [${message.createTime}]` : "";
      sections.push(`--- ${prefix}${message.role.toUpperCase()}${timeSuffix} ---\n${body}`);
    } else {
      sections.push(body);
    }
  }

  return sections.join("\n\n");
}