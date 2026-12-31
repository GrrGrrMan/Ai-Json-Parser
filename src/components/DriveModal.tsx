import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  HardDrive,
  Link2,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Square,
  X,
} from "lucide-react";
import {
  downloadDriveFileText,
  DriveFileCategory,
  DriveFileEntry,
  fetchDriveFileMetadata,
  isAccountExpired,
  listDriveFiles,
} from "../core/googleDrive";
import { parseConversationJson } from "../core/parsers";
import { ConversationDocument, IngestionWarning } from "../core/types";
import { useDriveStore } from "../store/useDriveStore";
import { useDocumentStore } from "../store/useDocumentStore";
import { useSettingsStore } from "../store/useSettingsStore";

type SearchScope = "ai-studio" | "all-drive";
type CategoryFilter = "chat" | "text" | "image" | "all";

function formatBytes(bytes?: number): string {
  if (!bytes || Number.isNaN(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function shortMime(entry: DriveFileEntry): string {
  const mime = entry.mimeType.toLowerCase();
  if (mime.includes("prompt")) return "prompt";
  if (mime.includes("json")) return "json";
  if (mime === "text/plain") return "plain";
  if (mime.startsWith("text/")) return mime.replace("text/", "");
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf") return "pdf";
  if (mime === "application/octet-stream") return entry.category === "chat" ? "chat/bin" : "binary";
  return mime.split("/").pop() || "file";
}

function hydrateAttachmentsFromIndex(
  docs: ConversationDocument[],
  index: Record<string, DriveFileEntry>
): number {
  let hydrated = 0;
  for (const doc of docs) {
    for (const msg of doc.messages) {
      for (const block of msg.blocks) {
        if (block.kind === "attachment" && block.source.startsWith("drive")) {
          const match = index[block.idOrUri];
          if (match) {
            block.displayName = match.name;
            block.mimeType = match.mimeType;
            block.sizeBytes = match.size;
            hydrated++;
          }
        }
      }
    }
  }
  return hydrated;
}

export const DriveModal: React.FC = () => {
  const {
    accounts,
    fileIndex,
    isDriveModalOpen,
    isConnecting,
    authError,
    setDriveModalOpen,
    clearAuthError,
    indexFiles,
    addAccount,
    reconnectAccount,
    removeAccount,
    getActiveAccounts,
  } = useDriveStore();

  const { googleClientId, setGoogleClientId } = useSettingsStore();
  const {
    documents,
    addDocuments,
    addIngestionWarnings,
    setStatusNotice,
    updateAttachmentMetadata,
  } = useDocumentStore();

  const [clientIdDraft, setClientIdDraft] = useState(googleClientId);
  const [showSetup, setShowSetup] = useState(!googleClientId);
  const [accountFilter, setAccountFilter] = useState<string>("all");
  const [scope, setScope] = useState<SearchScope>("ai-studio");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("chat");
  const [searchQuery, setSearchQuery] = useState("");
  const [allFiles, setAllFiles] = useState<DriveFileEntry[]>([]);
  const [selectedFileKeys, setSelectedFileKeys] = useState<Set<string>>(new Set());
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isResolvingAttachments, setIsResolvingAttachments] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [missingFolderAccounts, setMissingFolderAccounts] = useState<string[]>([]);
  const [hasMorePages, setHasMorePages] = useState(false);

  useEffect(() => {
    setClientIdDraft(googleClientId);
    if (!googleClientId) setShowSetup(true);
  }, [googleClientId]);

  const fileKey = (f: DriveFileEntry) => `${f.accountId}::${f.id}`;

  // Instant client-side account scoping over all loaded accounts
  const accountScopedFiles = useMemo(() => {
    if (accountFilter === "all") return allFiles;
    return allFiles.filter((f) => f.accountId === accountFilter);
  }, [allFiles, accountFilter]);

  const categoryCounts = useMemo(() => {
    const counts: Record<DriveFileCategory, number> = {
      chat: 0,
      text: 0,
      image: 0,
      other: 0,
    };
    for (const f of accountScopedFiles) {
      counts[f.category]++;
    }
    return counts;
  }, [accountScopedFiles]);

  const visibleFiles = useMemo(() => {
    if (categoryFilter === "all") return accountScopedFiles;
    return accountScopedFiles.filter((f) => f.category === categoryFilter);
  }, [accountScopedFiles, categoryFilter]);

  const disconnectedAccounts = useMemo(
    () => accounts.filter((a) => isAccountExpired(a)),
    [accounts]
  );

  // Keep accountFilter valid if an account is removed
  useEffect(() => {
    if (accountFilter !== "all" && !accounts.some((a) => a.id === accountFilter)) {
      setAccountFilter("all");
    }
  }, [accounts, accountFilter]);

  const unresolvedAttachmentIds = useMemo(() => {
    const ids = new Set<string>();
    for (const doc of documents) {
      for (const msg of doc.messages) {
        for (const block of msg.blocks) {
          if (
            block.kind === "attachment" &&
            block.source.startsWith("drive") &&
            block.idOrUri !== "unknown" &&
            !block.displayName
          ) {
            ids.add(block.idOrUri);
          }
        }
      }
    }
    return Array.from(ids);
  }, [documents]);

  const refreshFiles = useCallback(
    async (overrideScope?: SearchScope, overrideQuery?: string) => {
      // Read latest accounts directly from store to avoid stale closures
      const currentAccounts = useDriveStore.getState().accounts;
      const active = currentAccounts.filter((a) => !isAccountExpired(a));
      if (active.length === 0) {
        setAllFiles([]);
        return;
      }

      const activeScope = overrideScope ?? scope;
      const activeQuery = overrideQuery ?? searchQuery;

      setIsLoadingFiles(true);
      setListError(null);
      setMissingFolderAccounts([]);
      setHasMorePages(false);
      setSelectedFileKeys(new Set());

      const collected: DriveFileEntry[] = [];
      const errors: string[] = [];
      const missingFolders: string[] = [];
      let truncated = false;

      for (const account of active) {
        try {
          const result = await listDriveFiles({
            account,
            scope: activeScope,
            searchQuery: activeQuery,
          });
          if (result.folderNotFound) {
            missingFolders.push(account.email);
          }
          if (result.hasMore) {
            truncated = true;
          }
          collected.push(...result.files);
        } catch (err) {
          errors.push(`${account.email}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      collected.sort((a, b) => (b.modifiedTime ?? "").localeCompare(a.modifiedTime ?? ""));
      setAllFiles(collected);
      indexFiles(collected);
      setMissingFolderAccounts(missingFolders);
      setHasMorePages(truncated);

      if (errors.length > 0) {
        setListError(errors.join(" | "));
      }
      setIsLoadingFiles(false);
    },
    [scope, searchQuery, indexFiles]
  );

  const fetchAndMergeAccount = useCallback(
    async (account: (typeof accounts)[number]) => {
      if (isAccountExpired(account)) return;
      setIsLoadingFiles(true);
      setListError(null);
      try {
        const result = await listDriveFiles({
          account,
          scope,
          searchQuery,
        });
        setAllFiles((prev) => {
          const kept = prev.filter((f) => f.accountId !== account.id);
          const merged = [...kept, ...result.files];
          merged.sort((a, b) => (b.modifiedTime ?? "").localeCompare(a.modifiedTime ?? ""));
          return merged;
        });
        indexFiles(result.files);
        setMissingFolderAccounts((prev) => {
          const without = prev.filter((email) => email !== account.email);
          return result.folderNotFound ? [...without, account.email] : without;
        });
        if (result.hasMore) {
          setHasMorePages(true);
        }
      } catch (err) {
        setListError(
          `${account.email}: ${err instanceof Error ? err.message : String(err)}`
        );
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [scope, searchQuery, indexFiles]
  );

  useEffect(() => {
    if (
      isDriveModalOpen &&
      accounts.length > 0 &&
      !isLoadingFiles &&
      allFiles.length === 0 &&
      missingFolderAccounts.length === 0 &&
      !listError
    ) {
      void refreshFiles();
    }
  }, [isDriveModalOpen, accounts.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isDriveModalOpen) return null;

  const handleSaveClientId = () => {
    const trimmed = clientIdDraft.trim();
    setGoogleClientId(trimmed);
    if (trimmed) setShowSetup(false);
  };

  const handleAddAccount = async () => {
    const activeClientId = clientIdDraft.trim() || googleClientId;
    if (activeClientId && activeClientId !== googleClientId) {
      setGoogleClientId(activeClientId);
    }
    const added = await addAccount(activeClientId);
    if (added) {
      setShowSetup(false);
      void fetchAndMergeAccount(added);
    }
  };

  const handleReconnectAccount = async (email: string) => {
    const reconnected = await reconnectAccount(googleClientId, email);
    if (reconnected) {
      void fetchAndMergeAccount(reconnected);
    }
  };

  const handleReconnectNext = async () => {
    const next = disconnectedAccounts[0];
    if (!next) return;
    await handleReconnectAccount(next.email);
  };

  const handleRemoveAccount = (accountId: string) => {
    removeAccount(accountId);
    setAllFiles((prev) => prev.filter((f) => f.accountId !== accountId));
    setMissingFolderAccounts((prev) => prev.filter((email) => email !== accountId));
    setSelectedFileKeys((prev) => {
      const next = new Set<string>();
      for (const key of prev) {
        if (!key.startsWith(`${accountId}::`)) next.add(key);
      }
      return next;
    });
  };

  const handleSwitchCategory = (next: CategoryFilter) => {
    setCategoryFilter(next);
    setSelectedFileKeys(new Set());
  };

  const toggleFile = (entry: DriveFileEntry) => {
    const key = fileKey(entry);
    setSelectedFileKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const allVisibleSelected =
    visibleFiles.length > 0 && visibleFiles.every((f) => selectedFileKeys.has(fileKey(f)));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedFileKeys(new Set());
    } else {
      setSelectedFileKeys(new Set(visibleFiles.map(fileKey)));
    }
  };

  const handleImportSelected = async () => {
    const toImport = visibleFiles.filter((f) => selectedFileKeys.has(fileKey(f)));
    if (toImport.length === 0) return;

    setIsImporting(true);
    setImportProgress(`0 / ${toImport.length}`);

    const loaded: ConversationDocument[] = [];
    const warnings: IngestionWarning[] = [];

    for (let i = 0; i < toImport.length; i++) {
      const entry = toImport[i];
      setImportProgress(`${i + 1} / ${toImport.length} — ${entry.name}`);

      const account = accounts.find((a) => a.id === entry.accountId);
      if (!account || isAccountExpired(account)) {
        warnings.push({
          fileName: entry.name,
          reason: `Drive session expired for ${entry.accountId}.`,
        });
        continue;
      }

      try {
        const rawText = await downloadDriveFileText(account, entry.id);
        loaded.push(parseConversationJson(rawText, entry.name));
      } catch (err) {
        warnings.push({
          fileName: entry.name,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (loaded.length > 0) {
      // Zero-cost affiliate linking from the in-memory Drive index
      const linkedCount = hydrateAttachmentsFromIndex(loaded, fileIndex);
      addDocuments(loaded);
      if (linkedCount > 0) {
        setStatusNotice(
          `Loaded ${loaded.length} chat(s) & auto-linked ${linkedCount} Drive attachment(s).`
        );
      }
    }
    if (warnings.length > 0) {
      addIngestionWarnings(warnings);
    }

    setIsImporting(false);
    setImportProgress(null);
    setSelectedFileKeys(new Set());

    if (loaded.length > 0 && warnings.length === 0) {
      setDriveModalOpen(false);
    }
  };

  const handleResolveAttachments = async () => {
    const active = getActiveAccounts();
    if (unresolvedAttachmentIds.length === 0) return;

    setIsResolvingAttachments(true);
    const updates: Record<string, { displayName?: string; mimeType?: string; sizeBytes?: number }> = {};

    // 1. Check in-memory Drive index first (0 API calls)
    const missingIds: string[] = [];
    for (const fileId of unresolvedAttachmentIds) {
      const cached = fileIndex[fileId];
      if (cached) {
        updates[fileId] = {
          displayName: cached.name,
          mimeType: cached.mimeType,
          sizeBytes: cached.size,
        };
      } else {
        missingIds.push(fileId);
      }
    }

    // 2. Targeted API fallback only for unindexed IDs
    if (active.length > 0) {
      for (const fileId of missingIds) {
        for (const account of active) {
          const meta = await fetchDriveFileMetadata(account, fileId);
          if (meta?.name) {
            updates[fileId] = {
              displayName: meta.name,
              mimeType: meta.mimeType,
              sizeBytes: meta.sizeBytes,
            };
            break;
          }
        }
      }
    }

    const resolvedCount = Object.keys(updates).length;
    if (resolvedCount > 0) {
      updateAttachmentMetadata(updates);
      setStatusNotice(
        `Resolved ${resolvedCount} of ${unresolvedAttachmentIds.length} Drive attachment name(s).`
      );
    } else {
      setStatusNotice("Could not resolve attachment names with the connected account(s).");
    }

    setIsResolvingAttachments(false);
  };

  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:5173";

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="bg-app-panel border border-app-border-medium rounded-xl w-full max-w-4xl max-h-[88vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="px-4 py-3 border-b border-app-border flex items-center justify-between gap-2 bg-zinc-900/50">
          <div className="flex items-center gap-2">
            <HardDrive size={16} className="text-sky-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              Import from Google Drive
            </h3>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700/60">
              read-only · multi-account
            </span>
          </div>
          <button
            onClick={() => setDriveModalOpen(false)}
            className="text-zinc-400 hover:text-zinc-200 p-1 rounded"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 flex-1 overflow-y-auto space-y-4">
          {/* OAuth Client ID Configuration */}
          <div className="border border-app-border rounded-xl bg-zinc-900/30 overflow-hidden">
            <button
              onClick={() => setShowSetup((prev) => !prev)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-medium text-zinc-300 hover:bg-zinc-800/40 transition-colors"
            >
              <span className="flex items-center gap-2">
                <span>OAuth 2.0 Web Client ID</span>
                {googleClientId ? (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
                    configured
                  </span>
                ) : (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400">
                    required
                  </span>
                )}
              </span>
              {showSetup ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>

            {showSetup && (
              <div className="px-3.5 pb-3.5 pt-1 border-t border-app-border/60 space-y-2.5 text-xs">
                <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                  <input
                    type="text"
                    value={clientIdDraft}
                    onChange={(e) => setClientIdDraft(e.target.value)}
                    placeholder="1234567890-abcdefg.apps.googleusercontent.com"
                    className="flex-1 min-w-[220px] bg-app-input border border-app-border rounded-md px-2.5 py-1.5 text-xs font-mono text-zinc-200 outline-none focus:border-sky-500"
                  />
                  <button
                    onClick={handleSaveClientId}
                    className="px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium transition-colors"
                  >
                    Save ID
                  </button>
                </div>
                <ol className="text-[11px] text-zinc-400 list-decimal list-inside space-y-1 leading-relaxed">
                  <li>Create a project in Google Cloud Console and enable the <span className="text-zinc-300">Google Drive API</span>.</li>
                  <li>Configure OAuth Consent Screen in <span className="text-zinc-300">Testing</span> mode and add your Google email(s) as Test Users.</li>
                  <li>Create an <span className="text-zinc-300">OAuth Client ID → Web application</span> and add this Authorized JavaScript Origin: <code className="px-1 py-0.5 rounded bg-zinc-800 text-sky-300">{origin}</code></li>
                  <li>Paste the Client ID above. Tokens stay in browser memory only (~1 hr expiry).</li>
                </ol>
              </div>
            )}
          </div>

          {authError && (
            <div className="flex items-start justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-300">
              <div className="flex items-start gap-2">
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <span>{authError}</span>
              </div>
              <button onClick={clearAuthError} className="text-rose-300 hover:text-white">
                <X size={13} />
              </button>
            </div>
          )}

          {/* Connected Accounts */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Connected Accounts ({accounts.length})
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                {accounts.length > 0 && unresolvedAttachmentIds.length > 0 && (
                  <button
                    disabled={isResolvingAttachments}
                    onClick={() => void handleResolveAttachments()}
                    className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 disabled:opacity-50 transition-colors"
                    title="Lookup real filenames for driveDocument attachments in loaded chats"
                  >
                    {isResolvingAttachments ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Link2 size={12} />
                    )}
                    <span>Resolve {unresolvedAttachmentIds.length} Attachment(s)</span>
                  </button>
                )}
                {disconnectedAccounts.length > 0 && googleClientId && (
                  <button
                    disabled={isConnecting}
                    onClick={() => void handleReconnectNext()}
                    className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 disabled:opacity-50 transition-colors"
                    title={`Reconnect ${disconnectedAccounts[0].email} (one click per account to satisfy browser popup rules)`}
                  >
                    {isConnecting ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <RefreshCw size={12} />
                    )}
                    <span>Reconnect Next ({disconnectedAccounts.length})</span>
                  </button>
                )}
                <button
                  disabled={isConnecting || !(clientIdDraft.trim() || googleClientId)}
                  onClick={() => void handleAddAccount()}
                  className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition-colors"
                >
                  {isConnecting ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                  <span>Add Google Account</span>
                </button>
              </div>
            </div>

            {accounts.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                {accounts.map((acc) => {
                  const expired = isAccountExpired(acc);
                  return (
                    <div
                      key={acc.id}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                        expired
                          ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                          : "bg-zinc-900 border-app-border text-zinc-200"
                      }`}
                    >
                      <span className="font-mono text-[11px]">{acc.email}</span>
                      {expired && (
                        <button
                          onClick={() => void handleReconnectAccount(acc.email)}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300"
                        >
                          Reconnect
                        </button>
                      )}
                      <button
                        onClick={() => handleRemoveAccount(acc.id)}
                        className="text-zinc-500 hover:text-rose-400 transition-colors"
                        title="Disconnect account"
                      >
                        <LogOut size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Search & Folder Controls */}
          {accounts.length > 0 && (
            <>
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={accountFilter}
                  onChange={(e) => {
                    setAccountFilter(e.target.value);
                    setSelectedFileKeys(new Set());
                  }}
                  className="bg-app-input border border-app-border rounded-md px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-indigo-500"
                >
                  <option value="all">All Accounts ({accounts.length})</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.email}
                    </option>
                  ))}
                </select>

                <select
                  value={scope}
                  onChange={(e) => {
                    const nextScope = e.target.value as SearchScope;
                    setScope(nextScope);
                    void refreshFiles(nextScope);
                  }}
                  className="bg-app-input border border-app-border rounded-md px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-indigo-500"
                >
                  <option value="ai-studio">Google AI Studio Folder</option>
                  <option value="all-drive">Entire Drive</option>
                </select>

                <div className="relative flex-1 min-w-[180px]">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void refreshFiles();
                    }}
                    placeholder="Search filename (press Enter)..."
                    className="w-full bg-app-input border border-app-border rounded-md pl-8 pr-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-indigo-500"
                  />
                </div>

                <button
                  disabled={isLoadingFiles}
                  onClick={() => void refreshFiles()}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-50 transition-colors"
                >
                  <RefreshCw size={13} className={isLoadingFiles ? "animate-spin" : ""} />
                  <span>Search</span>
                </button>
              </div>

              {/* MIME-First Category Filter Pills */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1 bg-zinc-900/60 border border-app-border rounded-lg p-1">
                  {(
                    [
                      { id: "chat", label: "Chats", count: categoryCounts.chat },
                      { id: "text", label: "Text / Pastes", count: categoryCounts.text },
                      { id: "image", label: "Images", count: categoryCounts.image },
                      { id: "all", label: "All Files", count: accountScopedFiles.length },
                    ] as Array<{ id: CategoryFilter; label: string; count: number }>
                  ).map((pill) => (
                    <button
                      key={pill.id}
                      onClick={() => handleSwitchCategory(pill.id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                        categoryFilter === pill.id
                          ? "bg-indigo-600 text-white"
                          : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60"
                      }`}
                    >
                      {pill.label}{" "}
                      <span className="font-mono opacity-75">({pill.count})</span>
                    </button>
                  ))}
                </div>

                {Object.keys(fileIndex).length > 0 && (
                  <span className="text-[11px] text-zinc-500 font-mono">
                    {Object.keys(fileIndex).length} files indexed for affiliate linking
                  </span>
                )}
              </div>

              {missingFolderAccounts.length > 0 && scope === "ai-studio" && (
                <div className="rounded-lg border border-zinc-700/60 bg-zinc-900/40 px-3 py-2 text-[11px] text-zinc-400 flex items-center gap-2">
                  <FolderOpen size={13} className="shrink-0 text-zinc-500" />
                  <span>
                    No "Google AI Studio" folder in:{" "}
                    <span className="font-mono text-zinc-300">
                      {missingFolderAccounts.join(", ")}
                    </span>
                    .
                  </span>
                </div>
              )}

              {listError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-300">
                  {listError}
                </div>
              )}

              {/* File Results Table */}
              <div className="border border-app-border rounded-xl overflow-hidden">
                <div className="px-3 py-2 bg-zinc-900/50 border-b border-app-border flex items-center justify-between text-xs gap-2 flex-wrap">
                  <button
                    onClick={toggleSelectAll}
                    disabled={visibleFiles.length === 0}
                    className="flex items-center gap-1.5 text-zinc-300 hover:text-white disabled:opacity-40"
                  >
                    {allVisibleSelected ? (
                      <CheckSquare size={14} className="text-indigo-400" />
                    ) : (
                      <Square size={14} />
                    )}
                    <span>
                      Select All ({visibleFiles.length} {categoryFilter === "chat" ? "chat" : "file"}
                      {visibleFiles.length === 1 ? "" : "s"})
                    </span>
                  </button>
                  <div className="flex items-center gap-3">
                    {hasMorePages && (
                      <span className="text-[10px] text-amber-400">
                        Page limit reached — narrow search to see older files
                      </span>
                    )}
                    {selectedFileKeys.size > 0 && (
                      <span className="text-indigo-400 font-medium">
                        {selectedFileKeys.size} selected
                      </span>
                    )}
                  </div>
                </div>

                <div className="max-h-72 overflow-y-auto">
                  {isLoadingFiles ? (
                    <div className="py-12 text-center text-xs text-zinc-400 flex items-center justify-center gap-2">
                      <Loader2 size={15} className="animate-spin text-indigo-400" />
                      <span>Querying Google Drive...</span>
                    </div>
                  ) : visibleFiles.length === 0 ? (
                    <div className="py-10 text-center text-xs text-zinc-500">
                      {categoryFilter === "chat" && allFiles.length > 0
                        ? "No chat prompts in current results. Switch to 'All Files' to inspect."
                        : "No matching files found."}
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="bg-zinc-900/30 text-[10px] uppercase tracking-wider text-zinc-500 sticky top-0 border-b border-app-border">
                        <tr>
                          <th className="py-2 px-3 w-8"></th>
                          <th className="py-2 px-3">File Name</th>
                          <th className="py-2 px-3 hidden md:table-cell">Account</th>
                          <th className="py-2 px-3">Type</th>
                          <th className="py-2 px-3 hidden sm:table-cell">Size</th>
                          <th className="py-2 px-3 hidden sm:table-cell">Modified</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-app-border/70">
                        {visibleFiles.map((f) => {
                          const selected = selectedFileKeys.has(fileKey(f));
                          const badgeColor =
                            f.category === "chat"
                              ? "bg-indigo-500/15 text-indigo-300 border border-indigo-500/20"
                              : f.category === "image"
                              ? "bg-sky-500/10 text-sky-300"
                              : f.category === "text"
                              ? "bg-amber-500/10 text-amber-300"
                              : "bg-zinc-800 text-zinc-400";

                          return (
                            <tr
                              key={fileKey(f)}
                              onClick={() => toggleFile(f)}
                              className={`cursor-pointer transition-colors ${
                                selected ? "bg-indigo-500/10" : "hover:bg-zinc-800/40"
                              }`}
                            >
                              <td className="py-2 px-3">
                                {selected ? (
                                  <CheckSquare size={14} className="text-indigo-400" />
                                ) : (
                                  <Square size={14} className="text-zinc-500" />
                                )}
                              </td>
                              <td className="py-2 px-3 font-mono text-zinc-200 max-w-[260px] truncate">
                                {f.name}
                              </td>
                              <td className="py-2 px-3 text-[11px] text-zinc-400 hidden md:table-cell truncate max-w-[160px]">
                                {f.accountId}
                              </td>
                              <td className="py-2 px-3">
                                <span
                                  title={f.mimeType}
                                  className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${badgeColor}`}
                                >
                                  {shortMime(f)}
                                </span>
                              </td>
                              <td className="py-2 px-3 font-mono text-zinc-400 hidden sm:table-cell">
                                {formatBytes(f.size)}
                              </td>
                              <td className="py-2 px-3 font-mono text-[11px] text-zinc-500 hidden sm:table-cell">
                                {f.modifiedTime ? f.modifiedTime.slice(0, 10) : "—"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-app-border bg-zinc-900/50 flex items-center justify-between gap-2">
          <div className="text-xs text-zinc-400 font-mono truncate">
            {importProgress ? `Importing ${importProgress}` : "Select chat files to import & parse locally."}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setDriveModalOpen(false)}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors"
            >
              Close
            </button>
            <button
              disabled={selectedFileKeys.size === 0 || isImporting}
              onClick={() => void handleImportSelected()}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition-colors"
            >
              {isImporting ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Download size={13} />
              )}
              <span>Import Selected ({selectedFileKeys.size})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};