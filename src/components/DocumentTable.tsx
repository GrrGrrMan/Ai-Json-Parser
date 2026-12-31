import React, { useMemo, useState } from "react";
import { Check, CheckSquare, Copy, Download, Square, Trash2 } from "lucide-react";
import { useDocumentStore } from "../store/useDocumentStore";
import { useSettingsStore } from "../store/useSettingsStore";
import { compileDocument, getFormatExtension } from "../core/compiler";
import { sanitizeFileName } from "../core/filenames";
import { estimateTokens } from "../core/tokenizer";

export const DocumentTable: React.FC = () => {
  const {
    documents,
    selectedDocIds,
    activeDocId,
    toggleSelectDoc,
    selectAllDocs,
    setActiveDocId,
    removeDocument,
    removeSelectedDocuments,
  } = useDocumentStore();
  const { config } = useSettingsStore();

  const [copiedDocId, setCopiedDocId] = useState<string | null>(null);

  const compiledEntries = useMemo(() => {
    return documents.map((doc) => {
      const compiled = compileDocument(doc, config);
      const tokens = estimateTokens(compiled);
      const activeCount = doc.messages.filter((m) => !m.excluded).length;
      return { doc, compiled, tokens, activeCount };
    });
  }, [documents, config]);

  if (documents.length === 0) return null;

  const allSelected = selectedDocIds.length === documents.length;
  const ext = getFormatExtension(config.format);

  const handleCopyDocument = async (text: string, id: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedDocId(id);
    setTimeout(() => setCopiedDocId(null), 1400);
  };

  return (
    <div className="bg-app-panel border border-app-border rounded-xl overflow-hidden flex flex-col">
      <div className="px-4 py-2.5 border-b border-app-border bg-zinc-900/50 flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-3">
          <button
            onClick={() => selectAllDocs(!allSelected)}
            className="text-zinc-400 hover:text-zinc-200 flex items-center gap-1.5 text-xs font-medium"
          >
            {allSelected ? (
              <CheckSquare size={15} className="text-indigo-400" />
            ) : (
              <Square size={15} />
            )}
            <span>Select All ({documents.length})</span>
          </button>
          {selectedDocIds.length > 0 && (
            <button
              onClick={removeSelectedDocuments}
              className="text-rose-400 hover:text-rose-300 flex items-center gap-1 text-xs font-medium ml-2"
            >
              <Trash2 size={13} />
              <span>Delete Selected ({selectedDocIds.length})</span>
            </button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto max-h-60 overflow-y-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-zinc-900/40 text-zinc-400 text-[11px] uppercase tracking-wider sticky top-0 border-b border-app-border">
            <tr>
              <th className="py-2 px-3 w-8"></th>
              <th className="py-2 px-3">Document Title</th>
              <th className="py-2 px-3">Turns</th>
              <th className="py-2 px-3">Export Tokens</th>
              <th className="py-2 px-3 hidden sm:table-cell">Official</th>
              <th className="py-2 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-app-border">
            {compiledEntries.map(({ doc, compiled, tokens, activeCount }) => {
              const isSelected = selectedDocIds.includes(doc.id);
              const isActive = activeDocId === doc.id;

              return (
                <tr
                  key={doc.id}
                  onClick={() => setActiveDocId(doc.id)}
                  className={`cursor-pointer transition-colors ${
                    isActive ? "bg-indigo-500/10" : "hover:bg-zinc-800/40"
                  }`}
                >
                  <td className="py-2 px-3" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => toggleSelectDoc(doc.id)}
                      className="text-zinc-400 hover:text-zinc-200"
                    >
                      {isSelected ? (
                        <CheckSquare size={14} className="text-indigo-400" />
                      ) : (
                        <Square size={14} />
                      )}
                    </button>
                  </td>
                  <td className="py-2 px-3 font-mono text-zinc-200">
                    <span className={isActive ? "text-indigo-200 font-semibold" : ""}>
                      {doc.title}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-zinc-400">
                    {activeCount} / {doc.messages.length}
                  </td>
                  <td className="py-2 px-3 font-mono text-zinc-300">
                    ~{tokens.toLocaleString()}
                  </td>
                  <td className="py-2 px-3 font-mono text-zinc-500 hidden sm:table-cell">
                    {doc.hasOfficialTokenCounts
                      ? doc.officialTokensTotal.toLocaleString()
                      : "—"}
                  </td>
                  <td className="py-2 px-3 text-right space-x-1" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => handleCopyDocument(compiled, doc.id)}
                      className="p-1 rounded hover:bg-zinc-700 text-zinc-300 transition-colors"
                      title="Copy compiled document"
                    >
                      {copiedDocId === doc.id ? (
                        <Check size={13} className="text-emerald-400" />
                      ) : (
                        <Copy size={13} />
                      )}
                    </button>
                    <button
                      onClick={() => {
                        const blob = new Blob([compiled], { type: "text/plain;charset=utf-8" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `${sanitizeFileName(doc.title)}${ext}`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      className="p-1 rounded hover:bg-zinc-700 text-zinc-300 transition-colors"
                      title="Download document"
                    >
                      <Download size={13} />
                    </button>
                    <button
                      onClick={() => removeDocument(doc.id)}
                      className="p-1 rounded hover:bg-rose-500/20 text-rose-400 transition-colors"
                      title="Delete document"
                    >
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};