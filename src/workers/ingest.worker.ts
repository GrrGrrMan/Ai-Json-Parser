import { strFromU8, unzipSync } from "fflate";
import { parseConversationJson, stripBomAndTrim } from "../core/parsers";
import { ConversationDocument, IngestionWarning } from "../core/types";

export interface WorkerInputFile {
  name: string;
  buffer: ArrayBuffer;
}

export interface WorkerIngestResponse {
  requestId: number;
  loaded: ConversationDocument[];
  skipped: IngestionWarning[];
}

const BINARY_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|ico|zip|tar|gz|7z|rar|bin|exe|dll|pdf|mp3|mp4|wav|ogg|webm|woff2?)$/i;
const MAX_TEXT_BYTES = 50 * 1024 * 1024; // 50 MB guard per JSON file

function decodeUtf8(bytes: Uint8Array): string {
  return stripBomAndTrim(strFromU8(bytes));
}

function ingestBatch(files: WorkerInputFile[]): {
  loaded: ConversationDocument[];
  skipped: IngestionWarning[];
} {
  const loaded: ConversationDocument[] = [];
  const skipped: IngestionWarning[] = [];

  for (const file of files) {
    const isZip = file.name.toLowerCase().endsWith(".zip");

    if (isZip) {
      try {
        const unzipped = unzipSync(new Uint8Array(file.buffer));

        for (const [entryPath, data] of Object.entries(unzipped)) {
          const baseName = entryPath.split("/").pop() || entryPath;

          // Ignore directories, macOS resource forks, and known binary assets
          if (entryPath.endsWith("/") || entryPath.includes("__MACOSX/") || baseName === ".DS_Store") {
            continue;
          }
          if (BINARY_EXT_RE.test(baseName)) {
            continue;
          }
          if (data.byteLength > MAX_TEXT_BYTES) {
            skipped.push({
              fileName: entryPath,
              reason: `Skipped: exceeds ${Math.round(MAX_TEXT_BYTES / (1024 * 1024))} MB limit.`,
            });
            continue;
          }

          try {
            const text = decodeUtf8(data);
            if (!text.startsWith("{")) {
              skipped.push({
                fileName: entryPath,
                reason: "Not a JSON object (expected opening '{').",
              });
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
      skipped.push({
        fileName: file.name,
        reason: `Skipped: exceeds ${Math.round(MAX_TEXT_BYTES / (1024 * 1024))} MB limit.`,
      });
      continue;
    }

    try {
      const text = decodeUtf8(new Uint8Array(file.buffer));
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

self.onmessage = (event: MessageEvent<{ requestId: number; files: WorkerInputFile[] }>) => {
  const { requestId, files } = event.data;
  const result = ingestBatch(files);
  const response: WorkerIngestResponse = {
    requestId,
    loaded: result.loaded,
    skipped: result.skipped,
  };
  (self as unknown as { postMessage: (message: WorkerIngestResponse) => void }).postMessage(response);
};