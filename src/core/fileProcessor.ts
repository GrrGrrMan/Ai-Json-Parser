import { strFromU8, unzipSync } from "fflate";
import { parseConversationJson, stripBomAndTrim } from "./parsers";
import { ConversationDocument, IngestionWarning } from "./types";
import type { WorkerIngestResponse, WorkerInputFile } from "../workers/ingest.worker";

export interface BatchIngestionReport {
  loaded: ConversationDocument[];
  skipped: IngestionWarning[];
}

const BINARY_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|ico|zip|tar|gz|7z|rar|bin|exe|dll|pdf|mp3|mp4|wav|ogg|webm|woff2?)$/i;
const MAX_TEXT_BYTES = 50 * 1024 * 1024;

let requestSeq = 1;

function fallbackProcessMainThread(payload: WorkerInputFile[]): BatchIngestionReport {
  const loaded: ConversationDocument[] = [];
  const skipped: IngestionWarning[] = [];

  for (const file of payload) {
    if (file.name.toLowerCase().endsWith(".zip")) {
      try {
        const unzipped = unzipSync(new Uint8Array(file.buffer));
        for (const [entryPath, data] of Object.entries(unzipped)) {
          const baseName = entryPath.split("/").pop() || entryPath;
          if (entryPath.endsWith("/") || entryPath.includes("__MACOSX/") || baseName === ".DS_Store") {
            continue;
          }
          if (BINARY_EXT_RE.test(baseName)) continue;
          if (data.byteLength > MAX_TEXT_BYTES) {
            skipped.push({ fileName: entryPath, reason: "Skipped: exceeds 50 MB limit." });
            continue;
          }
          try {
            const text = stripBomAndTrim(strFromU8(data));
            if (!text.startsWith("{")) {
              skipped.push({ fileName: entryPath, reason: "Not a JSON object (expected opening '{')." });
              continue;
            }
            loaded.push(parseConversationJson(text, baseName));
          } catch (err) {
            skipped.push({
              fileName: entryPath,
              reason: err instanceof Error ? err.message : String(err),
            });
          }
        }
      } catch (zipErr) {
        skipped.push({
          fileName: file.name,
          reason: `Corrupted ZIP archive: ${zipErr instanceof Error ? zipErr.message : String(zipErr)}`,
        });
      }
      continue;
    }

    if (file.buffer.byteLength > MAX_TEXT_BYTES) {
      skipped.push({ fileName: file.name, reason: "Skipped: exceeds 50 MB limit." });
      continue;
    }

    try {
      const text = stripBomAndTrim(strFromU8(new Uint8Array(file.buffer)));
      if (!text.startsWith("{")) {
        skipped.push({
          fileName: file.name,
          reason: "File content is not a valid JSON object (expected opening '{').",
        });
        continue;
      }
      loaded.push(parseConversationJson(text, file.name));
    } catch (err) {
      skipped.push({
        fileName: file.name,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { loaded, skipped };
}

/**
 * Reads and parses dropped/selected files and ZIP archives off the main thread
 * using a dedicated Web Worker (with transparent main-thread fallback).
 */
export async function processInputFiles(files: FileList | File[]): Promise<BatchIngestionReport> {
  const fileArray = Array.from(files);
  if (fileArray.length === 0) return { loaded: [], skipped: [] };

  const payload: WorkerInputFile[] = await Promise.all(
    fileArray.map(async (file) => ({
      name: file.name,
      buffer: await file.arrayBuffer(),
    }))
  );

  if (typeof Worker === "undefined") {
    return fallbackProcessMainThread(payload);
  }

  return new Promise<BatchIngestionReport>((resolve) => {
    const requestId = requestSeq++;
    let worker: Worker | null = null;

    try {
      worker = new Worker(new URL("../workers/ingest.worker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      resolve(fallbackProcessMainThread(payload));
      return;
    }

    const cleanup = () => {
      worker?.terminate();
      worker = null;
    };

    worker.onmessage = (event: MessageEvent<WorkerIngestResponse>) => {
      if (event.data.requestId !== requestId) return;
      cleanup();
      resolve({ loaded: event.data.loaded, skipped: event.data.skipped });
    };

    worker.onerror = () => {
      cleanup();
      resolve(fallbackProcessMainThread(payload));
    };

    const transferables = payload.map((item) => item.buffer);
    worker.postMessage({ requestId, files: payload }, transferables);
  });
}