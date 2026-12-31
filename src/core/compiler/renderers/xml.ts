import { ExportConfig } from "../../types";
import type { NormalizedBlock, NormalizedDocument } from "../index";

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatTextPayload(value: string, mode: ExportConfig["xmlEscapeMode"]): string {
  if (mode === "cdata") {
    const safe = value.replace(/]]>/g, "]]]]><![CDATA[>");
    return `<![CDATA[\n${safe}\n]]>`;
  }
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatBlock(block: NormalizedBlock, config: ExportConfig): string {
  const mode = config.xmlEscapeMode;

  switch (block.kind) {
    case "text":
      return formatTextPayload(block.text, mode);
    case "thought":
      return `<thought>\n${formatTextPayload(block.text, mode)}\n</thought>`;
    case "codeExecution": {
      const attrs = [`language="${escapeAttr(block.language)}"`];
      if (block.outcome) attrs.push(`outcome="${escapeAttr(block.outcome)}"`);
      const inner: string[] = [];
      if (block.code) {
        inner.push(`<code>\n${formatTextPayload(block.code, mode)}\n</code>`);
      }
      if (block.output) {
        inner.push(`<output>\n${formatTextPayload(block.output, mode)}\n</output>`);
      }
      return `<code_execution ${attrs.join(" ")}>\n${inner.join("\n")}\n</code_execution>`;
    }
    case "attachment": {
      const attrs = [
        `source="${escapeAttr(block.source)}"`,
        `id="${escapeAttr(block.idOrUri)}"`,
      ];
      if (block.displayName) attrs.push(`name="${escapeAttr(block.displayName)}"`);
      if (block.mimeType) attrs.push(`mime_type="${escapeAttr(block.mimeType)}"`);
      if (block.localPath) attrs.push(`local_path="${escapeAttr(block.localPath)}"`);
      if (block.tokenCount !== undefined) attrs.push(`tokens="${block.tokenCount}"`);
      if (block.inlinedText) {
        return `<attachment ${attrs.join(" ")}>\n${formatTextPayload(block.inlinedText, mode)}\n</attachment>`;
      }
      return `<attachment ${attrs.join(" ")} />`;
    }
    case "toolCall": {
      const inner: string[] = [];
      if (block.args !== undefined) {
        inner.push(`<args>\n${formatTextPayload(JSON.stringify(block.args, null, 2), mode)}\n</args>`);
      }
      if (block.response !== undefined) {
        inner.push(`<response>\n${formatTextPayload(JSON.stringify(block.response, null, 2), mode)}\n</response>`);
      }
      return `<tool_call name="${escapeAttr(block.name)}">\n${inner.join("\n")}\n</tool_call>`;
    }
  }
}

export function renderXml(doc: NormalizedDocument, config: ExportConfig): string {
  const rootAttrs = [`title="${escapeAttr(doc.title)}"`];
  if (doc.runSettings?.model) {
    rootAttrs.push(`model="${escapeAttr(doc.runSettings.model)}"`);
  }
  if (doc.hasOfficialTokenCounts) {
    rootAttrs.push(`official_tokens="${doc.officialTokensTotal}"`);
  }

  const lines: string[] = [`<conversation ${rootAttrs.join(" ")}>`];

  if (doc.runSettings) {
    const rsAttrs: string[] = [];
    if (doc.runSettings.temperature !== undefined) rsAttrs.push(`temperature="${doc.runSettings.temperature}"`);
    if (doc.runSettings.topP !== undefined) rsAttrs.push(`top_p="${doc.runSettings.topP}"`);
    if (doc.runSettings.topK !== undefined) rsAttrs.push(`top_k="${doc.runSettings.topK}"`);
    if (doc.runSettings.thinkingLevel) rsAttrs.push(`thinking_level="${escapeAttr(doc.runSettings.thinkingLevel)}"`);
    if (rsAttrs.length > 0) {
      lines.push(`  <run_settings ${rsAttrs.join(" ")} />`);
    }
  }

  if (doc.systemInstruction) {
    lines.push(
      `  <system_instruction>\n${formatTextPayload(doc.systemInstruction, config.xmlEscapeMode)}\n  </system_instruction>`
    );
  }

  for (const message of doc.messages) {
    const blockStrings = message.blocks
      .map((block) => formatBlock(block, config))
      .filter(Boolean);

    if (blockStrings.length === 0) continue;

    const attrs = [`role="${escapeAttr(message.role)}"`, `index="${message.index}"`];
    if (config.includeTimestamps && message.createTime) {
      attrs.push(`timestamp="${escapeAttr(message.createTime)}"`);
    }

    if (message.citations?.length) {
      const citLines = message.citations.map((c) => {
        const citAttrs: string[] = [];
        if (c.title) citAttrs.push(`title="${escapeAttr(c.title)}"`);
        if (c.uri) citAttrs.push(`uri="${escapeAttr(c.uri)}"`);
        return `    <citation ${citAttrs.join(" ")} />`;
      });
      blockStrings.push(`<citations>\n${citLines.join("\n")}\n</citations>`);
    }

    lines.push(`  <turn ${attrs.join(" ")}>\n${blockStrings.join("\n\n")}\n  </turn>`);
  }

  lines.push("</conversation>");
  return lines.join("\n");
}