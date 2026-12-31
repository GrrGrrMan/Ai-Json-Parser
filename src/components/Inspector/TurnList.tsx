import React, { useMemo, useState } from "react";
import { Brain, Image as ImageIcon, Loader2, RotateCcw, Search } from "lucide-react";
import { useDocumentStore } from "../../store/useDocumentStore";
import { useSettingsStore } from "../../store/useSettingsStore";
import { useDriveStore } from "../../store/useDriveStore";
import {
  base64ToBlob,
  copyImageBlobToClipboard,
  downloadDriveFileBlob,
} from "../../core/googleDrive";
import { compileDocument, getWindowedActiveMessageIds } from "../../core/compiler";
import { calculateMetrics } from "../../core/tokenizer";
import { AttachmentBlock } from "../../core/types";
import { TurnCard } from "./TurnCard";

type FilterKind = "all" | "user" | "model" | "code" | "thought" | "attachment";

export const TurnList: React.FC = () => {
  const {
    documents,
    activeDocId,
    updateDocTitle,
    setAllThoughtsExcluded,
    restoreAllExclusions,
    setStatusNotice,
  } = useDocumentStore();
  const { config } = useSettingsStore();
  const { fileIndex, getActiveAccounts } = useDriveStore();

  const [query, setQuery] = useState("");
  const [filterKind, setFilterKind] = useState<FilterKind>("all");
  const [imgQueueIdx, setImgQueueIdx] = useState(0);
  const [isCopyingImage, setIsCopyingImage] = useState(false);

  const activeDoc = documents.find((d) => d.id === activeDocId);

  const compiled = useMemo(
    () => (activeDoc ? compileDocument(activeDoc, config) : ""),
    [activeDoc, config]
  );

  const metrics = useMemo(
    () => (activeDoc ? calculateMetrics(activeDoc, compiled) : null),
    [activeDoc, compiled]
  );

  const { activeIds, outsideWindowIds } = useMemo(
    () =>
      activeDoc
        ? getWindowedActiveMessageIds(activeDoc, config)
        : { activeIds: new Set<string>(), outsideWindowIds: new Set<string>() },
    [activeDoc, config]
  );

  const exportedIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!activeDoc) return map;
    let counter = 1;
    for (const msg of activeDoc.messages) {
      if (activeIds.has(msg.id)) {
        map.set(msg.id, counter++);
      }
    }
    return map;
  }, [activeDoc, activeIds]);

  const filteredMessages = useMemo(() => {
    if (!activeDoc) return [];
    const normalizedQuery = query.trim().toLowerCase();

    return activeDoc.messages
      .map((msg, idx) => ({ msg, displayIndex: idx + 1 }))
      .filter(({ msg }) => {
        if (filterKind === "user" && msg.role !== "user") return false;
        if (filterKind === "model" && msg.role !== "model") return false;
        if (filterKind === "code" && !msg.blocks.some((b) => b.kind === "codeExecution")) return false;
        if (filterKind === "thought" && !msg.blocks.some((b) => b.kind === "thought")) return false;
        if (filterKind === "attachment" && !msg.blocks.some((b) => b.kind === "attachment")) return false;

        if (!normalizedQuery) return true;
        return msg.blocks.some((b) => {
          if (b.kind === "text" || b.kind === "thought") {
            return (b.customText ?? b.text).toLowerCase().includes(normalizedQuery);
          }
          if (b.kind === "codeExecution") {
            return (
              (b.customCode ?? b.code).toLowerCase().includes(normalizedQuery) ||
              (b.customOutput ?? b.output ?? "").toLowerCase().includes(normalizedQuery)
            );
          }
          if (b.kind === "attachment") {
            return `${b.source} ${b.idOrUri} ${b.displayName ?? ""}`.toLowerCase().includes(normalizedQuery);
          }
          return b.name.toLowerCase().includes(normalizedQuery);
        });
      });
  }, [activeDoc, query, filterKind]);

  // Lightweight list of copyable images (references only — zero blobs cached in RAM)
  const imageQueue = useMemo(() => {
    if (!activeDoc) return [] as AttachmentBlock[];
    const list: AttachmentBlock[] = [];
    for (const msg of activeDoc.messages) {
      if (msg.excluded) continue;
      for (const b of msg.blocks) {
        if (b.excluded || b.kind !== "attachment") continue;
        const isImg =
          b.source === "driveImage" ||
          b.source === "inlineImage" ||
          Boolean(b.mimeType?.startsWith("image/"));
        const fetchable = Boolean(b.inlineData) || (b.source.startsWith("drive") && b.idOrUri !== "unknown");
        if (isImg && fetchable) list.push(b);
      }
    }
    return list;
  }, [activeDoc]);

  const handleCopyNextImage = async () => {
    if (imageQueue.length === 0) return;
    const safeIdx = imgQueueIdx % imageQueue.length;
    const item = imageQueue[safeIdx];

    setIsCopyingImage(true);
    try {
      let blob: Blob;
      if (item.inlineData) {
        blob = base64ToBlob(item.inlineData, item.mimeType || "image/png");
      } else {
        const active = getActiveAccounts();
        const indexedId = fileIndex[item.idOrUri]?.accountId;
        const account =
          (indexedId ? active.find((a) => a.id === indexedId) : undefined) ?? active[0];
        if (!account) {
          setStatusNotice("Connect a Google Drive account to copy Drive images.");
          return;
        }
        blob = await downloadDriveFileBlob(account, item.idOrUri, item.mimeType);
      }

      await copyImageBlobToClipboard(blob);
      setStatusNotice(
        `Copied image ${safeIdx + 1}/${imageQueue.length} (${item.displayName || item.idOrUri}).`
      );
      setImgQueueIdx((safeIdx + 1) % imageQueue.length);
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setIsCopyingImage(false);
    }
  };

  if (!activeDoc || !metrics) return null;

  return (
    <div className="flex flex-col h-full space-y-3">
      {/* Title & Honest Metrics Header */}
      <div className="bg-app-panel border border-app-border rounded-xl p-4 flex items-start justify-between flex-wrap gap-3">
        <div className="flex-1 min-w-[220px]">
          <input
            type="text"
            value={activeDoc.title}
            onChange={(e) => updateDocTitle(activeDoc.id, e.target.value)}
            className="text-base font-semibold text-zinc-100 bg-transparent border-b border-transparent hover:border-zinc-700 focus:border-indigo-500 outline-none w-full pb-0.5"
            placeholder="Document title..."
          />
          <div className="text-[11px] text-zinc-500 font-mono mt-1 flex items-center gap-2 flex-wrap">
            <span>{activeDoc.originalFileName}</span>
            <span>·</span>
            <span>{activeDoc.sourceSchema}</span>
            <span>·</span>
            <span>
              {activeDoc.messages.length} turns (grouped from {activeDoc.rawChunkCount} chunks)
            </span>
            {activeDoc.runSettings?.model && (
              <>
                <span>·</span>
                <span className="text-indigo-400">{activeDoc.runSettings.model}</span>
              </>
            )}
          </div>
          {activeDoc.pendingDrafts?.length ? (
            <div className="mt-1.5 text-[11px] text-amber-400">
              Contains {activeDoc.pendingDrafts.length} unsent pending draft input(s).
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-4 flex-wrap">
          <div className="text-right">
            <div className="text-[10px] text-zinc-400 uppercase font-semibold">Exported Est.</div>
            <div className="text-sm font-mono font-bold text-zinc-100">
              {metrics.exportedTokensEst.toLocaleString()}
            </div>
          </div>
          <div className="text-right pl-3 border-l border-app-border">
            <div className="text-[10px] text-zinc-400 uppercase font-semibold">
              {metrics.hasOfficialTokenCounts ? "Official Total" : "Content Base"}
            </div>
            <div className="text-sm font-mono font-bold text-zinc-300">
              {(metrics.hasOfficialTokenCounts
                ? metrics.officialTokensTotal
                : metrics.contentTokensEst
              ).toLocaleString()}
            </div>
          </div>
          <div className="text-right pl-3 border-l border-app-border">
            <div
              className="text-[10px] text-zinc-400 uppercase font-semibold"
              title="Savings relative to stripped conversation content (excluding JSON syntax & thoughtSignature blobs)"
            >
              Content Saved
            </div>
            <div className="text-sm font-mono font-bold text-emerald-400">
              {metrics.contentSavedPercent}%
            </div>
            <div
              className="text-[10px] font-mono text-zinc-500"
              title={`Total size reduction vs raw JSON (${metrics.rawJsonTokensEst.toLocaleString()} est. tokens)`}
            >
              JSON -{metrics.rawJsonSavedPercent}%
            </div>
          </div>
        </div>
      </div>

      {/* Filter & Bulk Controls */}
      <div className="bg-app-panel border border-app-border rounded-xl p-2.5 flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-[200px]">
          <div className="relative flex-1 max-w-xs">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter turns..."
              className="w-full bg-app-input border border-app-border rounded-md pl-8 pr-2.5 py-1 text-xs text-zinc-200 outline-none focus:border-indigo-500"
            />
          </div>
          <select
            value={filterKind}
            onChange={(e) => setFilterKind(e.target.value as FilterKind)}
            className="bg-app-input border border-app-border rounded-md px-2 py-1 text-xs text-zinc-200 outline-none focus:border-indigo-500"
          >
            <option value="all">All Turns ({activeDoc.messages.length})</option>
            <option value="user">User Only</option>
            <option value="model">Model Only</option>
            <option value="code">Has Code ({metrics.codeBlocksCount})</option>
            <option value="thought">Has Thoughts ({metrics.thoughtsCount})</option>
            <option value="attachment">Has Attachments ({metrics.attachmentsCount})</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {imageQueue.length > 0 && (
            <button
              disabled={isCopyingImage}
              onClick={() => void handleCopyNextImage()}
              className="flex items-center gap-1 px-2 py-1 text-[11px] rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/25 disabled:opacity-50 transition-colors"
              title="Copies one image at a time as PNG (auto-advances, zero RAM caching)"
            >
              {isCopyingImage ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <ImageIcon size={12} />
              )}
              <span>
                Copy Image {(imgQueueIdx % imageQueue.length) + 1}/{imageQueue.length}
              </span>
            </button>
          )}
          {metrics.thoughtsCount > 0 && (
            <>
              <button
                onClick={() => setAllThoughtsExcluded(activeDoc.id, true)}
                className="flex items-center gap-1 px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors"
                title="Exclude all thought blocks in this document"
              >
                <Brain size={12} className="text-amber-400" />
                <span>Hide Thoughts</span>
              </button>
              <button
                onClick={() => setAllThoughtsExcluded(activeDoc.id, false)}
                className="px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors"
              >
                Show Thoughts
              </button>
            </>
          )}
          <button
            onClick={() => restoreAllExclusions(activeDoc.id)}
            className="flex items-center gap-1 px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors"
            title="Restore all excluded turns and blocks"
          >
            <RotateCcw size={12} />
            <span>Restore All</span>
          </button>
        </div>
      </div>

      {/* Scrollable Turn Cards */}
      <div className="space-y-3 overflow-y-auto flex-1 pr-1">
        {filteredMessages.length === 0 ? (
          <div className="text-center text-xs text-zinc-500 py-10 border border-dashed border-app-border rounded-xl">
            No turns match your current filter.
          </div>
        ) : (
          filteredMessages.map(({ msg, displayIndex }) => (
            <TurnCard
              key={msg.id}
              docId={activeDoc.id}
              message={msg}
              displayIndex={displayIndex}
              exportedIndex={exportedIndexMap.get(msg.id)}
              isOutsideWindow={outsideWindowIds.has(msg.id)}
            />
          ))
        )}
      </div>
    </div>
  );
};