import { create } from "zustand";
import {
  authenticateDriveAccount,
  DriveAccount,
  DriveFileEntry,
  isAccountExpired,
  revokeDriveToken,
} from "../core/googleDrive";

interface DriveState {
  // Tokens & file index live strictly in memory (never written to localStorage/IndexedDB)
  accounts: DriveAccount[];
  fileIndex: Record<string, DriveFileEntry>;
  isDriveModalOpen: boolean;
  isConnecting: boolean;
  authError: string | null;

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
      set((state) => {
        const exists = state.accounts.some((a) => a.id === account.id);
        const accounts = exists
          ? state.accounts.map((a) => (a.id === account.id ? account : a))
          : [...state.accounts, account];
        return { accounts, isConnecting: false };
      });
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
      set((state) => ({
        accounts: state.accounts.map((a) => (a.id === email ? account : a)),
        isConnecting: false,
      }));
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
    if (target) {
      revokeDriveToken(target.accessToken);
    }
    set((state) => {
      const fileIndex: Record<string, DriveFileEntry> = {};
      for (const [id, entry] of Object.entries(state.fileIndex)) {
        if (entry.accountId !== accountId) fileIndex[id] = entry;
      }
      return {
        accounts: state.accounts.filter((a) => a.id !== accountId),
        fileIndex,
      };
    });
  },

  getActiveAccounts: () => get().accounts.filter((a) => !isAccountExpired(a)),
}));