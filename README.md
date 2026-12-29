# Leditor

A cross-platform desktop editor for writing books, with an integrated AI assistant.
Built with Electron, React, TypeScript and TipTap.

Leditor keeps your whole book in one place: parts, chapters, notes and synopses,
the cast, and a canvas to plan the story on. An AI assistant can discuss your story
with you, proofread your prose and collect the characters from your chapters. It
works with any AI provider you choose, including fully local ones, and everything
else works without AI at all.

![Leditor in 40 seconds: import, chapters side by side, the canvas, contradictions, the card board and export](docs/images/demo-film.webp)

**[Try it in the browser](https://yelem.github.io/Leditor/)** or **[download Leditor for Windows, macOS or Linux](../../releases/latest)**. Watch the full video with sound (75 seconds):

https://github.com/user-attachments/assets/bb0475ee-73c6-4a1d-afc3-70a8587cfb85

<sub>Music: "Porch Swing Days - slower" by Kevin MacLeod ([incompetech.com](https://incompetech.com)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Shortened, with sound effects added.</sub>

![Leditor: a chapter open in the editor](docs/images/writing.png)

One click away from the text, the canvas of the same book:

![The canvas: characters, relations, a hand-drawn map and the chapters of Part One](docs/images/canvas-story-map.png)

## Features

### Writing
- **Project tree (binder)**: parts, chapters and scenes as folders and documents.
  Drag-and-drop reordering, moving several chapters at once, inline rename,
  duplicate, and a trash you can restore from, always at the bottom of the side.
- **Rich-text editor** (TipTap): headings, lists, task lists, quotes, code blocks,
  links, highlight, super/subscript, text alignment and scene breaks.
- **Chapters side by side**: drag a chapter from the tree onto the text and it opens
  next to the one you are writing, up to three at once. Close it like a tab
  (Ctrl+W), or drag its header to another place.
- **Zoom** with Ctrl and the mouse wheel. Every open chapter has its own size.
- **Smart typography** as you type: em dashes, ellipses, and «guillemets» or
  „German“ quotes (configurable). Bold and italic survive the replacement.
- **Typewriter mode** keeps the caret line centred. **Focus mode** hides
  everything but the text.
- **Find & replace** in a chapter (Ctrl+F), with a match counter and case
  sensitivity.
- **Search the whole project** (Ctrl+Shift+F): every match in every chapter, with
  context. Click a match to open it in place.
- **Per-chapter notes** in a side panel, with their own mini rich-text editor.
- **Combined view**: read the whole book, one folder or the chapters you pick as a
  single continuous page, with a map of the text beside it. Find & replace works in
  all of its chapters at once.
- **Copy into Word** keeps the look of the text: font, size, spacing and indents.
- Spell checking with the system dictionaries, and a user dictionary you can
  import and export.

![Two chapters side by side, each with its own zoom](docs/images/side-by-side.png)

### Planning & progress
- **Card board**: every chapter as an index card with its synopsis and word count.
  Drag cards to reorder chapters, and click a card to edit its synopsis.
- **Canvas**: a free-form canvas for every book, for characters, relations, maps
  and plot lines. See [The canvas](#the-canvas).
- **Story cards**: characters, places, things and events, with the fields you
  choose. See [Story cards](#story-cards).
- **Statistics**: words or characters per project, per chapter or for picked chapters, author's
  sheets, and estimated reading time. A daily writing history shows words added
  and removed, minutes spent writing, and your streak of writing days, as a chart
  or a table.

| Card board with synopses | Statistics and writing history |
| --- | --- |
| ![Card board](docs/images/card-board.png) | ![Statistics](docs/images/writing-statistics.png) |

### The canvas

The *Text* and *Canvas* tabs above the page (`Ctrl+Shift+M`) switch between the
chapter and the canvas of the book it belongs to. A book can have several canvases.

- **Put anything on it**: story cards, chapters, notes, text, shapes, frames,
  pictures and labelled arrows. Chapters are dragged in from the project tree.
  Double-click empty space to type.
- **Draw** with a pen, a pencil or a marker, with adjustable size, opacity and
  smoothing. Lines follow stylus pressure. Pick from ten colors that adapt to the
  theme, or mix any other.
- **Arrange**: put the selected things in a row, a column or a grid, align them, or
  let *Arrange by relations* move connected cards together.
- **Go to the text and back**: open a chapter from the canvas and return in one
  click. Everything on the canvas can be undone.

![Drawing a map on the canvas, dark theme, with the color picker open](docs/images/canvas-drawing.png)

A few ways to use it:

- **Who and why.** Put the characters on the canvas, draw arrows between them and
  write on each arrow what connects the two: *father*, *hides*, *saw it*.
- **Plot line.** Drag the chapters of a part into a frame and join them with arrows.
  Each one shows its synopsis. Add notes where something has to change.
- **Map.** Sketch the island, the house or the street, and keep it next to the
  people who live there.

### Story cards

A card describes a character, a place, a thing or an event. Choose which fields it
has, add your own, and give it a picture. Change a card in one place and it changes
on every canvas. Facts can carry quotes from the book, with the chapter they came
from.

![The Cards window: a character with quotes from the chapters](docs/images/story-cards.png)

The assistant can fill the cards from a finished draft. This is optional: cards work
just as well by hand.

1. Open **Cards → Collect…** and choose what to do: *Collect cards*, *Suggest
   relations* or *Find contradictions*.
2. Pick the chapters to read. The window shows how much text will be sent and in
   about how many requests.
3. Look through the results and keep what you need. If one person was found under
   two names, join them into one card.

The editor looks up every quote in the chapter itself, so a fact the model made up
does not pass as one from your book. Your own text in a card is never replaced.

| Collect the cast from the chapters | Find contradictions between chapters |
| --- | --- |
| ![Collected characters with quotes](docs/images/collect-cast.png) | ![Contradictions with both quotes](docs/images/find-contradictions.png) |

### Fast navigation
- **Command palette** (Ctrl+P): every action of the app, searchable, with its
  shortcut.
- **Go to chapter** (Ctrl+O): jump to any chapter by typing part of its title.
- **Keyboard shortcuts** for the frequent actions, listed in one place (Ctrl+/).
  Examples: next/previous chapter (Ctrl+PgDn/PgUp), new document (Ctrl+N), focus
  mode (Ctrl+Shift+D), card board (Ctrl+Shift+K).

![Command palette](docs/images/command-palette.png)

### AI assistant
- **Multiple provider profiles**: Anthropic (Claude), OpenAI/ChatGPT, DeepSeek,
  Gemini, or any OpenAI-compatible server. That includes local **LM Studio** and
  **Ollama**, which are free and fully offline. Switch models right from the chat
  box.
- **Use your ChatGPT plan** (Plus or Pro, preview): sign in with ChatGPT instead
  of entering an API key. See [Using your ChatGPT plan](#using-your-chatgpt-plan).
- **Effort: Fast / Balanced / Thorough**, picked next to the model in the chat
  box. It applies to chat, rewriting and proofreading. *Thorough* proofreads in
  smaller pieces and has the model double-check every edit before it is shown.
- **Chat about your book**: attach the current chapter, the canvas, story cards, and
  any other chapters or folders you pick (full text or short summaries), and give
  the assistant standing instructions. Each book in a project keeps its own
  instructions and its own conversation. A live indicator shows the context size.
- **Ask it to do things**, in plain words: fix the mistakes in the open chapter, make a
  line of dialogue sharper, prepare a card for a character, export the chapter. Edits
  appear as tracked suggestions in the text; for a file you pick the format and the
  folder in the chat. Works with every provider, local models included.
- **Collect the cast**, suggest relations and find contradictions: see
  [Story cards](#story-cards).
- **Check for errors**: select text, then right-click → *Check for errors*. The
  model returns a list of concrete edits, which appear as tracked suggestions in
  the text. Accept or reject them one by one or all at once. Nothing is applied
  silently.
- Streaming responses, cancellable requests, and generated chapter summaries.

![AI assistant: tracked suggestions and chat](docs/images/assistant-suggestions.png)

#### Using your ChatGPT plan

1. **Settings → Assistant → Add profile**, preset *ChatGPT — your plan (sign in)*.
2. Click **Continue with ChatGPT**. Your browser opens OpenAI's sign-in page.
   Sign in, name the app if asked, and allow it to use your ChatGPT plan.
   Leditor never sees your password.
3. Back in Leditor, click **Load models**, pick a model, optionally **Test**, and
   **Save**. The profile can now be chosen in the chat box like any other.

Good to know:
- Requests from this profile use your ChatGPT plan and may use available credits,
  according to your account settings. Review usage and limits in
  [ChatGPT settings → Usage](https://chatgpt.com/settings/usage). Leditor cannot
  see how much is left.
- When the limit is reached, Leditor says so and stops. It never switches to
  another provider or a paid API on its own.
- Signing in, testing and loading models send no text from your book. Chat sends
  only the context you tick; ChatGPT history and memory are not used.
- The sign-in is stored encrypted on this computer and survives restarts.
  **Sign out** ends the session here; to remove Leditor's access entirely,
  disconnect it in ChatGPT settings.
- This uses OpenAI's *Sign in with ChatGPT* plan-usage preview for open-source
  apps. Availability depends on your account, plan, workspace and region.

### Data safety
- Projects are plain folders (`*.bookproj`) with JSON files inside. There is no
  lock-in, and they are easy to sync or back up yourself.
- **Automatic backups**: on open, on close, on an interval, and as manual
  snapshots. Old copies rotate out by count. Restoring takes one click and first
  saves a protective snapshot of the current state.
- All file writes are atomic, and unsaved changes are flushed before the window
  closes.
- API keys and ChatGPT sign-in tokens are stored encrypted with the OS keychain
  (Electron `safeStorage`) and never reach the app's window: a key is sent only to
  its own provider.
- No telemetry and no analytics. Your text never leaves the machine, except in the
  AI requests you trigger yourself.
- The only other network traffic is the update check against GitHub Releases on
  startup. Updates download and install automatically (on macOS you drag the new
  version to Applications yourself), and Leditor shows a summary of what is new in
  each. Turn this off in
  **Settings → Updates**, and the app makes no requests of its own at all.

### Import, export & interface
- **Import a book** you already have: Word (.docx and the old .doc), OpenDocument,
  RTF, EPUB, FB2, plain text in any common encoding, Markdown and HTML. Leditor finds
  the parts and chapters, by headings or by lines like "Chapter 5", shows them before
  anything is added, and keeps formatting, footnotes and pictures. If every chapter is
  a file of its own, choose them all at once.

  ![Importing a Word file: the chapters found in it](docs/images/import-book.png)

- Export to **Word (.docx)**, **EPUB** and **FB2**: the whole project, a file per
  folder, a file per chapter, or the current chapter only.
- Control the look of the exported text: font, size, line spacing, paragraph
  spacing, justification, hyphenation, chapter title style, page size and margins.
  Save your settings as named presets.
- The export folder is remembered for each work, so separate books in one project
  can go to separate folders.
- Interface languages: English, Deutsch, Español, Français, Italiano, Polski,
  Português (Brasil), Русский, Українська, 日本語, 简体中文.
- Light and dark themes, with six accent colors.
- **No AI if you do not want it**: one switch, at the first start or later in
  **Settings → Appearance**, removes the assistant and all its buttons.

| Dark theme, language and accent color | Export to docx / EPUB / FB2 |
| --- | --- |
| ![Dark theme and appearance settings](docs/images/dark-theme.png) | ![Export dialog](docs/images/export-window.png) |

Autosave and automatic backups (on open/close, on an interval, and manually):

![Backup settings](docs/images/automatic-backups.png)

## Installation

Grab the installer from [Releases](../../releases): `setup.exe` for Windows, `.dmg`
for macOS (Intel and Apple Silicon), `.deb` or `.AppImage` for Linux (x64). Or build
from source (below).

**Linux.** On Ubuntu, Debian and Mint take the `.deb`; an update asks for your password.
Elsewhere take the `.AppImage`, make it executable and run it; it updates itself. To
save an API key or a ChatGPT sign-in, the assistant needs a system keyring (GNOME
Keyring or KWallet).

**First launch on macOS.** Leditor is not signed with an Apple Developer ID, so macOS
stops it once. Open *System Settings → Privacy & Security*, scroll down to the message
about Leditor and choose **Open Anyway** (on macOS 14 and older, right-click the app
and choose **Open**).

**After an update on macOS** the system treats the new version as a new app and may ask
again, once per version:

- for the password to the keychain, when you use the assistant: an API key or a ChatGPT
  sign-in saved by Leditor is encrypted with it. Choose **Always Allow**;
- for access to the folder or network drive your book is in.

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
npm run test:canvas # canvas and story cards
npm run test:tree # moving chapters in the project tree
npm run test:import # importing books in every format
npm run test:panes # chapters side by side, zoom, trash
npm run test:first # first start: language, with or without the assistant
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

Without a Mac: the *macOS build* workflow on GitHub Actions makes the same file
and tests the update with it.

### Linux

```bash
npm run dist:linux   # → dist/leditor-<version>-amd64.deb and -x86_64.AppImage
```

The *Linux build* workflow on GitHub Actions makes the same files, installs the package
and tries out the app.

### Icons

App icons are generated from code: `npm run icons` rebuilds
`resources/icon.{png,ico,icns}`.

## Tech stack

- [Electron](https://www.electronjs.org/) + [electron-vite](https://electron-vite.org/) + [electron-builder](https://www.electron.build/)
- [React](https://react.dev/) 18, TypeScript
- [TipTap](https://tiptap.dev/) 3 (ProseMirror) for the editor
- [docx](https://github.com/dolanmiu/docx) and [JSZip](https://stuk.github.io/jszip/) for import and export
- `@anthropic-ai/sdk` for Claude; plain `fetch` + SSE for OpenAI-compatible providers
  and the ChatGPT plan (Responses API); [jose](https://github.com/panva/jose) to
  verify ChatGPT sign-in tokens

The renderer runs sandboxed, with `contextIsolation` on and no Node integration,
under a strict Content-Security-Policy. All disk and network access goes through
typed IPC handled by the main process. The preload exposes one fixed set of
channels, never a generic `ipcRenderer`.

## Support

Leditor is free and has no ads. If it helps you write, you can
[support it on Donatello](https://donatello.to/yehor_lem).

## License

[MIT](LICENSE)
