import React, { useMemo, useState } from "react";
import { Check, Copy, Download } from "lucide-react";
import { useDocumentStore } from "../store/useDocumentStore";
import { useSettingsStore } from "../store/useSettingsStore";
import { compileDocument, getFormatExtension } from "../core/compiler";
import { sanitizeFileName } from "../core/filenames";
import { estimateTokens } from "../core/tokenizer";

export const PreviewPane: React.FC = () => {
  const { documents, activeDocId } = useDocumentStore();
  const { config, activeTab } = useSettingsStore();
  const [copied, setCopied] = useState(false);

  const activeDoc = documents.find((d) => d.id === activeDocId);

  const { content, ext, label } = useMemo(() => {
    if (!activeDoc) return { content: "", ext: ".txt", label: "Output" };

    if (activeTab === "raw") {
      return {
        content: activeDoc.rawJsonString,
        ext: ".json",
        label: "Raw Original JSON",
      };
    }

    if (activeTab === "clean-json") {
      return {
        content: compileDocument(activeDoc, { ...config, format: "clean-json" }),
        ext: ".json",
        label: "Cleaned JSON (parts[] & thoughtSignature stripped)",
      };
    }

    return {
      content: compileDocument(activeDoc, config),
      ext: getFormatExtension(config.format),
      label: `Compiled Output (${getFormatExtension(config.format)})`,
    };
  }, [activeDoc, activeTab, config]);

  if (!activeDoc) return null;

  const estTokens = estimateTokens(content);
  const byteSize = new TextEncoder().encode(content).byteLength;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handleDownload = () => {
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const suffix = activeTab === "raw" ? "_raw" : activeTab === "clean-json" ? "_clean" : "";
    a.href = url;
    a.download = `${sanitizeFileName(activeDoc.title)}${suffix}${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="bg-app-panel border border-app-border rounded-xl flex flex-col h-full overflow-hidden">
      <div className="px-4 py-2.5 border-b border-app-border flex items-center justify-between flex-wrap gap-2 bg-zinc-900/50">
        <div className="flex items-center gap-3 text-xs">
          <span className="font-semibold text-zinc-200">{label}</span>
          <span className="font-mono text-[11px] text-zinc-400">
            {(byteSize / 1024).toFixed(1)} KB · ~{estTokens.toLocaleString()} tok
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={handleCopy}
            className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors"
          >
            {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
          <button
            onClick={handleDownload}
            className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
          >
            <Download size={12} />
            <span>Download</span>
          </button>
        </div>
      </div>

      <div className="p-4 flex-1 overflow-auto">
        <pre className="text-xs font-mono text-zinc-300 whitespace-pre-wrap leading-relaxed break-words">
          {content}
        </pre>
      </div>
    </div>
  );
};