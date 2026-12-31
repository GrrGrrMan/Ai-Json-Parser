import React from "react";
import { AlertTriangle, CheckCircle2, RotateCcw, X } from "lucide-react";
import { useDocumentStore } from "../store/useDocumentStore";

export const ToastContainer: React.FC = () => {
  const {
    ingestionWarnings,
    clearIngestionWarnings,
    statusNotice,
    setStatusNotice,
    undoSnapshot,
    undoLastDestructiveAction,
    dismissUndo,
  } = useDocumentStore();

  if (ingestionWarnings.length === 0 && !statusNotice && !undoSnapshot) return null;

  return (
    <div className="fixed bottom-16 lg:bottom-5 right-3 lg:right-5 z-50 max-w-sm w-full space-y-2 pointer-events-none">
      {undoSnapshot && (
        <div className="pointer-events-auto bg-zinc-900 border border-indigo-500/40 rounded-xl p-3 shadow-xl flex items-center justify-between gap-3">
          <span className="text-xs text-zinc-200">{undoSnapshot.label}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={undoLastDestructiveAction}
              className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
            >
              <RotateCcw size={11} />
              <span>Undo</span>
            </button>
            <button
              onClick={dismissUndo}
              className="text-zinc-400 hover:text-zinc-200 p-1"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      {statusNotice && (
        <div className="pointer-events-auto bg-zinc-900 border border-emerald-500/30 rounded-xl p-2.5 shadow-xl flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-emerald-400 text-xs">
            <CheckCircle2 size={14} />
            <span className="text-zinc-200">{statusNotice}</span>
          </div>
          <button
            onClick={() => setStatusNotice(null)}
            className="text-zinc-400 hover:text-zinc-200 p-1"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {ingestionWarnings.length > 0 && (
        <div className="pointer-events-auto bg-zinc-900 border border-amber-500/40 rounded-xl p-3 shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-400 text-xs font-semibold">
              <AlertTriangle size={15} />
              <span>{ingestionWarnings.length} File(s) Skipped</span>
            </div>
            <button
              onClick={clearIngestionWarnings}
              className="text-zinc-400 hover:text-zinc-200 p-1"
            >
              <X size={14} />
            </button>
          </div>

          <div className="mt-2 max-h-36 overflow-y-auto space-y-1.5 text-[11px] text-zinc-300">
            {ingestionWarnings.map((w, i) => (
              <div key={i} className="border-b border-zinc-800/80 pb-1 last:border-none">
                <span className="font-mono text-zinc-200">{w.fileName}</span>:{" "}
                <span className="text-zinc-400">{w.reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};