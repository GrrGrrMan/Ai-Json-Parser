import { create } from "zustand";
import { del, get as idbGet, set as idbSet } from "idb-keyval";
import {
  authenticateDriveAccount,
  DriveAccount,
  DriveFileEntry,
  isAccountExpired,
  revokeDriveToken,
} from "../core/googleDrive";

const IDB_GDRIVE_ACCOUNTS_KEY = "aistudio_gdrive_accounts_v3";

interface SavedDriveAccountProfile {
  id: string;
  email: string;
  displayName: string;
  photoUrl?: string;
}

function toProfiles(accounts: DriveAccount[]): SavedDriveAccountProfile[] {
  return accounts.map(({ id, email, displayName, photoUrl }) => ({
    id,
    email,
    displayName,
    photoUrl,
  }));
}

function persistProfiles(accounts: DriveAccount[]): void {
  if (accounts.length === 0) {
    void del(IDB_GDRIVE_ACCOUNTS_KEY);
    return;
  }
  void idbSet(IDB_GDRIVE_ACCOUNTS_KEY, toProfiles(accounts));
}

interface DriveState {
  // Tokens & file index live strictly in memory (only email/profile metadata is persisted)
  accounts: DriveAccount[];
  fileIndex: Record<string, DriveFileEntry>;
  isDriveModalOpen: boolean;
  isConnecting: boolean;
  authError: string | null;

  initDriveAccounts: () => Promise<void>;
  setDriveModalOpen: (open: boolean) => void;
  clearAuthError: () => void;
  indexFiles: (entries: DriveFileEntry[]) => void;
  addAccount: (clientId: string) => Promise<DriveAccount | null>;
  reconnectAccount: (clientId: string, email: string) => Promise<DriveAccount | null>;
  removeAccount: (accountId: string) => void;
  getActiveAccounts: () => DriveAccount[];
}

export const useDriveStore = create<DriveState>((set, get) => ({
  accounts: [],
  fileIndex: {},
  isDriveModalOpen: false,
  isConnecting: false,
  authError: null,

  initDriveAccounts: async () => {
    try {
      const saved = await idbGet<SavedDriveAccountProfile[]>(IDB_GDRIVE_ACCOUNTS_KEY);
      if (!Array.isArray(saved) || saved.length === 0) return;

      // Merge saved profiles as disconnected (no token on disk)
      set((state) => {
        const existingIds = new Set(state.accounts.map((a) => a.id));
        const restored: DriveAccount[] = saved
          .filter((p) => p && typeof p.email === "string" && !existingIds.has(p.email))
          .map((p) => ({
            id: p.email,
            email: p.email,
            displayName: p.displayName || p.email,
            photoUrl: p.photoUrl,
            accessToken: "",
            expiresAt: 0,
          }));
        if (restored.length === 0) return state;
        return { accounts: [...state.accounts, ...restored] };
      });
    } catch {
      // Ignore storage read errors cleanly
    }
  },

  indexFiles: (entries) => {
    if (entries.length === 0) return;
    set((state) => {
      const next = { ...state.fileIndex };
      for (const entry of entries) {
        next[entry.id] = entry;
      }
      return { fileIndex: next };
    });
  },

  setDriveModalOpen: (open) => set({ isDriveModalOpen: open, authError: null }),

  clearAuthError: () => set({ authError: null }),

  addAccount: async (clientId) => {
    set({ isConnecting: true, authError: null });
    try {
      const account = await authenticateDriveAccount(clientId, { prompt: "select_account" });
      let nextAccounts: DriveAccount[] = [];
      set((state) => {
        const exists = state.accounts.some((a) => a.id === account.id);
        nextAccounts = exists
          ? state.accounts.map((a) => (a.id === account.id ? account : a))
          : [...state.accounts, account];
        return { accounts: nextAccounts, isConnecting: false };
      });
      persistProfiles(nextAccounts);
      return account;
    } catch (err) {
      set({
        isConnecting: false,
        authError: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  },

  reconnectAccount: async (clientId, email) => {
    set({ isConnecting: true, authError: null });
    try {
      const account = await authenticateDriveAccount(clientId, {
        loginHint: email,
        prompt: "",
      });
      let nextAccounts: DriveAccount[] = [];
      set((state) => {
        nextAccounts = state.accounts.map((a) => (a.id === email ? account : a));
        return { accounts: nextAccounts, isConnecting: false };
      });
      persistProfiles(nextAccounts);
      return account;
    } catch (err) {
      set({
        isConnecting: false,
        authError: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  },

  removeAccount: (accountId) => {
    const target = get().accounts.find((a) => a.id === accountId);
    if (target && target.accessToken) {
      revokeDriveToken(target.accessToken);
    }
    let nextAccounts: DriveAccount[] = [];
    set((state) => {
      const fileIndex: Record<string, DriveFileEntry> = {};
      for (const [id, entry] of Object.entries(state.fileIndex)) {
        if (entry.accountId !== accountId) fileIndex[id] = entry;
      }
      nextAccounts = state.accounts.filter((a) => a.id !== accountId);
      return {
        accounts: nextAccounts,
        fileIndex,
      };
    });
    persistProfiles(nextAccounts);
  },

  getActiveAccounts: () => get().accounts.filter((a) => !isAccountExpired(a)),
}));