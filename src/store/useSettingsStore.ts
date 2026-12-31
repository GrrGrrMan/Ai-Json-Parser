import { create } from "zustand";
import { del, get as idbGet, set as idbSet } from "idb-keyval";
import { ExportConfig, ExportPreset } from "../core/types";
import { PRESET_CONFIGS } from "../core/compiler";
import { loadConfigFromDb, saveConfigToDb } from "../core/storage";

const IDB_GDRIVE_CLIENT_ID_KEY = "aistudio_gdrive_client_id_v3";

export type WorkspaceTab = "editor" | "preview" | "clean-json" | "raw";

export const DEFAULT_CONFIG: ExportConfig = {
  preset: "obsidian",
  format: "markdown",
  thoughtMode: "collapsible",
  codeExecMode: "keep-all",
  includeRoleHeaders: true,
  includeSystemPrompt: true,
  includeFrontmatter: true,
  includeRunSettings: true,
  includeTimestamps: false,
  includeImages: true,
  includeFiles: true,
  bundleImagesInZip: true,
  bundleFilesInZip: false,
  includeCitations: true,
  includeTurnNumbers: false,
  maskSecrets: true,
  normalizeBlankLines: true,
  fenceStyle: "auto",
  xmlEscapeMode: "escape",
  sliceLastNTurns: 0,
};

function detectMatchingPreset(config: ExportConfig): ExportPreset {
  const candidates: ExportPreset[] = ["obsidian", "llm-context", "clean-prose", "raw"];
  for (const preset of candidates) {
    const spec = PRESET_CONFIGS[preset];
    const matches = (Object.keys(spec) as Array<keyof ExportConfig>).every(
      (key) => config[key] === spec[key]
    );
    if (matches) return preset;
  }
  return "custom";
}

interface SettingsState {
  config: ExportConfig;
  activeTab: WorkspaceTab;
  isPasteModalOpen: boolean;
  googleClientId: string;

  initSettings: () => Promise<void>;
  updateConfig: (partial: Partial<ExportConfig>) => void;
  setPreset: (preset: ExportPreset) => void;
  resetConfig: () => void;
  setActiveTab: (tab: WorkspaceTab) => void;
  setPasteModalOpen: (open: boolean) => void;
  setGoogleClientId: (clientId: string) => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  config: DEFAULT_CONFIG,
  activeTab: "editor",
  isPasteModalOpen: false,
  googleClientId: "",

  initSettings: async () => {
    const [saved, savedClientId] = await Promise.all([
      loadConfigFromDb(),
      idbGet<string>(IDB_GDRIVE_CLIENT_ID_KEY).catch(() => undefined),
    ]);

    const patch: Partial<SettingsState> = {};
    if (saved) {
      const merged: ExportConfig = { ...DEFAULT_CONFIG, ...saved };
      merged.preset = detectMatchingPreset(merged);
      patch.config = merged;
    }
    if (typeof savedClientId === "string") {
      patch.googleClientId = savedClientId;
    }
    if (Object.keys(patch).length > 0) {
      set(patch);
    }
  },

  updateConfig: (partial) => {
    const nextBase: ExportConfig = { ...get().config, ...partial };
    const next: ExportConfig = {
      ...nextBase,
      preset: detectMatchingPreset(nextBase),
    };
    set({ config: next });
    void saveConfigToDb(next);
  },

  setPreset: (preset) => {
    if (preset === "custom") {
      const next = { ...get().config, preset: "custom" as ExportPreset };
      set({ config: next });
      void saveConfigToDb(next);
      return;
    }

    const overrides = PRESET_CONFIGS[preset] ?? {};
    const next: ExportConfig = {
      ...get().config,
      ...overrides,
      preset,
    };
    set({ config: next });
    void saveConfigToDb(next);
  },

  resetConfig: () => {
    set({ config: DEFAULT_CONFIG });
    void saveConfigToDb(DEFAULT_CONFIG);
  },

  setActiveTab: (tab) => set({ activeTab: tab }),
  setPasteModalOpen: (open) => set({ isPasteModalOpen: open }),
  setGoogleClientId: (clientId) => {
    const trimmed = clientId.trim();
    set({ googleClientId: trimmed });
    if (trimmed) {
      void idbSet(IDB_GDRIVE_CLIENT_ID_KEY, trimmed);
    } else {
      void del(IDB_GDRIVE_CLIENT_ID_KEY);
    }
  },
}));