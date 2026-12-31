import React, { useState } from "react";
import { ArrowUpToLine, Check, Copy, Eye, EyeOff, Trash2 } from "lucide-react";
import { ConversationMessage } from "../../core/types";
import { useDocumentStore } from "../../store/useDocumentStore";
import { useSettingsStore } from "../../store/useSettingsStore";
import { estimateMessageTokens } from "../../core/tokenizer";
import { BlockView } from "./BlockView";

interface TurnCardProps {
  docId: string;
  message: ConversationMessage;
  displayIndex: number;
  exportedIndex?: number;
  isOutsideWindow: boolean;
}

export const TurnCard: React.FC<TurnCardProps> = ({
  docId,
  message,
  displayIndex,
  exportedIndex,
  isOutsideWindow,
}) => {
  const { config } = useSettingsStore();
  const {
    toggleMessageExcluded,
    deleteMessage,
    setMessagesExcludedBefore,
  } = useDocumentStore();

  const [copied, setCopied] = useState(false);

  const estTokens = estimateMessageTokens(message, config);
  const isInactive = message.excluded || isOutsideWindow || exportedIndex === undefined;

  const handleCopyMessage = async () => {
    const combined = message.blocks
      .filter((b) => !b.excluded)
      .map((b) => {
        if (b.kind === "text" || b.kind === "thought") return b.customText ?? b.text;
        if (b.kind === "codeExecution") {
          const code = b.customCode ?? b.code;
          const out = b.customOutput ?? b.output;
          return [code, out].filter(Boolean).join("\n\n");
        }
        if (b.kind === "attachment") return `[${b.source}: ${b.idOrUri}]`;
        return JSON.stringify(b);
      })
      .filter(Boolean)
      .join("\n\n");

    if (!combined) return;
    await navigator.clipboard.writeText(combined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const roleBadgeClass =
    message.role === "user"
      ? "bg-sky-500/10 text-sky-400 border-sky-500/20"
      : message.role === "system"
      ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
      : "bg-indigo-500/10 text-indigo-400 border-indigo-500/20";

  return (
    <article
      className={`border rounded-xl p-3.5 transition-all ${
        isInactive
          ? "border-zinc-800/80 bg-zinc-900/20 opacity-60"
          : "border-app-border bg-app-card hover:border-zinc-700"
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`px-2 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wider border ${roleBadgeClass}`}
          >
            {exportedIndex !== undefined
              ? `Turn ${exportedIndex} · ${message.role}`
              : `#${displayIndex} · ${message.role}`}
          </span>

          <span className={`text-[11px] font-mono ${isInactive ? "line-through text-zinc-600" : "text-zinc-400"}`}>
            {message.officialTokenCount !== undefined
              ? `${estTokens.toLocaleString()} tok`
              : `~${estTokens.toLocaleString()} tok`}
          </span>

          <span className="text-[10px] text-zinc-500">
            {message.blocks.length} block{message.blocks.length === 1 ? "" : "s"}
          </span>

          {message.createTime && (
            <span className="text-[10px] font-mono text-zinc-500 hidden sm:inline">
              {message.createTime.slice(0, 19).replace("T", " ")}Z
            </span>
          )}

          {isOutsideWindow && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700/50">
              Outside Last {config.sliceLastNTurns}
            </span>
          )}
          {message.excluded && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700/50">
              Excluded
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {displayIndex > 1 && (
            <button
              onClick={() => setMessagesExcludedBefore(docId, message.id, true)}
              className="p-1 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
              title="Exclude all turns before this one"
            >
              <ArrowUpToLine size={13} />
            </button>
          )}
          <button
            onClick={handleCopyMessage}
            className="p-1 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
            title="Copy message"
          >
            {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
          </button>
          <button
            onClick={() => toggleMessageExcluded(docId, message.id)}
            className="p-1 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
            title={message.excluded ? "Include turn" : "Exclude turn"}
          >
            {message.excluded ? <EyeOff size={13} className="text-zinc-500" /> : <Eye size={13} />}
          </button>
          <button
            onClick={() => deleteMessage(docId, message.id)}
            className="p-1 rounded text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
            title="Delete turn"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      <div className="space-y-2">
        {message.blocks.map((block) => (
          <BlockView
            key={block.id}
            docId={docId}
            messageId={message.id}
            block={block}
            messageExcluded={message.excluded || isOutsideWindow}
          />
        ))}
      </div>

      {message.citations && message.citations.length > 0 && (
        <div className="mt-2.5 pt-2 border-t border-zinc-800/80 text-[11px] text-zinc-400">
          <span className="font-medium text-zinc-300 mr-2">Citations:</span>
          {message.citations.map((c, idx) => (
            <span key={idx} className="mr-2">
              {c.uri ? (
                <a
                  href={c.uri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-indigo-400 hover:underline"
                >
                  {c.title || c.uri}
                </a>
              ) : (
                c.title
              )}
            </span>
          ))}
        </div>
      )}
    </article>
  );
};