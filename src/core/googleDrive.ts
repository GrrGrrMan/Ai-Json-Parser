const GIS_SCRIPT_URL = "https://accounts.google.com/gsi/client";
const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisErrorResponse {
  type?: string;
  message?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; login_hint?: string }) => void;
}

interface GisGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        callback: (response: GisTokenResponse) => void;
        error_callback?: (error: GisErrorResponse) => void;
      }) => GisTokenClient;
      revoke?: (token: string, done?: () => void) => void;
    };
  };
}

export interface DriveAccount {
  id: string; // emailAddress
  email: string;
  displayName: string;
  photoUrl?: string;
  accessToken: string;
  expiresAt: number; // epoch ms
}

export type DriveFileCategory = "chat" | "text" | "image" | "other";

export interface DriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  category: DriveFileCategory;
  size?: number;
  modifiedTime?: string;
  parents?: string[];
  accountId: string;
}

const NON_CHAT_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|ico|pdf|txt|md|csv|tsv|py|js|ts|tsx|jsx|html|css|sh|ps1|bat|xml|yaml|yml|zip|tar|gz|mp3|mp4|wav|ogg|webm|doc|docx|xls|xlsx|ppt|pptx)$/i;

/**
 * Classifies a Google Drive file primarily by MIME type (with extension guard
 * for generic octet-stream uploads).
 */
export function classifyDriveFile(name: string, mimeType: string): DriveFileCategory {
  const mime = mimeType.toLowerCase();

  if (mime.includes("prompt") || mime === "application/json") {
    return "chat";
  }
  if (mime.startsWith("image/")) {
    return "image";
  }
  if (mime.startsWith("text/")) {
    return "text";
  }
  if (mime === "application/octet-stream" && !NON_CHAT_EXT_RE.test(name)) {
    return "chat";
  }
  return "other";
}

let gisLoadPromise: Promise<void> | null = null;

function getGisGlobal(): GisGlobal {
  return (window as unknown as { google?: GisGlobal }).google ?? {};
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/**
 * Dynamically loads Google Identity Services (GIS) only when Drive is used.
 */
export function loadGisScript(): Promise<void> {
  if (getGisGlobal().accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_URL}"]`
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => {
          gisLoadPromise = null;
          reject(new Error("Failed to load Google Identity Services script."));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement("script");
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error("Failed to load Google Identity Services script (check network/ad-blocker)."));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

/**
 * Opens Google's OAuth account chooser and returns a read-only Drive token + user profile.
 */
export async function authenticateDriveAccount(
  clientId: string,
  options?: { loginHint?: string; prompt?: "select_account" | "consent" | "" }
): Promise<DriveAccount> {
  const trimmedId = clientId.trim();
  if (!trimmedId) {
    throw new Error("Please enter a Google OAuth 2.0 Web Client ID first.");
  }

  await loadGisScript();
  const oauth2 = getGisGlobal().accounts?.oauth2;
  if (!oauth2) {
    throw new Error("Google Identity Services did not initialize properly.");
  }

  const tokenResult = await new Promise<GisTokenResponse>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: trimmedId,
      scope: DRIVE_SCOPE,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(new Error(response.error_description || response.error || "OAuth authorization failed."));
          return;
        }
        resolve(response);
      },
      error_callback: (err) => {
        reject(new Error(err.message || err.type || "Sign-in window closed or blocked."));
      },
    });

    client.requestAccessToken({
      prompt: options?.prompt ?? "select_account",
      login_hint: options?.loginHint,
    });
  });

  const accessToken = tokenResult.access_token!;
  const expiresInSec = typeof tokenResult.expires_in === "number" ? tokenResult.expires_in : 3500;
  const profile = await fetchDriveUserProfile(accessToken);

  return {
    id: profile.email,
    email: profile.email,
    displayName: profile.displayName,
    photoUrl: profile.photoUrl,
    accessToken,
    expiresAt: Date.now() + expiresInSec * 1000,
  };
}

export function revokeDriveToken(accessToken: string): void {
  const oauth2 = getGisGlobal().accounts?.oauth2;
  if (oauth2?.revoke) {
    oauth2.revoke(accessToken);
  }
}

export function isAccountExpired(account: DriveAccount): boolean {
  return Date.now() >= account.expiresAt - 15_000;
}

async function driveFetch(url: string, accessToken: string): Promise<Response> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 401) {
    throw new Error("Access token expired or revoked. Please reconnect this Google account.");
  }
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) detail = body.error.message;
    } catch {
      // keep status text
    }
    throw new Error(`Google Drive API error: ${detail}`);
  }
  return res;
}

/**
 * Fetches basic profile info using only the drive.readonly scope.
 */
export async function fetchDriveUserProfile(accessToken: string): Promise<{
  email: string;
  displayName: string;
  photoUrl?: string;
}> {
  const url = `${DRIVE_API_BASE}/about?fields=user(emailAddress,displayName,photoLink)`;
  const res = await driveFetch(url, accessToken);
  const data = (await res.json()) as {
    user?: { emailAddress?: string; displayName?: string; photoLink?: string };
  };

  const email = data.user?.emailAddress;
  if (!email) {
    throw new Error("Could not read Google account email from Drive API.");
  }

  return {
    email,
    displayName: data.user?.displayName || email,
    photoUrl: data.user?.photoLink,
  };
}

/**
 * Locates all non-trashed folders named "Google AI Studio".
 */
export async function findAiStudioFolders(accessToken: string): Promise<string[]> {
  const q = "mimeType = 'application/vnd.google-apps.folder' and name = 'Google AI Studio' and trashed = false";
  const params = new URLSearchParams({
    q,
    fields: "files(id,name)",
    pageSize: "20",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
  });

  const res = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, accessToken);
  const data = (await res.json()) as { files?: Array<{ id?: string }> };
  return (data.files ?? []).map((f) => f.id).filter((id): id is string => Boolean(id));
}

export interface ListDriveFilesOptions {
  account: DriveAccount;
  scope: "ai-studio" | "all-drive";
  searchQuery?: string;
  pageSize?: number;
  maxPages?: number;
}

/**
 * Lists files (with nextPageToken pagination) from either the account's
 * "Google AI Studio" folder(s) or all of Drive.
 */
export async function listDriveFiles({
  account,
  scope,
  searchQuery = "",
  pageSize = 100,
  maxPages = 10,
}: ListDriveFilesOptions): Promise<{
  files: DriveFileEntry[];
  folderNotFound: boolean;
  hasMore: boolean;
}> {
  const clauses: string[] = [
    "trashed = false",
    "mimeType != 'application/vnd.google-apps.folder'",
  ];

  let folderNotFound = false;

  if (scope === "ai-studio") {
    const folderIds = await findAiStudioFolders(account.accessToken);
    if (folderIds.length === 0) {
      return { files: [], folderNotFound: true, hasMore: false };
    }
    const parentClause = folderIds
      .map((id) => `'${escapeDriveQueryValue(id)}' in parents`)
      .join(" or ");
    clauses.push(`(${parentClause})`);
  }

  const trimmedQuery = searchQuery.trim();
  if (trimmedQuery) {
    clauses.push(`name contains '${escapeDriveQueryValue(trimmedQuery)}'`);
  }

  const files: DriveFileEntry[] = [];
  let pageToken: string | undefined;
  let pagesFetched = 0;

  do {
    const params = new URLSearchParams({
      q: clauses.join(" and "),
      fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime,parents)",
      orderBy: "modifiedTime desc",
      pageSize: String(pageSize),
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
    });
    if (pageToken) params.set("pageToken", pageToken);

    const res = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, account.accessToken);
    const data = (await res.json()) as {
      nextPageToken?: string;
      files?: Array<{
        id?: string;
        name?: string;
        mimeType?: string;
        size?: string;
        modifiedTime?: string;
        parents?: string[];
      }>;
    };

    for (const f of data.files ?? []) {
      if (!f.id || !f.name) continue;
      const mimeType = f.mimeType || "application/octet-stream";
      files.push({
        id: f.id,
        name: f.name,
        mimeType,
        category: classifyDriveFile(f.name, mimeType),
        size: f.size ? parseInt(f.size, 10) : undefined,
        modifiedTime: f.modifiedTime,
        parents: f.parents,
        accountId: account.id,
      });
    }

    pageToken = data.nextPageToken;
    pagesFetched++;
  } while (pageToken && pagesFetched < maxPages);

  return { files, folderNotFound, hasMore: Boolean(pageToken) };
}

/**
 * Downloads raw text content of a Drive file (AI Studio chats are stored as raw JSON blobs).
 */
export async function downloadDriveFileText(
  account: DriveAccount,
  fileId: string
): Promise<string> {
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
  const res = await driveFetch(url, account.accessToken);
  return await res.text();
}

/**
 * Downloads binary content (e.g. images) from Google Drive as a Blob.
 */
export async function downloadDriveFileBlob(
  account: DriveAccount,
  fileId: string,
  fallbackMime?: string
): Promise<Blob> {
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
  const res = await driveFetch(url, account.accessToken);
  const blob = await res.blob();
  if (fallbackMime && (!blob.type || blob.type === "application/octet-stream")) {
    return new Blob([blob], { type: fallbackMime });
  }
  return blob;
}

/**
 * Decodes a base64 string (without data: prefix) into a Blob.
 */
export function base64ToBlob(base64: string, mimeType = "image/png"): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Converts any browser-decodable image Blob to image/png (required by ClipboardItem
 * across Chromium and Firefox) and writes it to the system clipboard.
 */
export async function copyImageBlobToClipboard(blob: Blob): Promise<void> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new Error("Image clipboard copy is not supported in this browser.");
  }

  let pngBlob = blob;
  if (blob.type !== "image/png") {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Could not decode image for PNG conversion."));
        el.src = objectUrl;
      });
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D context unavailable.");
      ctx.drawImage(img, 0, 0);
      pngBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => (result ? resolve(result) : reject(new Error("PNG encoding failed."))),
          "image/png"
        );
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
}

/**
 * Fetches basic file metadata (used to resolve `drive*` attachment IDs into real filenames).
 */
export async function fetchDriveFileMetadata(
  account: DriveAccount,
  fileId: string
): Promise<{ name?: string; mimeType?: string; sizeBytes?: number } | null> {
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size&supportsAllDrives=true`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${account.accessToken}` },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { name?: string; mimeType?: string; size?: string };
  return {
    name: data.name,
    mimeType: data.mimeType,
    sizeBytes: data.size ? parseInt(data.size, 10) : undefined,
  };
}