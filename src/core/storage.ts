import { del, delMany, get, getMany, set } from "idb-keyval";
import { ConversationDocument, ExportConfig } from "./types";

const IDB_DOC_INDEX_KEY = "aistudio_doc_index_v3";
const IDB_DOC_PREFIX = "aistudio_doc_v3:";
const IDB_CONFIG_KEY = "aistudio_config_v3";
const IDB_SESSION_KEY = "aistudio_session_v3";

// Legacy v2 key cleanup (note: v2 docs used a flat chunk AST and are cleared cleanly)
const LEGACY_CONFIG_KEY = "aistudio_config_store_v2";

export interface PersistedSession {
  activeDocId: string | null;
  selectedDocIds: string[];
}

function docKey(id: string): string {
  return `${IDB_DOC_PREFIX}${id}`;
}

export async function loadDocumentsFromDb(): Promise<ConversationDocument[]> {
  try {
    const index = (await get<string[]>(IDB_DOC_INDEX_KEY)) ?? [];
    if (index.length === 0) return [];

    const values = await getMany<ConversationDocument | undefined>(index.map(docKey));
    return values.filter((d): d is ConversationDocument => Boolean(d && d.id && Array.isArray(d.messages)));
  } catch (err) {
    console.warn("Unable to load documents from IndexedDB, starting fresh:", err);
    return [];
  }
}

export async function saveDocumentToDb(doc: ConversationDocument): Promise<void> {
  try {
    await set(docKey(doc.id), doc);
    const index = (await get<string[]>(IDB_DOC_INDEX_KEY)) ?? [];
    if (!index.includes(doc.id)) {
      await set(IDB_DOC_INDEX_KEY, [...index, doc.id]);
    }
  } catch (err) {
    console.error("Failed to save document to IndexedDB:", err);
  }
}

export async function saveDocumentsBatchToDb(docs: ConversationDocument[]): Promise<void> {
  if (docs.length === 0) return;
  try {
    await Promise.all(docs.map((doc) => set(docKey(doc.id), doc)));
    const existing = (await get<string[]>(IDB_DOC_INDEX_KEY)) ?? [];
    const merged = Array.from(new Set([...existing, ...docs.map((d) => d.id)]));
    await set(IDB_DOC_INDEX_KEY, merged);
  } catch (err) {
    console.error("Failed to batch-save documents to IndexedDB:", err);
  }
}

export async function removeDocumentsFromDb(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    await delMany(ids.map(docKey));
    const existing = (await get<string[]>(IDB_DOC_INDEX_KEY)) ?? [];
    const idSet = new Set(ids);
    await set(
      IDB_DOC_INDEX_KEY,
      existing.filter((id) => !idSet.has(id))
    );
  } catch (err) {
    console.error("Failed to delete documents from IndexedDB:", err);
  }
}

export async function clearDocumentsDb(): Promise<void> {
  try {
    const existing = (await get<string[]>(IDB_DOC_INDEX_KEY)) ?? [];
    if (existing.length > 0) {
      await delMany(existing.map(docKey));
    }
    await del(IDB_DOC_INDEX_KEY);
    await del(IDB_SESSION_KEY);
  } catch (err) {
    console.error("Failed to clear documents in IndexedDB:", err);
  }
}

export async function saveConfigToDb(config: ExportConfig): Promise<void> {
  try {
    await set(IDB_CONFIG_KEY, config);
  } catch (err) {
    console.error("Failed to save config to IndexedDB:", err);
  }
}

export async function loadConfigFromDb(): Promise<Partial<ExportConfig> | null> {
  try {
    const v3 = await get<Partial<ExportConfig>>(IDB_CONFIG_KEY);
    if (v3) return v3;

    // Preserve user preferences from v2 config when available
    const v2 = await get<Partial<ExportConfig>>(LEGACY_CONFIG_KEY);
    return v2 ?? null;
  } catch {
    return null;
  }
}

export async function saveSessionToDb(session: PersistedSession): Promise<void> {
  try {
    await set(IDB_SESSION_KEY, session);
  } catch (err) {
    console.error("Failed to save session state to IndexedDB:", err);
  }
}

export async function loadSessionFromDb(): Promise<PersistedSession | null> {
  try {
    return (await get<PersistedSession>(IDB_SESSION_KEY)) ?? null;
  } catch {
    return null;
  }
}

const pendingDocTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Debounces per-document IndexedDB writes (e.g. during title typing or rapid toggles).
 */
export function scheduleDocumentSave(doc: ConversationDocument, delayMs = 250): void {
  const existing = pendingDocTimers.get(doc.id);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(() => {
    pendingDocTimers.delete(doc.id);
    void saveDocumentToDb(doc);
  }, delayMs);

  pendingDocTimers.set(doc.id, timer);
}

export function cancelScheduledDocumentSave(id: string): void {
  const existing = pendingDocTimers.get(id);
  if (existing) {
    clearTimeout(existing);
    pendingDocTimers.delete(id);
  }
}