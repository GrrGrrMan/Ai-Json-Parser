import React, { useState } from "react";
import { Download, HardDrive, Loader2, MessageSquareText, SlidersHorizontal, Trash2 } from "lucide-react";
import { strToU8, zipSync, type Zippable } from "fflate";
import { useDocumentStore } from "../store/useDocumentStore";
import { useSettingsStore } from "../store/useSettingsStore";
import { useDriveStore } from "../store/useDriveStore";
import { compileDocument, getFormatExtension, getWindowedActiveMessageIds } from "../core/compiler";
import { buildUniqueFileNames, sanitizeFileName } from "../core/filenames";
import { base64ToBlob, downloadDriveFileBlob } from "../core/googleDrive";
import { isImageAttachmentBlock, IngestionWarning } from "../core/types";

const MAX_ZIP_ASSET_BYTES = 15 * 1024 * 1024; // 15 MB cap per individual asset
const PRECOMPRESSED_EXT_RE = /\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|ogg|zip|gz|7z|rar|pdf)$/i;

interface HeaderProps {
  onOpenSettings?: () => void;
}

function guessAssetExtension(name: string | undefined, mimeType: string | undefined): string {
  if (name && /\.[a-z0-9]{1,6}$/i.test(name)) {
    return name.slice(name.lastIndexOf(".")).toLowerCase();
  }
  const mime = (mimeType || "").toLowerCase();
  if (mime === "image/png") return ".png";
  if (mime === "image/jpeg") return ".jpg";
  if (mime === "image/webp") return ".webp";
  if (mime === "image/gif") return ".gif";
  if (mime === "text/plain") return ".txt";
  if (mime === "application/json") return ".json";
  if (mime === "application/pdf") return ".pdf";
  return "";
}

function makeAssetFileName(
  turnNumber: number,
  seq: number,
  rawName: string | undefined,
  mimeType: string | undefined
): string {
  const ext = guessAssetExtension(rawName, mimeType);
  const stemRaw = rawName && ext && rawName.toLowerCase().endsWith(ext)
    ? rawName.slice(0, -ext.length)
    : rawName || "asset";
  const safeStem = sanitizeFileName(stemRaw, "asset").replace(/\s+/g, "_");
  return `t${String(turnNumber).padStart(2, "0")}_${seq}_${safeStem}${ext}`;
}

export const Header: React.FC<HeaderProps> = ({ onOpenSettings }) => {
  const { documents, selectedDocIds, clearAll, addIngestionWarnings, setStatusNotice } = useDocumentStore();
  const { config } = useSettingsStore();
  const { fileIndex, getActiveAccounts, setDriveModalOpen } = useDriveStore();
  const activeDriveCount = getActiveAccounts().length;
  const [exportProgress, setExportProgress] = useState<string | null>(null);

  const handleDownloadSelectedZip = async () => {
    const selectedDocs = documents.filter((d) => selectedDocIds.includes(d.id));
    if (selectedDocs.length === 0 || exportProgress) return;

    const ext = getFormatExtension(config.format);
    const uniqueDocNames = buildUniqueFileNames(
      selectedDocs.map((doc) => ({ title: doc.title, ext }))
    );

    const activeDriveAccounts = getActiveAccounts();
    const zipEntries: Zippable = {};
    const warnings: IngestionWarning[] = [];
    let bundledAssetsTotal = 0;

    setExportProgress(`0/${selectedDocs.length}`);

    try {
      for (let dIdx = 0; dIdx < selectedDocs.length; dIdx++) {
        const doc = selectedDocs[dIdx];
        const docFileName = uniqueDocNames[dIdx];
        const docFolder = docFileName.slice(0, -ext.length);
        setExportProgress(`${dIdx + 1}/${selectedDocs.length}`);

        const { activeIds } = getWindowedActiveMessageIds(doc, config);
        const assetPaths: Record<string, string> = {};
        const docAssets: Array<{ zipRelPath: string; bytes: Uint8Array; precompressed: boolean }> = [];
        const dedupeByDriveId = new Map<string, string>();

        let exportedTurnNumber = 0;

        for (const msg of doc.messages) {
          if (!activeIds.has(msg.id)) continue;
          exportedTurnNumber++;
          let seqInTurn = 0;

          for (const block of msg.blocks) {
            if (block.excluded || block.kind !== "attachment") continue;

            const isImg = isImageAttachmentBlock(block);
            if (isImg && (!config.includeImages || !config.bundleImagesInZip)) continue;
            if (!isImg && (!config.includeFiles || !config.bundleFilesInZip)) continue;

            const isDrive = block.source.startsWith("drive") && block.idOrUri !== "unknown";

            // Deduplicate repeated references to the same Drive fileId within one chat
            if (isDrive && dedupeByDriveId.has(block.idOrUri)) {
              const existingRel = dedupeByDriveId.get(block.idOrUri)!;
              assetPaths[block.id] = existingRel;
              continue;
            }

            if (block.sizeBytes !== undefined && block.sizeBytes > MAX_ZIP_ASSET_BYTES) {
              warnings.push({
                fileName: `${doc.title} → ${block.displayName || block.idOrUri}`,
                reason: `Skipped from ZIP: exceeds 15 MB per-asset limit (${(block.sizeBytes / (1024 * 1024)).toFixed(1)} MB).`,
              });
              continue;
            }

            let bytes: Uint8Array | null = null;
            let resolvedName = block.displayName;
            let resolvedMime = block.mimeType;

            if (block.inlineData) {
              const blob = base64ToBlob(block.inlineData, block.mimeType || "image/png");
              bytes = new Uint8Array(await blob.arrayBuffer());
            } else if (block.inlinedText !== undefined && !isImg) {
              bytes = strToU8(block.inlinedText);
              resolvedMime = resolvedMime || "text/plain";
            } else if (isDrive) {
              const indexedAccountId = fileIndex[block.idOrUri]?.accountId;
              const account =
                (indexedAccountId ? activeDriveAccounts.find((a) => a.id === indexedAccountId) : undefined) ??
                activeDriveAccounts[0];
              if (!account) {
                continue; // silently keep clickable Drive reference link when no account connected
              }
              try {
                const blob = await downloadDriveFileBlob(account, block.idOrUri, block.mimeType);
                if (blob.size > MAX_ZIP_ASSET_BYTES) {
                  warnings.push({
                    fileName: `${doc.title} → ${block.displayName || block.idOrUri}`,
                    reason: `Skipped from ZIP: exceeds 15 MB per-asset limit.`,
                  });
                  continue;
                }
                bytes = new Uint8Array(await blob.arrayBuffer());
                if (!resolvedMime && blob.type) resolvedMime = blob.type;
              } catch (err) {
                warnings.push({
                  fileName: `${doc.title} → ${block.displayName || block.idOrUri}`,
                  reason: err instanceof Error ? err.message : String(err),
                });
                continue;
              }
            }

            if (!bytes) continue;

            seqInTurn++;
            const assetName = makeAssetFileName(
              exportedTurnNumber,
              seqInTurn,
              resolvedName || (isDrive ? block.idOrUri : undefined),
              resolvedMime
            );
            const relLink = `./assets/${assetName}`;
            const zipRelPath = `${docFolder}/assets/${assetName}`;

            assetPaths[block.id] = relLink;
            if (isDrive) {
              dedupeByDriveId.set(block.idOrUri, relLink);
              assetPaths[block.idOrUri] = relLink;
            }

            docAssets.push({
              zipRelPath,
              bytes,
              precompressed: PRECOMPRESSED_EXT_RE.test(assetName),
            });
            bundledAssetsTotal++;
          }
        }

        const compiled = compileDocument(doc, config, { assetPaths });

        if (docAssets.length > 0) {
          // Place chat + its assets inside its own portable subfolder
          zipEntries[`${docFolder}/${docFileName}`] = strToU8(compiled);
          for (const asset of docAssets) {
            zipEntries[asset.zipRelPath] = asset.precompressed
              ? [asset.bytes, { level: 0 }]
              : asset.bytes;
          }
        } else {
          // No empty wrapper folder for pure-text chats
          zipEntries[docFileName] = strToU8(compiled);
        }
      }

      const zipped = zipSync(zipEntries, { level: 6 });
      const blob = new Blob([new Uint8Array(zipped)], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ai_studio_export_${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
      URL.revokeObjectURL(url);

      if (warnings.length > 0) {
        addIngestionWarnings(warnings);
      }
      setStatusNotice(
        bundledAssetsTotal > 0
          ? `Exported ${selectedDocs.length} chat(s) + ${bundledAssetsTotal} bundled asset(s).`
          : `Exported ${selectedDocs.length} chat(s).`
      );
    } finally {
      setExportProgress(null);
    }
  };

  return (
    <header className="border-b border-app-border bg-app-panel/90 backdrop-blur sticky top-0 z-30 px-4 sm:px-5 py-3 flex items-center justify-between gap-2">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-8 h-8 rounded-md bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 flex items-center justify-center shrink-0">
          <MessageSquareText size={18} />
        </div>
        <div className="min-w-0">
          <h1 className="text-sm font-semibold tracking-tight text-zinc-100 truncate">
            AI Studio Chat Exporter
          </h1>
          <p className="text-xs text-zinc-400 hidden sm:block">
            Group turns, preserve attachments, sanitize secrets, and compile clean exports locally
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={() => setDriveModalOpen(true)}
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 border border-sky-500/25 transition-colors"
          title="Browse and import chats from Google Drive"
        >
          <HardDrive size={14} />
          <span className="hidden sm:inline">
            Drive{activeDriveCount > 0 ? ` (${activeDriveCount})` : ""}
          </span>
        </button>
        {onOpenSettings && (
          <button
            onClick={onOpenSettings}
            className="lg:hidden flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border border-zinc-700/50 transition-colors"
            title="Open export settings"
          >
            <SlidersHorizontal size={14} />
            <span className="hidden sm:inline">Settings</span>
          </button>
        )}
        {documents.length > 0 && (
          <button
            onClick={clearAll}
            className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-zinc-800 hover:bg-rose-500/20 text-zinc-300 hover:text-rose-300 border border-zinc-700/50 transition-colors"
            title="Clear all workspace documents"
          >
            <Trash2 size={13} />
            <span>Clear</span>
          </button>
        )}
        {selectedDocIds.length > 0 && (
          <button
            disabled={Boolean(exportProgress)}
            onClick={() => void handleDownloadSelectedZip()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white transition-colors"
          >
            {exportProgress ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Download size={14} />
            )}
            <span>
              {exportProgress ? `Exporting ${exportProgress}` : `Export (${selectedDocIds.length})`}
            </span>
          </button>
        )}
        <a
          href="https://github.com/GrrGrrMan/Ai_Json_Parser"
          target="_blank"
          rel="noopener noreferrer"
          className="hidden md:flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700/50 transition-colors"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <path
              fillRule="evenodd"
              clipRule="evenodd"
              d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
            />
          </svg>
          <span>GitHub</span>
        </a>
      </div>
    </header>
  );
};