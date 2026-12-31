import { create } from "zustand";
import {
  ContentBlock,
  ConversationDocument,
  ConversationMessage,
  IngestionWarning,
} from "../core/types";
import {
  cancelScheduledDocumentSave,
  clearDocumentsDb,
  loadDocumentsFromDb,
  loadSessionFromDb,
  removeDocumentsFromDb,
  saveDocumentsBatchToDb,
  saveSessionToDb,
  scheduleDocumentSave,
} from "../core/storage";

interface UndoSnapshot {
  label: string;
  documents: ConversationDocument[];
  activeDocId: string | null;
  selectedDocIds: string[];
}

export interface AddDocumentsResult {
  addedCount: number;
  duplicateCount: number;
}

interface DocumentState {
  documents: ConversationDocument[];
  selectedDocIds: string[];
  activeDocId: string | null;
  ingestionWarnings: IngestionWarning[];
  statusNotice: string | null;
  undoSnapshot: UndoSnapshot | null;

  initDocuments: () => Promise<void>;

  // Warnings & status
  addIngestionWarnings: (warnings: IngestionWarning[]) => void;
  clearIngestionWarnings: () => void;
  setStatusNotice: (message: string | null) => void;

  // Document lifecycle
  addDocuments: (incoming: ConversationDocument[]) => AddDocumentsResult;
  removeDocument: (id: string) => void;
  removeSelectedDocuments: () => void;
  clearAll: () => void;
  setActiveDocId: (id: string | null) => void;
  updateDocTitle: (id: string, title: string) => void;

  // Selection
  toggleSelectDoc: (id: string) => void;
  selectAllDocs: (selected: boolean) => void;

  // Message-level operations
  toggleMessageExcluded: (docId: string, messageId: string) => void;
  deleteMessage: (docId: string, messageId: string) => void;

  // Block-level operations
  toggleBlockExcluded: (docId: string, messageId: string, blockId: string) => void;
  updateBlockText: (docId: string, messageId: string, blockId: string, newText: string) => void;
  resetBlockText: (docId: string, messageId: string, blockId: string) => void;
  toggleCodeStripOutput: (docId: string, messageId: string, blockId: string) => void;
  updateCodeBlock: (
    docId: string,
    messageId: string,
    blockId: string,
    updates: { customCode?: string; customOutput?: string }
  ) => void;
  deleteBlock: (docId: string, messageId: string, blockId: string) => void;

  // Attachment metadata & lazy text hydration
  updateAttachmentMetadata: (
    updates: Record<string, { displayName?: string; mimeType?: string; sizeBytes?: number }>
  ) => void;
  setAttachmentInlinedText: (
    docId: string,
    messageId: string,
    blockId: string,
    inlinedText: string | undefined
  ) => void;

  // Bulk turn operations
  setAllThoughtsExcluded: (docId: string, excluded: boolean) => void;
  setMessagesExcludedBefore: (docId: string, messageId: string, excluded: boolean) => void;
  restoreAllExclusions: (docId: string) => void;

  // Undo
  undoLastDestructiveAction: () => void;
  dismissUndo: () => void;
}

function mapDocument(
  docs: ConversationDocument[],
  docId: string,
  updater: (doc: ConversationDocument) => ConversationDocument
): { documents: ConversationDocument[]; changed: ConversationDocument | null } {
  let changed: ConversationDocument | null = null;
  const documents = docs.map((doc) => {
    if (doc.id !== docId) return doc;
    changed = updater(doc);
    return changed;
  });
  return { documents, changed };
}

function mapMessage(
  doc: ConversationDocument,
  messageId: string,
  updater: (msg: ConversationMessage) => ConversationMessage
): ConversationDocument {
  return {
    ...doc,
    messages: doc.messages.map((msg) => (msg.id === messageId ? updater(msg) : msg)),
  };
}

function mapBlock(
  msg: ConversationMessage,
  blockId: string,
  updater: (block: ContentBlock) => ContentBlock
): ConversationMessage {
  return {
    ...msg,
    blocks: msg.blocks.map((block) => (block.id === blockId ? updater(block) : block)),
  };
}

function persistSession(activeDocId: string | null, selectedDocIds: string[]): void {
  void saveSessionToDb({ activeDocId, selectedDocIds });
}

export const useDocumentStore = create<DocumentState>((set, get) => ({
  documents: [],
  selectedDocIds: [],
  activeDocId: null,
  ingestionWarnings: [],
  statusNotice: null,
  undoSnapshot: null,

  initDocuments: async () => {
    const [savedDocs, session] = await Promise.all([
      loadDocumentsFromDb(),
      loadSessionFromDb(),
    ]);

    const validIds = new Set(savedDocs.map((d) => d.id));
    const activeDocId =
      session?.activeDocId && validIds.has(session.activeDocId)
        ? session.activeDocId
        : savedDocs[0]?.id ?? null;

    const selectedDocIds = session?.selectedDocIds
      ? session.selectedDocIds.filter((id) => validIds.has(id))
      : savedDocs.map((d) => d.id);

    set({
      documents: savedDocs,
      activeDocId,
      selectedDocIds,
    });
  },

  addIngestionWarnings: (warnings) =>
    set((state) => ({ ingestionWarnings: [...state.ingestionWarnings, ...warnings] })),

  clearIngestionWarnings: () => set({ ingestionWarnings: [] }),

  setStatusNotice: (message) => set({ statusNotice: message }),

  addDocuments: (incoming) => {
    const state = get();
    const existingHashes = new Set(state.documents.map((d) => d.contentHash));
    const uniqueNew: ConversationDocument[] = [];
    const dupWarnings: IngestionWarning[] = [];

    for (const doc of incoming) {
      if (existingHashes.has(doc.contentHash)) {
        dupWarnings.push({
          fileName: doc.originalFileName,
          reason: "Duplicate conversation already in workspace (skipped).",
        });
        continue;
      }
      existingHashes.add(doc.contentHash);
      uniqueNew.push(doc);
    }

    if (uniqueNew.length > 0) {
      const merged = [...state.documents, ...uniqueNew];
      const nextSelected = [...state.selectedDocIds, ...uniqueNew.map((d) => d.id)];
      const nextActive = state.activeDocId ?? uniqueNew[0].id;

      set({
        documents: merged,
        selectedDocIds: nextSelected,
        activeDocId: nextActive,
        ingestionWarnings: [...state.ingestionWarnings, ...dupWarnings],
        statusNotice:
          dupWarnings.length > 0
            ? `Loaded ${uniqueNew.length}, skipped ${dupWarnings.length} duplicate(s).`
            : `Loaded ${uniqueNew.length} document(s).`,
      });

      void saveDocumentsBatchToDb(uniqueNew);
      persistSession(nextActive, nextSelected);
    } else if (dupWarnings.length > 0) {
      set({
        ingestionWarnings: [...state.ingestionWarnings, ...dupWarnings],
        statusNotice: `Skipped ${dupWarnings.length} duplicate file(s).`,
      });
    }

    return { addedCount: uniqueNew.length, duplicateCount: dupWarnings.length };
  },

  removeDocument: (id) => {
    const state = get();
    const target = state.documents.find((d) => d.id === id);
    if (!target) return;

    const updated = state.documents.filter((d) => d.id !== id);
    const nextSelected = state.selectedDocIds.filter((docId) => docId !== id);
    const nextActive = state.activeDocId === id ? updated[0]?.id ?? null : state.activeDocId;

    set({
      undoSnapshot: {
        label: `Deleted "${target.title}"`,
        documents: state.documents,
        activeDocId: state.activeDocId,
        selectedDocIds: state.selectedDocIds,
      },
      documents: updated,
      selectedDocIds: nextSelected,
      activeDocId: nextActive,
    });

    cancelScheduledDocumentSave(id);
    void removeDocumentsFromDb([id]);
    persistSession(nextActive, nextSelected);
  },

  removeSelectedDocuments: () => {
    const state = get();
    if (state.selectedDocIds.length === 0) return;

    const removedIds = [...state.selectedDocIds];
    const removedSet = new Set(removedIds);
    const updated = state.documents.filter((d) => !removedSet.has(d.id));
    const nextActive =
      state.activeDocId && !removedSet.has(state.activeDocId)
        ? state.activeDocId
        : updated[0]?.id ?? null;

    set({
      undoSnapshot: {
        label: `Deleted ${removedIds.length} document(s)`,
        documents: state.documents,
        activeDocId: state.activeDocId,
        selectedDocIds: state.selectedDocIds,
      },
      documents: updated,
      selectedDocIds: [],
      activeDocId: nextActive,
    });

    removedIds.forEach(cancelScheduledDocumentSave);
    void removeDocumentsFromDb(removedIds);
    persistSession(nextActive, []);
  },

  clearAll: () => {
    const state = get();
    if (state.documents.length === 0) return;

    set({
      undoSnapshot: {
        label: `Cleared ${state.documents.length} document(s)`,
        documents: state.documents,
        activeDocId: state.activeDocId,
        selectedDocIds: state.selectedDocIds,
      },
      documents: [],
      selectedDocIds: [],
      activeDocId: null,
    });

    state.documents.forEach((d) => cancelScheduledDocumentSave(d.id));
    void clearDocumentsDb();
  },

  setActiveDocId: (id) => {
    const state = get();
    set({ activeDocId: id });
    persistSession(id, state.selectedDocIds);
  },

  updateDocTitle: (id, title) => {
    const { documents, changed } = mapDocument(get().documents, id, (doc) => ({
      ...doc,
      title,
    }));
    set({ documents });
    if (changed) scheduleDocumentSave(changed, 300);
  },

  toggleSelectDoc: (id) => {
    const state = get();
    const nextSelected = state.selectedDocIds.includes(id)
      ? state.selectedDocIds.filter((item) => item !== id)
      : [...state.selectedDocIds, id];
    set({ selectedDocIds: nextSelected });
    persistSession(state.activeDocId, nextSelected);
  },

  selectAllDocs: (selected) => {
    const state = get();
    const nextSelected = selected ? state.documents.map((d) => d.id) : [];
    set({ selectedDocIds: nextSelected });
    persistSession(state.activeDocId, nextSelected);
  },

  toggleMessageExcluded: (docId, messageId) => {
    const { documents, changed } = mapDocument(get().documents, docId, (doc) =>
      mapMessage(doc, messageId, (msg) => ({ ...msg, excluded: !msg.excluded }))
    );
    set({ documents });
    if (changed) scheduleDocumentSave(changed, 150);
  },

  deleteMessage: (docId, messageId) => {
    const state = get();
    const { documents, changed } = mapDocument(state.documents, docId, (doc) => ({
      ...doc,
      messages: doc.messages.filter((m) => m.id !== messageId),
    }));
    set({
      undoSnapshot: {
        label: "Deleted turn",
        documents: state.documents,
        activeDocId: state.activeDocId,
        selectedDocIds: state.selectedDocIds,
      },
      documents,
    });
    if (changed) scheduleDocumentSave(changed, 150);
  },

  toggleBlockExcluded: (docId, messageId, blockId) => {
    const { documents, changed } = mapDocument(get().documents, docId, (doc) =>
      mapMessage(doc, messageId, (msg) =>
        mapBlock(msg, blockId, (block) => ({ ...block, excluded: !block.excluded }))
      )
    );
    set({ documents });
    if (changed) scheduleDocumentSave(changed, 150);
  },

  updateBlockText: (docId, messageId, blockId, newText) => {
    const { documents, changed } = mapDocument(get().documents, docId, (doc) =>
      mapMessage(doc, messageId, (msg) =>
        mapBlock(msg, blockId, (block) =>
          block.kind === "text" || block.kind === "thought"
            ? { ...block, customText: newText }
            : block
        )
      )
    );
    set({ documents });
    if (changed) scheduleDocumentSave(changed, 250);
  },

  resetBlockText: (docId, messageId, blockId) => {
    const { documents, changed } = mapDocument(get().documents, docId, (doc) =>
      mapMessage(doc, messageId, (msg) =>
        mapBlock(msg, blockId, (block) => {
          if (block.kind === "text" || block.kind === "thought") {
            return { ...block, customText: undefined };
          }
          if (block.kind === "codeExecution") {
            return { ...block, customCode: undefined, customOutput: undefined };
          }
          return block;
        })
      )
    );
    set({ documents });
    if (changed) scheduleDocumentSave(changed, 150);
  },

  toggleCodeStripOutput: (docId, messageId, blockId) => {
    const { documents, changed } = mapDocument(get().documents, docId, (doc) =>
      mapMessage(doc, messageId, (msg) =>
        mapBlock(msg, blockId, (block) =>
          block.kind === "codeExecution"
            ? { ...block, stripOutput: !block.stripOutput }
            : block
        )
      )
    );
    set({ documents });
    if (changed) scheduleDocumentSave(changed, 150);
  },

  updateCodeBlock: (docId, messageId, blockId, updates) => {
    const { documents, changed } = mapDocument(get().documents, docId, (doc) =>
      mapMessage(doc, messageId, (msg) =>
        mapBlock(msg, blockId, (block) =>
          block.kind === "codeExecution"
            ? {
                ...block,
                customCode: updates.customCode !== undefined ? updates.customCode : block.customCode,
                customOutput: updates.customOutput !== undefined ? updates.customOutput : block.customOutput,
              }
            : block
        )
      )
    );
    set({ documents });
    if (changed) scheduleDocumentSave(changed, 250);
  },

  deleteBlock: (docId, messageId, blockId) => {
    const state = get();
    const { documents, changed } = mapDocument(state.documents, docId, (doc) => ({
      ...doc,
      messages: doc.messages
        .map((msg) =>
          msg.id === messageId
            ? { ...msg, blocks: msg.blocks.filter((b) => b.id !== blockId) }
            : msg
        )
        .filter((msg) => msg.blocks.length > 0),
    }));

    set({
      undoSnapshot: {
        label: "Removed content block",
        documents: state.documents,
        activeDocId: state.activeDocId,
        selectedDocIds: state.selectedDocIds,
      },
      documents,
    });
    if (changed) scheduleDocumentSave(changed, 150);
  },

  updateAttachmentMetadata: (updates) => {
    const changedDocs: ConversationDocument[] = [];
    const documents = get().documents.map((doc) => {
      let docChanged = false;
      const messages = doc.messages.map((msg) => {
        let msgChanged = false;
        const blocks = msg.blocks.map((block) => {
          if (block.kind === "attachment" && updates[block.idOrUri]) {
            const meta = updates[block.idOrUri];
            msgChanged = true;
            docChanged = true;
            return {
              ...block,
              displayName: meta.displayName ?? block.displayName,
              mimeType: meta.mimeType ?? block.mimeType,
              sizeBytes: meta.sizeBytes ?? block.sizeBytes,
            };
          }
          return block;
        });
        return msgChanged ? { ...msg, blocks } : msg;
      });
      if (!docChanged) return doc;
      const updated = { ...doc, messages };
      changedDocs.push(updated);
      return updated;
    });

    if (changedDocs.length > 0) {
      set({ documents });
      void saveDocumentsBatchToDb(changedDocs);
    }
  },

  setAttachmentInlinedText: (docId, messageId, blockId, inlinedText) => {
    const { documents, changed } = mapDocument(get().documents, docId, (doc) =>
      mapMessage(doc, messageId, (msg) =>
        mapBlock(msg, blockId, (block) =>
          block.kind === "attachment" ? { ...block, inlinedText } : block
        )
      )
    );
    set({ documents });
    if (changed) scheduleDocumentSave(changed, 150);
  },

  setAllThoughtsExcluded: (docId, excluded) => {
    const { documents, changed } = mapDocument(get().documents, docId, (doc) => ({
      ...doc,
      messages: doc.messages.map((msg) => ({
        ...msg,
        blocks: msg.blocks.map((block) =>
          block.kind === "thought" ? { ...block, excluded } : block
        ),
      })),
    }));
    set({ documents });
    if (changed) scheduleDocumentSave(changed, 150);
  },

  setMessagesExcludedBefore: (docId, messageId, excluded) => {
    const { documents, changed } = mapDocument(get().documents, docId, (doc) => {
      const targetIndex = doc.messages.findIndex((m) => m.id === messageId);
      if (targetIndex <= 0) return doc;
      return {
        ...doc,
        messages: doc.messages.map((msg, idx) =>
          idx < targetIndex ? { ...msg, excluded } : msg
        ),
      };
    });
    set({ documents });
    if (changed) scheduleDocumentSave(changed, 150);
  },

  restoreAllExclusions: (docId) => {
    const { documents, changed } = mapDocument(get().documents, docId, (doc) => ({
      ...doc,
      messages: doc.messages.map((msg) => ({
        ...msg,
        excluded: false,
        blocks: msg.blocks.map((block) => ({
          ...block,
          excluded: false,
          ...(block.kind === "codeExecution" ? { stripOutput: false } : {}),
        })),
      })),
    }));
    set({ documents });
    if (changed) scheduleDocumentSave(changed, 150);
  },

  undoLastDestructiveAction: () => {
    const snapshot = get().undoSnapshot;
    if (!snapshot) return;

    set({
      documents: snapshot.documents,
      activeDocId: snapshot.activeDocId,
      selectedDocIds: snapshot.selectedDocIds,
      undoSnapshot: null,
      statusNotice: "Undid last change.",
    });

    void clearDocumentsDb().then(() => saveDocumentsBatchToDb(snapshot.documents));
    persistSession(snapshot.activeDocId, snapshot.selectedDocIds);
  },

  dismissUndo: () => set({ undoSnapshot: null }),
}));