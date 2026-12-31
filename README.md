# AI Studio Chat Exporter

Local, 100% client-side extractor, turn pruner, Google Drive importer, and export compiler for **Google AI Studio** and **Gemini API** conversation exports. Runs entirely in the browser with no backend server—all parsing, redaction, and bundling happen locally.

## Features

- **Schema-aware parsing:** Supports AI Studio `chunkedPrompt.chunks` exports (including extensionless files) and Gemini API `contents[]` payloads, with UTF-8 BOM stripping and string-safe JSONC fallback.
- **Logical turn grouping:** Merges contiguous same-role chunks into real `user` / `model` dialogue turns and pairs `executableCode` blocks directly with their `codeExecutionResult` output.
- **Full media & attachment preservation:** Handles `driveDocument`, `driveImage`, `driveVideo`, `driveAudio`, `inlineImage`, `fileData`, `inlineData`, `functionCall`/`functionResponse`, `runSettings`, timestamps, and grounding citations with zero silent drops.
- **Multi-account Google Drive importer (BYO OAuth Client ID):**
  - Connect multiple Google accounts with read-only scope (`drive.readonly`); access tokens stay strictly in browser memory.
  - Paginated (`nextPageToken`) listing across each account's `Google AI Studio` folder or entire Drive.
  - MIME-first filtering (`Chats`, `Text / Pastes`, `Images`, `All Files`) separates extensionless prompt chats from extensionless text pastes and uploaded images.
  - Zero-cost affiliate linking auto-resolves `drive*` attachment IDs to their real filenames, MIME types, and file sizes from the shared in-memory index.
- **RAM-lean media & copy tools:**
  - Lazy on-demand image previews with automatic `URL.revokeObjectURL` cleanup.
  - One-click **Copy PNG** (with canvas PNG conversion for cross-browser clipboard compatibility) and a sequential **Copy Image `1/N`** queue for multi-image pasting without caching blobs in RAM.
  - Opt-in **Inline Text** for `text/*` / JSON Drive attachments (warns > 20 KB, capped at 500 KB).
- **Portable per-chat ZIP bundling:**
  - Separate toggles for **Image Refs**, **File / Paste Refs**, **Bundle Images in ZIP**, and **Bundle Files / Pastes in ZIP**.
  - Chats with bundled assets export into their own subfolder (`<Chat Title>/<Chat Title>.md` + `<Chat Title>/assets/t13_1_image.png`) with chronological, collision-safe filenames and rewritten relative `./assets/...` links for Obsidian / VS Code / GitHub.
  - Deduplicates repeated Drive `fileId`s, fetches sequentially, skips assets > 15 MB, and stores already-compressed media uncompressed (`level: 0`).
- **Off-main-thread ingestion:** Unzips bulk `.zip` archives and parses large JSON files inside a Web Worker with duplicate detection and consistent skip warnings.
- **Multiple export targets:**
  - **Markdown (`.md`)** — decoupled YAML frontmatter, collapsible `<details>` thoughts, lowercase language tags, and automatic strict $N+1$ backtick fencing.
  - **XML (`.xml`)** — root `<conversation>` wrapper with entity escaping or `CDATA` mode and explicit `<thought>` / `<code_execution>` / `<attachment>` tags.
  - **Plain Text (`.txt`)** — clean transcript formatting.
  - **Clean JSON (`.json`)** — stripped of duplicate `parts[]` arrays and `thoughtSignature` blobs.
- **Interactive inspector & privacy tools:** Search/filter turns, per-block edit/reset/exclude/strip-output toggles, bulk thought hiding, exclude-before-turn-N, single-step Undo, honest content-vs-raw token metrics, and secret redaction (API keys, private keys, JWTs, Bearer tokens, emails).

## Target Presets

| Preset | Format | Thoughts | Code Execution | Frontmatter |
| :--- | :--- | :--- | :--- | :--- |
| `obsidian` | Markdown (`.md`) | Collapsible `<details>` | Keep code & output | On |
| `llm-context` | XML (`.xml`) | Omit | Keep code, strip output | Off |
| `clean-prose` | Markdown (`.md`) | Omit | Keep code, strip output | Off |
| `raw` | Plain Text (`.txt`) | Inline | Keep code & output | Off |

## Google Drive Setup (Optional)

1. In Google Cloud Console, enable the **Google Drive API**.
2. Under **Google Auth Platform → Audience** (or **OAuth consent screen**), choose **External**, keep status as **Testing**, and add your Google email(s) under **Test users** (no verification needed).
3. Create an **OAuth Client ID → Web application** and add your origin(s) under **Authorized JavaScript origins** (origin only, no path or trailing slash):
   - `http://localhost:5173`
   - `https://<your-username>.github.io`
4. Open the **Drive** modal in the app, paste the Client ID, click **Save ID**, and connect your account(s).

## Local Development

```bash
npm install
npm run dev
```

Build and type-check:

```bash
npm run build
npm run preview
```

## Architecture

```text
src/
├── core/
│   ├── types.ts              # Grouped Message/ContentBlock AST, ExportConfig & media predicates
│   ├── filenames.ts          # Safe filename sanitization & ZIP deduplication
│   ├── googleDrive.ts        # GIS loader, Drive v3 API, MIME classifier, PNG clipboard helper
│   ├── tokenizer.ts          # Official token totals + content/raw estimators
│   ├── storage.ts            # Per-document IndexedDB storage (debounced)
│   ├── fileProcessor.ts      # Worker launcher with main-thread fallback
│   ├── parsers/              # AI Studio chunked & Gemini contents[] parsers
│   └── compiler/             # Redactor, N+1 fencer, and format renderers
├── workers/ingest.worker.ts  # Off-thread ZIP & JSON ingestion
├── store/                    # Decoupled document, settings & ephemeral Drive stores
└── components/               # Tabs, Drive modal, inspector cards/blocks, preview, sidebar
```