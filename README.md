# Leditor

A cross-platform desktop editor for writing books, with an integrated AI assistant.
Built with Electron, React, TypeScript and TipTap.

Leditor keeps your whole book in one place: parts, chapters, notes and synopses.
An AI assistant can discuss your story with you and proofread your prose. It works
with any AI provider you choose, including fully local ones.

![Leditor — main window](docs/screenshots/main-window.png)

## Features

### Writing
- **Project tree (binder)**: parts, chapters and scenes as folders and documents.
  Drag-and-drop reordering, multi-select, inline rename, duplicate, and a trash you
  can restore from.
- **Rich-text editor** (TipTap): headings, lists, task lists, quotes, code blocks,
  links, highlight, super/subscript, text alignment and scene breaks.
- **Smart typography** as you type: em dashes, ellipses, and «guillemets» or
  „German“ quotes (configurable). Bold and italic survive the replacement.
- **Typewriter mode** keeps the caret line centred. **Focus mode** hides
  everything but the text.
- **Find & replace** in a chapter (Ctrl+F), with a match counter and case
  sensitivity.
- **Search the whole project** (Ctrl+Shift+F): every match in every chapter, with
  context. Click a match to open it in place.
- **Per-chapter notes** in a side panel, with their own mini rich-text editor.
- **Combined view**: read the whole book, or one folder, as a single continuous
  page.
- **Copy into Word** keeps the look of the text: font, size, spacing and indents.
- Spell checking with the system dictionaries, and a user dictionary you can
  import and export.

### Planning & progress
- **Card board**: every chapter as an index card with its synopsis and word count.
  Drag cards to reorder chapters, and click a card to edit its synopsis.
- **Statistics**: words and characters per project and per chapter, author's
  sheets, and estimated reading time. A daily writing history shows words added
  and removed, minutes spent writing, and your streak of writing days, as a chart
  or a table.

| Card board with synopses | Statistics and writing history |
| --- | --- |
| ![Card board](docs/screenshots/board.png) | ![Statistics](docs/screenshots/stats.png) |

### Fast navigation
- **Command palette** (Ctrl+P): every action of the app, searchable, with its
  shortcut.
- **Go to chapter** (Ctrl+O): jump to any chapter by typing part of its title.
- **Keyboard shortcuts** for the frequent actions, listed in one place (Ctrl+/).
  Examples: next/previous chapter (Ctrl+PgDn/PgUp), new document (Ctrl+N), focus
  mode (Ctrl+Shift+D), card board (Ctrl+Shift+K).

![Command palette](docs/screenshots/palette.png)

### AI assistant
- **Multiple provider profiles**: Anthropic (Claude), OpenAI/ChatGPT, DeepSeek,
  Gemini, or any OpenAI-compatible server. That includes local **LM Studio** and
  **Ollama**, which are free and fully offline. Switch models right from the chat
  box.
- **Chat about your book**: attach the current chapter and short summaries of the
  other chapters to the model context. A live indicator shows the context size.
- **Check for errors**: select text, then right-click → *Check for errors*. The
  model returns a list of concrete edits, which appear as tracked suggestions in
  the text. Accept or reject them one by one or all at once. Nothing is applied
  silently.
- Streaming responses, cancellable requests, and generated chapter summaries.

![AI assistant: tracked suggestions and chat](docs/screenshots/ai-assistant.png)

### Data safety
- Projects are plain folders (`*.bookproj`) with JSON files inside. There is no
  lock-in, and they are easy to sync or back up yourself.
- **Automatic backups**: on open, on close, on an interval, and as manual
  snapshots. Old copies rotate out by count. Restoring takes one click and first
  saves a protective snapshot of the current state.
- All file writes are atomic, and unsaved changes are flushed before the window
  closes.
- API keys are stored encrypted with the OS keychain (Electron `safeStorage`) and
  never leave the main process.
- No telemetry and no analytics. Your text never leaves the machine, except in the
  AI requests you trigger yourself.
- The only other network traffic is the update check against GitHub Releases on
  startup. Updates download and install automatically. Turn this off in
  **Settings → Updates**, and the app makes no requests of its own at all.

### Export & interface
- Export to **Word (.docx)**, **EPUB** and **FB2**: the whole project, a file per
  folder, a file per chapter, or the current chapter only.
- Control the look of the exported text: font, size, line spacing, paragraph
  spacing, justification, hyphenation, chapter title style, page size and margins.
  Save your settings as named presets.
- The export folder is remembered for each work, so separate books in one project
  can go to separate folders.
- Interface languages: **English, Українська, Русский**. Light and dark themes,
  with six accent colors.

| Dark theme, language and accent color | Export to docx / EPUB / FB2 |
| --- | --- |
| ![Dark theme and appearance settings](docs/screenshots/appearance-dark.png) | ![Export dialog](docs/screenshots/export-dialog.png) |

Autosave and automatic backups (on open/close, on an interval, and manually):

![Backup settings](docs/screenshots/saving-backups.png)

## Installation

Grab the installer from [Releases](../../releases), or build from source (below).

> **Note (Windows):** a Leditor project is a *folder* ending in `.bookproj`, so you
> cannot open it by double-clicking in Explorer. Open projects from inside the app,
> or drag the project folder onto the Leditor window.

## Building from source

Requirements: [Node.js](https://nodejs.org) 20.19+ or 22.12+ (the versions
electron-vite 5 needs).

```bash
npm install
npm run dev        # run in development mode
npm run typecheck  # type checking
npm run test:e2e   # end-to-end editor suite (see tests/editor-e2e/README.md)
npm run test:ui    # visual consistency audit of every dialog (see tests/ui-audit/README.md)
```

### Windows installer

```bash
npm run dist:win   # → dist/leditor-<version>-setup.exe (NSIS)
```

### macOS

Build on a Mac (cross-building a .dmg from Windows is not supported):

```bash
npm install
npm run dist:mac   # → dist/leditor-<version>.dmg (universal: Intel + Apple Silicon)
```

The build is unsigned, so on first launch right-click the app and choose
**Open** to get past Gatekeeper.

### Icons

App icons are generated from code: `npm run icons` rebuilds
`resources/icon.{png,ico,icns}`.

## Tech stack

- [Electron](https://www.electronjs.org/) + [electron-vite](https://electron-vite.org/) + [electron-builder](https://www.electron.build/)
- [React](https://react.dev/) 18, TypeScript
- [TipTap](https://tiptap.dev/) 3 (ProseMirror) for the editor
- [docx](https://github.com/dolanmiu/docx) and [JSZip](https://stuk.github.io/jszip/) for exports
- `@anthropic-ai/sdk` for Claude; plain `fetch` + SSE for OpenAI-compatible providers

The renderer runs sandboxed, with `contextIsolation` on and no Node integration,
under a strict Content-Security-Policy. All disk and network access goes through
typed IPC handled by the main process. The preload exposes one fixed set of
channels, never a generic `ipcRenderer`.

## License

[MIT](LICENSE)
