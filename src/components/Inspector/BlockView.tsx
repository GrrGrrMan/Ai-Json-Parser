import React, { useEffect, useState } from "react";
import {
  Brain,
  Check,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileMinus2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  RotateCcw,
  Terminal,
  Trash2,
  Wrench,
} from "lucide-react";
import { ContentBlock, isImageAttachmentBlock } from "../../core/types";
import { useDocumentStore } from "../../store/useDocumentStore";
import { useSettingsStore } from "../../store/useSettingsStore";
import { useDriveStore } from "../../store/useDriveStore";
import {
  base64ToBlob,
  copyImageBlobToClipboard,
  downloadDriveFileBlob,
  downloadDriveFileText,
} from "../../core/googleDrive";
import { sanitizeFileName } from "../../core/filenames";
import { estimateBlockTokens } from "../../core/tokenizer";

const INLINE_WARN_BYTES = 20 * 1024;
const INLINE_MAX_BYTES = 500 * 1024;

interface BlockViewProps {
  docId: string;
  messageId: string;
  block: ContentBlock;
  messageExcluded: boolean;
}

export const BlockView: React.FC<BlockViewProps> = ({
  docId,
  messageId,
  block,
  messageExcluded,
}) => {
  const { config } = useSettingsStore();
  const {
    toggleBlockExcluded,
    updateBlockText,
    resetBlockText,
    toggleCodeStripOutput,
    updateCodeBlock,
    deleteBlock,
    setAttachmentInlinedText,
    setStatusNotice,
  } = useDocumentStore();
  const { fileIndex, getActiveAccounts } = useDriveStore();

  const [isEditing, setIsEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  // Release ObjectURLs immediately on hide/unmount to avoid RAM leaks
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const initialText =
    block.kind === "text" || block.kind === "thought"
      ? (block.customText ?? block.text)
      : "";
  const initialCode = block.kind === "codeExecution" ? (block.customCode ?? block.code) : "";
  const initialOutput =
    block.kind === "codeExecution" ? (block.customOutput ?? block.output ?? "") : "";

  const [draftText, setDraftText] = useState(initialText);
  const [draftCode, setDraftCode] = useState(initialCode);
  const [draftOutput, setDraftOutput] = useState(initialOutput);

  useEffect(() => {
    setDraftText(initialText);
    setDraftCode(initialCode);
    setDraftOutput(initialOutput);
  }, [initialText, initialCode, initialOutput]);

  const omittedByThoughtMode =
    (block.kind === "thought" && config.thoughtMode === "omit") ||
    (block.kind !== "thought" && config.thoughtMode === "only");
  const omittedByCodeMode =
    block.kind === "codeExecution" && config.codeExecMode === "strip-all";
  const omittedByAttachmentMode =
    block.kind === "attachment" &&
    (isImageAttachmentBlock(block) ? !config.includeImages : !config.includeFiles);

  const isOmitted =
    messageExcluded ||
    block.excluded ||
    omittedByThoughtMode ||
    omittedByCodeMode ||
    omittedByAttachmentMode;

  const isCodeOutputHidden =
    block.kind === "codeExecution" &&
    (config.codeExecMode === "strip-output" || Boolean(block.stripOutput));

  const hasCustomEdit =
    ((block.kind === "text" || block.kind === "thought") && block.customText !== undefined) ||
    (block.kind === "codeExecution" &&
      (block.customCode !== undefined || block.customOutput !== undefined));

  const blockTokens = messageExcluded ? 0 : estimateBlockTokens(block, config);

  const getCopyPayload = (): string => {
    switch (block.kind) {
      case "text":
      case "thought":
        return block.customText ?? block.text;
      case "codeExecution": {
        const parts: string[] = [];
        const code = block.customCode ?? block.code;
        const output = block.customOutput ?? block.output;
        if (code) parts.push(code);
        if (output && !isCodeOutputHidden) parts.push(output);
        return parts.join("\n\n");
      }
      case "attachment":
        return block.idOrUri;
      case "toolCall":
        return JSON.stringify(
          { name: block.name, args: block.args, response: block.response },
          null,
          2
        );
    }
  };

  const handleCopy = async () => {
    const text = getCopyPayload();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const saveEdit = () => {
    if (block.kind === "text" || block.kind === "thought") {
      updateBlockText(docId, messageId, block.id, draftText);
    } else if (block.kind === "codeExecution") {
      updateCodeBlock(docId, messageId, block.id, {
        customCode: draftCode,
        customOutput: block.output !== undefined || draftOutput ? draftOutput : undefined,
      });
    }
    setIsEditing(false);
  };

  const canEdit = block.kind === "text" || block.kind === "thought" || block.kind === "codeExecution";

  const isDriveAttachment =
    block.kind === "attachment" &&
    block.source.startsWith("drive") &&
    block.idOrUri !== "unknown";

  const isImageAttachment =
    block.kind === "attachment" &&
    (block.source === "driveImage" ||
      block.source === "inlineImage" ||
      Boolean(block.mimeType?.startsWith("image/")));

  const isTextLikeAttachment =
    block.kind === "attachment" &&
    isDriveAttachment &&
    !isImageAttachment &&
    Boolean(
      block.mimeType?.startsWith("text/") ||
        block.mimeType === "application/json" ||
        !block.mimeType
    );

  const findAccountForFile = (fileId: string) => {
    const active = getActiveAccounts();
    if (active.length === 0) return null;
    const indexedAccountId = fileIndex[fileId]?.accountId;
    if (indexedAccountId) {
      const exact = active.find((a) => a.id === indexedAccountId);
      if (exact) return exact;
    }
    return active[0];
  };

  const fetchAttachmentBlob = async (): Promise<Blob | null> => {
    if (block.kind !== "attachment") return null;
    if (block.inlineData) {
      return base64ToBlob(block.inlineData, block.mimeType || "image/png");
    }
    if (!isDriveAttachment) return null;
    const account = findAccountForFile(block.idOrUri);
    if (!account) {
      setMediaError("Connect a Google Drive account first.");
      return null;
    }
    return downloadDriveFileBlob(account, block.idOrUri, block.mimeType);
  };

  const handleTogglePreview = async () => {
    if (block.kind !== "attachment") return;
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
      return;
    }
    setMediaBusy(true);
    setMediaError(null);
    try {
      const blob = await fetchAttachmentBlob();
      if (blob) {
        setPreviewUrl(URL.createObjectURL(blob));
      }
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : String(err));
    } finally {
      setMediaBusy(false);
    }
  };

  const handleCopyImage = async () => {
    setMediaBusy(true);
    setMediaError(null);
    try {
      const blob = await fetchAttachmentBlob();
      if (!blob) return;
      await copyImageBlobToClipboard(blob);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
      setStatusNotice("Copied image as PNG to clipboard.");
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : String(err));
    } finally {
      setMediaBusy(false);
    }
  };

  const handleDownloadAttachment = async () => {
    if (block.kind !== "attachment") return;
    setMediaBusy(true);
    setMediaError(null);
    try {
      const blob = await fetchAttachmentBlob();
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = sanitizeFileName(block.displayName || block.idOrUri);
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : String(err));
    } finally {
      setMediaBusy(false);
    }
  };

  const handleInlineText = async () => {
    if (block.kind !== "attachment" || !isDriveAttachment) return;
    if (block.sizeBytes !== undefined && block.sizeBytes > INLINE_MAX_BYTES) {
      setMediaError("File exceeds 500 KB inline limit — keeping as reference to protect memory.");
      return;
    }
    if (block.sizeBytes !== undefined && block.sizeBytes > INLINE_WARN_BYTES) {
      const ok = window.confirm(
        `This attachment is ${(block.sizeBytes / 1024).toFixed(1)} KB and may add many tokens. Inline it anyway?`
      );
      if (!ok) return;
    }
    const account = findAccountForFile(block.idOrUri);
    if (!account) {
      setMediaError("Connect a Google Drive account first.");
      return;
    }
    setMediaBusy(true);
    setMediaError(null);
    try {
      const text = await downloadDriveFileText(account, block.idOrUri);
      if (new TextEncoder().encode(text).byteLength > INLINE_MAX_BYTES) {
        setMediaError("File exceeds 500 KB inline limit — keeping as reference to protect memory.");
        return;
      }
      setAttachmentInlinedText(docId, messageId, block.id, text);
      setStatusNotice(`Inlined ${block.displayName || block.idOrUri}.`);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : String(err));
    } finally {
      setMediaBusy(false);
    }
  };

  const frameClass = (() => {
    if (isOmitted) return "bg-zinc-900/30 border-zinc-800/70 opacity-50";
    if (block.kind === "thought") return "bg-amber-500/5 border-amber-500/20";
    if (block.kind === "codeExecution") return "bg-emerald-500/5 border-emerald-500/20";
    if (block.kind === "attachment") return "bg-sky-500/5 border-sky-500/20";
    if (block.kind === "toolCall") return "bg-violet-500/5 border-violet-500/20";
    return "bg-zinc-900/40 border-zinc-800/80";
  })();

  return (
    <div className={`border rounded-lg p-2.5 transition-all ${frameClass}`}>
      <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
        <div className="flex items-center gap-1.5 text-[11px] flex-wrap">
          {block.kind === "thought" && (
            <span className="flex items-center gap-1 text-amber-400 font-medium">
              <Brain size={12} /> Thinking
            </span>
          )}
          {block.kind === "codeExecution" && (
            <span className="flex items-center gap-1 text-emerald-400 font-medium">
              <Terminal size={12} /> Code ({block.language})
              {block.outcome && (
                <span className="text-[10px] px-1 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                  {block.outcome}
                </span>
              )}
            </span>
          )}
          {block.kind === "attachment" && (
            <span className="flex items-center gap-1 text-sky-400 font-medium">
              <Paperclip size={12} /> {block.source}
            </span>
          )}
          {block.kind === "toolCall" && (
            <span className="flex items-center gap-1 text-violet-400 font-medium">
              <Wrench size={12} /> Tool: {block.name}
            </span>
          )}
          {block.kind === "text" && (
            <span className="text-zinc-500 font-medium uppercase tracking-wider text-[10px]">
              Text
            </span>
          )}

          <span className={`font-mono text-[10px] ${isOmitted ? "line-through text-zinc-600" : "text-zinc-400"}`}>
            {block.tokenCount !== undefined ? `${blockTokens} tok` : `~${blockTokens} tok`}
          </span>

          {hasCustomEdit && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300">
              edited
            </span>
          )}
          {omittedByThoughtMode && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
              hidden by thought mode
            </span>
          )}
          {omittedByCodeMode && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
              stripped by code mode
            </span>
          )}
          {omittedByAttachmentMode && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
              attachments off
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {block.kind === "codeExecution" && block.output !== undefined && (
            <button
              onClick={() => toggleCodeStripOutput(docId, messageId, block.id)}
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                block.stripOutput
                  ? "border-amber-500/30 text-amber-300 bg-amber-500/10"
                  : "border-zinc-700/60 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800"
              }`}
              title="Toggle execution output inclusion for this block"
            >
              {block.stripOutput ? "Output Off" : "Output On"}
            </button>
          )}
          {hasCustomEdit && (
            <button
              onClick={() => resetBlockText(docId, messageId, block.id)}
              className="p-1 rounded text-zinc-400 hover:text-amber-300 hover:bg-zinc-800 transition-colors"
              title="Reset block to original text"
            >
              <RotateCcw size={12} />
            </button>
          )}
          <button
            onClick={handleCopy}
            className="p-1 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
            title="Copy block"
          >
            {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
          </button>
          {canEdit && (
            <button
              onClick={() => setIsEditing((prev) => !prev)}
              className="p-1 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
              title="Edit block"
            >
              <Edit3 size={12} />
            </button>
          )}
          <button
            onClick={() => toggleBlockExcluded(docId, messageId, block.id)}
            className="p-1 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
            title={block.excluded ? "Include block" : "Exclude block"}
          >
            {block.excluded ? <EyeOff size={12} className="text-zinc-500" /> : <Eye size={12} />}
          </button>
          <button
            onClick={() => deleteBlock(docId, messageId, block.id)}
            className="p-1 rounded text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
            title="Delete block"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {/* Content / Editor */}
      {isEditing ? (
        <div className="space-y-2 mt-1">
          {(block.kind === "text" || block.kind === "thought") && (
            <textarea
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              className="w-full bg-app-input border border-app-border rounded-md p-2 text-xs font-mono text-zinc-200 outline-none focus:border-indigo-500 h-32"
            />
          )}
          {block.kind === "codeExecution" && (
            <>
              <div>
                <div className="text-[10px] text-zinc-400 mb-1">Code</div>
                <textarea
                  value={draftCode}
                  onChange={(e) => setDraftCode(e.target.value)}
                  className="w-full bg-app-input border border-app-border rounded-md p-2 text-xs font-mono text-zinc-200 outline-none focus:border-emerald-500 h-28"
                />
              </div>
              <div>
                <div className="text-[10px] text-zinc-400 mb-1">Execution Output</div>
                <textarea
                  value={draftOutput}
                  onChange={(e) => setDraftOutput(e.target.value)}
                  className="w-full bg-app-input border border-app-border rounded-md p-2 text-xs font-mono text-zinc-200 outline-none focus:border-emerald-500 h-20"
                />
              </div>
            </>
          )}
          <div className="flex justify-end gap-2">
            <button
              onClick={() => {
                setDraftText(initialText);
                setDraftCode(initialCode);
                setDraftOutput(initialOutput);
                setIsEditing(false);
              }}
              className="px-2 py-1 text-[11px] rounded bg-zinc-800 text-zinc-400 hover:text-zinc-200"
            >
              Cancel
            </button>
            <button
              onClick={saveEdit}
              className="px-2 py-1 text-[11px] rounded bg-indigo-600 text-white hover:bg-indigo-500"
            >
              Save
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {(block.kind === "text" || block.kind === "thought") && (
            <div className="text-xs text-zinc-300 font-mono whitespace-pre-wrap max-h-56 overflow-y-auto leading-relaxed">
              {block.customText ?? block.text}
            </div>
          )}

          {block.kind === "codeExecution" && (
            <div className="space-y-2">
              {(block.customCode ?? block.code) && (
                <pre className="text-[11px] font-mono text-emerald-100/90 bg-zinc-950/70 border border-zinc-800 rounded p-2 overflow-x-auto max-h-48">
                  {block.customCode ?? block.code}
                </pre>
              )}
              {block.output !== undefined && (
                <div
                  className={`rounded border p-2 ${
                    isCodeOutputHidden
                      ? "bg-zinc-900/50 border-zinc-800 text-zinc-500"
                      : "bg-zinc-950/70 border-zinc-800/80 text-zinc-300"
                  }`}
                >
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">
                    {isCodeOutputHidden ? "Execution Output (stripped on export)" : "Execution Output"}
                  </div>
                  <pre className="text-[11px] font-mono whitespace-pre-wrap overflow-x-auto max-h-40">
                    {block.customOutput ?? block.output}
                  </pre>
                </div>
              )}
            </div>
          )}

          {block.kind === "attachment" && (
            <div className="space-y-2">
              <div className="text-xs font-mono text-sky-200/90 flex items-center justify-between gap-2 flex-wrap">
                {isDriveAttachment ? (
                  <a
                    href={`https://drive.google.com/file/d/${encodeURIComponent(block.idOrUri)}/view`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 break-all text-sky-300 hover:text-sky-200 hover:underline"
                    title="Open file in Google Drive"
                  >
                    <span>{block.displayName || block.idOrUri}</span>
                    <ExternalLink size={11} className="shrink-0" />
                  </a>
                ) : (
                  <span className="break-all">{block.displayName || block.idOrUri}</span>
                )}
                <span className="text-[10px] text-zinc-400">
                  {[
                    isDriveAttachment && block.displayName ? block.idOrUri.slice(0, 12) + "…" : undefined,
                    block.mimeType,
                    block.sizeBytes !== undefined
                      ? block.sizeBytes < 1024
                        ? `${block.sizeBytes} B`
                        : `${(block.sizeBytes / 1024).toFixed(1)} KB`
                      : undefined,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "referenced attachment"}
                </span>
              </div>

              {/* Lazy On-Demand Media & Text Actions */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {isImageAttachment && (Boolean(block.inlineData) || isDriveAttachment) && (
                  <>
                    <button
                      disabled={mediaBusy}
                      onClick={() => void handleTogglePreview()}
                      className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/25 disabled:opacity-50 transition-colors"
                    >
                      {mediaBusy ? <Loader2 size={11} className="animate-spin" /> : <ImageIcon size={11} />}
                      <span>{previewUrl ? "Hide Preview" : "Load Preview"}</span>
                    </button>
                    <button
                      disabled={mediaBusy}
                      onClick={() => void handleCopyImage()}
                      className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-50 transition-colors"
                      title="Fetch/decode and copy as PNG to clipboard"
                    >
                      <Copy size={11} />
                      <span>Copy PNG</span>
                    </button>
                    <button
                      disabled={mediaBusy}
                      onClick={() => void handleDownloadAttachment()}
                      className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-50 transition-colors"
                    >
                      <Download size={11} />
                      <span>Save</span>
                    </button>
                  </>
                )}

                {isTextLikeAttachment && (
                  block.inlinedText !== undefined ? (
                    <button
                      onClick={() => setAttachmentInlinedText(docId, messageId, block.id, undefined)}
                      className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/25 transition-colors"
                    >
                      <FileMinus2 size={11} />
                      <span>Remove Inlined Text</span>
                    </button>
                  ) : (
                    <button
                      disabled={mediaBusy}
                      onClick={() => void handleInlineText()}
                      className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/25 disabled:opacity-50 transition-colors"
                      title="Fetch text content from Drive and include in export"
                    >
                      {mediaBusy ? <Loader2 size={11} className="animate-spin" /> : <FileText size={11} />}
                      <span>Inline Text</span>
                    </button>
                  )
                )}
              </div>

              {mediaError && (
                <div className="text-[10px] text-rose-300">{mediaError}</div>
              )}

              {previewUrl && (
                <div className="rounded-md overflow-hidden border border-zinc-800 bg-zinc-950/80 inline-block max-w-full">
                  <img
                    src={previewUrl}
                    alt={block.displayName || block.idOrUri}
                    loading="lazy"
                    decoding="async"
                    className="max-h-64 max-w-full object-contain block"
                  />
                </div>
              )}

              {block.inlinedText !== undefined && (
                <pre className="text-[11px] font-mono text-sky-100/90 bg-zinc-950/70 border border-zinc-800 rounded p-2 whitespace-pre-wrap overflow-x-auto max-h-40">
                  {block.inlinedText}
                </pre>
              )}
            </div>
          )}

          {block.kind === "toolCall" && (
            <pre className="text-[11px] font-mono text-violet-100/90 bg-zinc-950/70 border border-zinc-800 rounded p-2 overflow-x-auto max-h-48">
              {JSON.stringify({ args: block.args, response: block.response }, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};