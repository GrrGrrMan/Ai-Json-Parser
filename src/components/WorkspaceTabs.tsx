import React from "react";
import { ListTree, Eye, FileJson, Braces, type LucideIcon } from "lucide-react";
import { useSettingsStore, WorkspaceTab } from "../store/useSettingsStore";
import { getFormatExtension } from "../core/compiler";

const TAB_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  icon: LucideIcon;
}> = [
  { id: "editor", label: "Turns", icon: ListTree },
  { id: "preview", label: "Preview", icon: Eye },
  { id: "clean-json", label: "Clean JSON", icon: FileJson },
  { id: "raw", label: "Raw JSON", icon: Braces },
];

export const WorkspaceTabs: React.FC = () => {
  const { activeTab, setActiveTab, config } = useSettingsStore();
  const ext = getFormatExtension(config.format);

  return (
    <div className="bg-app-panel border border-app-border rounded-xl p-1.5 flex items-center gap-1 overflow-x-auto">
      {TAB_ITEMS.map(({ id, label, icon: Icon }) => {
        const isActive = activeTab === id;
        const displayLabel = id === "preview" ? `Preview (${ext})` : label;
        return (
          <button
            key={id}
            onClick={() => setActiveTab(id)}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
              isActive
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70"
            }`}
          >
            <Icon size={14} />
            <span>{displayLabel}</span>
          </button>
        );
      })}
    </div>
  );
};