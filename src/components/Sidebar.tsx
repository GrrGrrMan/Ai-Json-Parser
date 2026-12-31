import React from "react";
import { RotateCcw, Scissors, Settings2, ShieldCheck, Sparkles } from "lucide-react";
import { useSettingsStore } from "../store/useSettingsStore";
import {
  CodeExecMode,
  ExportPreset,
  FenceStyle,
  OutputFormat,
  ThoughtMode,
  XmlEscapeMode,
} from "../core/types";

interface SidebarProps {
  onActionComplete?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ onActionComplete }) => {
  const { config, updateConfig, setPreset, resetConfig } = useSettingsStore();

  const handleSelectPreset = (preset: ExportPreset) => {
    setPreset(preset);
    onActionComplete?.();
  };

  return (
    <aside className="w-full lg:w-80 flex flex-col gap-4 flex-shrink-0">
      {/* Target Presets */}
      <div className="bg-app-panel border border-app-border rounded-xl p-4">
        <div className="flex items-center justify-between mb-3 text-xs font-semibold uppercase tracking-wider">
          <span className="flex items-center gap-1.5 text-zinc-300">
            <Sparkles size={14} className="text-indigo-400" />
            Target Preset
          </span>
          <div className="flex items-center gap-2">
            {config.preset === "custom" && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 normal-case tracking-normal">
                Custom
              </span>
            )}
            <button
              onClick={resetConfig}
              className="text-zinc-500 hover:text-zinc-300 transition-colors"
              title="Reset settings to default"
            >
              <RotateCcw size={12} />
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {(["obsidian", "llm-context", "clean-prose", "raw"] as ExportPreset[]).map((p) => (
            <button
              key={p}
              onClick={() => handleSelectPreset(p)}
              className={`px-2.5 py-1.5 text-xs rounded-md font-medium text-left capitalize transition-colors ${
                config.preset === p
                  ? "bg-indigo-600 text-white"
                  : "bg-zinc-800/60 hover:bg-zinc-800 text-zinc-300 border border-zinc-700/40"
              }`}
            >
              {p.replace("-", " ")}
            </button>
          ))}
        </div>
      </div>

      {/* Formatting Controls */}
      <div className="bg-app-panel border border-app-border rounded-xl p-4 space-y-3.5">
        <div className="flex items-center gap-1.5 text-zinc-300 text-xs font-semibold uppercase tracking-wider">
          <Settings2 size={14} className="text-indigo-400" />
          Formatting Controls
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-400 mb-1">Output Format</label>
          <select
            value={config.format}
            onChange={(e) => updateConfig({ format: e.target.value as OutputFormat })}
            className="w-full bg-app-input border border-app-border rounded-md px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-indigo-500"
          >
            <option value="markdown">Markdown (.md)</option>
            <option value="xml">XML Tags (.xml)</option>
            <option value="plaintext">Plain Text (.txt)</option>
            <option value="clean-json">Clean JSON (.json)</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-400 mb-1">Thinking Process</label>
          <select
            value={config.thoughtMode}
            onChange={(e) => updateConfig({ thoughtMode: e.target.value as ThoughtMode })}
            className="w-full bg-app-input border border-app-border rounded-md px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-indigo-500"
          >
            <option value="collapsible">Collapsible &lt;details&gt;</option>
            <option value="omit">Omit Thoughts (Clean)</option>
            <option value="inline">Inline Block</option>
            <option value="only">Only Thoughts</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-400 mb-1">Code Execution</label>
          <select
            value={config.codeExecMode}
            onChange={(e) => updateConfig({ codeExecMode: e.target.value as CodeExecMode })}
            className="w-full bg-app-input border border-app-border rounded-md px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-indigo-500"
          >
            <option value="keep-all">Keep Code &amp; Output</option>
            <option value="strip-output">Keep Code (Strip Output)</option>
            <option value="strip-all">Strip Both Code &amp; Output</option>
          </select>
        </div>

        {config.format === "markdown" && (
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">Code Fence Safety</label>
            <select
              value={config.fenceStyle}
              onChange={(e) => updateConfig({ fenceStyle: e.target.value as FenceStyle })}
              className="w-full bg-app-input border border-app-border rounded-md px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-indigo-500"
            >
              <option value="auto">Auto Strict N+1 Backticks</option>
              <option value="fixed-3">Fixed 3 Backticks</option>
            </select>
          </div>
        )}

        {config.format === "xml" && (
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">XML Escaping</label>
            <select
              value={config.xmlEscapeMode}
              onChange={(e) => updateConfig({ xmlEscapeMode: e.target.value as XmlEscapeMode })}
              className="w-full bg-app-input border border-app-border rounded-md px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-indigo-500"
            >
              <option value="escape">Escape Entities (&amp;lt; &amp;gt; &amp;amp;)</option>
              <option value="cdata">CDATA Sections</option>
            </select>
          </div>
        )}

        <div className="space-y-2 pt-2 border-t border-app-border/60">
          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={config.includeFrontmatter}
              onChange={(e) => updateConfig({ includeFrontmatter: e.target.checked })}
              className="accent-indigo-500 rounded"
            />
            <span>Include YAML Frontmatter</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={config.includeRoleHeaders}
              onChange={(e) => updateConfig({ includeRoleHeaders: e.target.checked })}
              className="accent-indigo-500 rounded"
            />
            <span>Include Speaker Headers</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={config.includeSystemPrompt}
              onChange={(e) => updateConfig({ includeSystemPrompt: e.target.checked })}
              className="accent-indigo-500 rounded"
            />
            <span>Include System Prompt</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={config.includeRunSettings}
              onChange={(e) => updateConfig({ includeRunSettings: e.target.checked })}
              className="accent-indigo-500 rounded"
            />
            <span>Include Run Settings</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={config.includeImages}
              onChange={(e) => updateConfig({ includeImages: e.target.checked })}
              className="accent-indigo-500 rounded"
            />
            <span>Include Image Refs</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={config.includeFiles}
              onChange={(e) => updateConfig({ includeFiles: e.target.checked })}
              className="accent-indigo-500 rounded"
            />
            <span>Include File / Paste Refs</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={config.includeCitations}
              onChange={(e) => updateConfig({ includeCitations: e.target.checked })}
              className="accent-indigo-500 rounded"
            />
            <span>Include Grounding Citations</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={config.includeTimestamps}
              onChange={(e) => updateConfig({ includeTimestamps: e.target.checked })}
              className="accent-indigo-500 rounded"
            />
            <span>Include Timestamps</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={config.includeTurnNumbers}
              onChange={(e) => updateConfig({ includeTurnNumbers: e.target.checked })}
              className="accent-indigo-500 rounded"
            />
            <span>Add Turn Numbers</span>
          </label>
        </div>
      </div>

      {/* Optimizer & Privacy Filters */}
      <div className="bg-app-panel border border-app-border rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-1.5 text-zinc-300 text-xs font-semibold uppercase tracking-wider">
          <Scissors size={14} className="text-indigo-400" />
          Context Optimizer
        </div>

        <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
          <input
            type="checkbox"
            checked={config.normalizeBlankLines}
            onChange={(e) => updateConfig({ normalizeBlankLines: e.target.checked })}
            className="accent-indigo-500 rounded"
          />
          <span>Normalize Blank Lines</span>
        </label>

        <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
          <input
            type="checkbox"
            checked={config.maskSecrets}
            onChange={(e) => updateConfig({ maskSecrets: e.target.checked })}
            className="accent-indigo-500 rounded"
          />
          <span className="flex items-center gap-1">
            <ShieldCheck size={13} className="text-emerald-400" />
            Mask API Keys, JWTs &amp; Emails
          </span>
        </label>

        <div className="pt-2 border-t border-app-border/60 space-y-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            ZIP Asset Bundling
          </div>
          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={config.bundleImagesInZip}
              onChange={(e) => updateConfig({ bundleImagesInZip: e.target.checked })}
              className="accent-sky-500 rounded"
            />
            <span>Bundle Images (per-chat subfolder)</span>
          </label>
          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={config.bundleFilesInZip}
              onChange={(e) => updateConfig({ bundleFilesInZip: e.target.checked })}
              className="accent-sky-500 rounded"
            />
            <span>Bundle Files / Pastes (from Drive)</span>
          </label>
          <span className="text-[10px] text-zinc-500 block leading-snug">
            Writes relative <code className="text-zinc-400">./assets/</code> links, skips files &gt; 15 MB, and stores media uncompressed.
          </span>
        </div>

        <div className="pt-2">
          <label className="block text-xs font-medium text-zinc-400 mb-1">
            Keep Last N Active Turns
          </label>
          <input
            type="number"
            min={0}
            max={500}
            value={config.sliceLastNTurns}
            onChange={(e) => {
              const parsed = parseInt(e.target.value, 10);
              updateConfig({ sliceLastNTurns: Number.isNaN(parsed) ? 0 : Math.max(0, parsed) });
            }}
            className="w-full bg-app-input border border-app-border rounded-md px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-indigo-500"
          />
          <span className="text-[10px] text-zinc-500 mt-1 block">
            Slices grouped dialogue turns (0 keeps all)
          </span>
        </div>
      </div>
    </aside>
  );
};