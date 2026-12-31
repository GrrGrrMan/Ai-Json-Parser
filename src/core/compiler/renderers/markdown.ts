import { ExportConfig, isImageAttachmentBlock } from "../../types";
import type { NormalizedBlock, NormalizedDocument } from "../index";
import { wrapCodeFence } from "../fencing";

function yamlString(value: string): string {
  return JSON.stringify(value);
}

function formatRunSettingsSummary(doc: NormalizedDocument): string {
  const rs = doc.runSettings;
  if (!rs) return "";

  const entries: string[] = [];
  if (rs.model) entries.push(`model: ${rs.model}`);
  if (rs.temperature !== undefined) entries.push(`temperature: ${rs.temperature}`);
  if (rs.topP !== undefined) entries.push(`topP: ${rs.topP}`);
  if (rs.topK !== undefined) entries.push(`topK: ${rs.topK}`);
  if (rs.maxOutputTokens !== undefined) entries.push(`maxOutputTokens: ${rs.maxOutputTokens}`);
  if (rs.thinkingLevel) entries.push(`thinkingLevel: ${rs.thinkingLevel}`);
  if (rs.thinkingBudget !== undefined) entries.push(`thinkingBudget: ${rs.thinkingBudget}`);
  if (rs.tools?.length) entries.push(`tools: [${rs.tools.join(", ")}]`);

  if (entries.length === 0) return "";
  return `> **Run Settings:** ${entries.join(" | ")}`;
}

function formatBlock(block: NormalizedBlock, config: ExportConfig): string {
  switch (block.kind) {
    case "text":
      return block.text;
    case "thought": {
      if (config.thoughtMode === "collapsible") {
        return `<details>\n<summary>Thinking Process</summary>\n\n${block.text}\n\n</details>`;
      }
      return `> **Thinking Process**\n>\n${block.text
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n")}`;
    }
    case "codeExecution": {
      const parts: string[] = [];
      if (block.code) {
        parts.push(wrapCodeFence(block.code, block.language, config.fenceStyle));
      }
      if (block.output) {
        const label = block.outcome ? `[Execution Output: ${block.outcome}]` : "[Execution Output]";
        parts.push(wrapCodeFence(`${label}\n${block.output}`, "text", config.fenceStyle));
      }
      return parts.join("\n\n");
    }
    case "attachment": {
      const label = block.displayName || block.idOrUri;
      const isImg = isImageAttachmentBlock(block);

      if (block.localPath) {
        const localLink = isImg
          ? `![${label}](${block.localPath})`
          : `[${label}](${block.localPath})`;
        if (block.inlinedText) {
          return `${localLink}\n\n${wrapCodeFence(block.inlinedText, "text", config.fenceStyle)}`;
        }
        return localLink;
      }

      const isDrive = block.source.startsWith("drive") && block.idOrUri !== "unknown";
      const idRef = isDrive
        ? `[\`${block.idOrUri}\`](https://drive.google.com/file/d/${encodeURIComponent(block.idOrUri)}/view)`
        : `\`${block.idOrUri}\``;
      const meta: string[] = [block.source, `id: ${idRef}`];
      if (block.displayName) meta.push(`name: ${block.displayName}`);
      if (block.mimeType) meta.push(`mime: ${block.mimeType}`);
      if (block.tokenCount !== undefined) meta.push(`${block.tokenCount.toLocaleString()} tokens`);
      const header = `> **[Attachment]** ${meta.join(" · ")}`;
      if (block.inlinedText) {
        return `${header}\n\n${wrapCodeFence(block.inlinedText, "text", config.fenceStyle)}`;
      }
      return header;
    }
    case "toolCall": {
      const sections: string[] = [`**Tool Call:** \`${block.name}\``];
      if (block.args !== undefined) {
        sections.push(wrapCodeFence(JSON.stringify(block.args, null, 2), "json", config.fenceStyle));
      }
      if (block.response !== undefined) {
        sections.push(wrapCodeFence(JSON.stringify(block.response, null, 2), "json", config.fenceStyle));
      }
      return sections.join("\n\n");
    }
  }
}

export function renderMarkdown(doc: NormalizedDocument, config: ExportConfig): string {
  const sections: string[] = [];

  if (config.includeFrontmatter) {
    const firstDate = doc.messages.find((m) => m.createTime)?.createTime?.slice(0, 10);
    const dateStr = firstDate || new Date(doc.createdAt).toISOString().slice(0, 10);

    const fm: string[] = [
      "---",
      `title: ${yamlString(doc.title)}`,
      `date: ${dateStr}`,
      `original_file: ${yamlString(doc.originalFileName)}`,
      `schema: ${yamlString(doc.sourceSchema)}`,
      `messages: ${doc.messages.length}`,
    ];
    if (doc.hasOfficialTokenCounts) {
      fm.push(`official_tokens: ${doc.officialTokensTotal}`);
    }
    if (doc.runSettings?.model) {
      fm.push(`model: ${yamlString(doc.runSettings.model)}`);
    }
    if (doc.runSettings?.thinkingLevel) {
      fm.push(`thinking_level: ${yamlString(doc.runSettings.thinkingLevel)}`);
    }
    fm.push("tags:", "  - ai-chat-export", "  - gemini", "---");
    sections.push(fm.join("\n"));
  }

  if (config.includeRunSettings && !config.includeFrontmatter) {
    const summary = formatRunSettingsSummary(doc);
    if (summary) sections.push(summary);
  }

  if (doc.systemInstruction) {
    const header = config.includeRoleHeaders ? "### SYSTEM INSTRUCTION\n\n" : "";
    sections.push(`${header}${doc.systemInstruction}`);
  }

  for (const message of doc.messages) {
    const renderedBlocks = message.blocks
      .map((block) => formatBlock(block, config))
      .filter(Boolean);

    if (renderedBlocks.length === 0) continue;

    let body = renderedBlocks.join("\n\n");

    if (message.citations?.length) {
      const citationLines = message.citations.map((c, idx) => {
        const label = c.title || c.uri || `Source ${idx + 1}`;
        return c.uri ? `- [${label}](${c.uri})` : `- ${label}`;
      });
      body += `\n\n**Sources:**\n${citationLines.join("\n")}`;
    }

    if (config.includeRoleHeaders) {
      const roleLabel = message.role.toUpperCase();
      const turnPrefix = config.includeTurnNumbers ? `Turn ${message.index}: ` : "";
      const timeSuffix =
        config.includeTimestamps && message.createTime ? ` _(${message.createTime})_` : "";
      sections.push(`### ${turnPrefix}${roleLabel}${timeSuffix}\n\n${body}`);
    } else {
      sections.push(body);
    }
  }

  return sections.join("\n\n");
}