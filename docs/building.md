# Building from source

Requirements: [Node.js](https://nodejs.org) 20.19+ or 22.12+ (the versions
electron-vite 5 needs).

```bash
npm install
npm run dev        # run in development mode
npm test           # types, the linter and the tests that need no window
```

The rest drives the built app and opens its window:

```bash
npm run test:safety   # damaged files, a disk that refuses, closing in the middle of it
npm run test:behavior # selection, scrolling, typing
npm run test:e2e      # what the editor saves, copies and exports (tests/editor-e2e/README.md)
npm run test:ui       # every dialog, in both themes (tests/ui-audit/README.md)
npm run test:canvas   # the canvas and story cards
npm run test:tree     # moving chapters in the project tree
npm run test:import   # books in every format
npm run test:panes    # chapters side by side, zoom, trash
npm run test:first    # the first start
```

## Windows installer

```bash
npm run dist:win   # makes dist/leditor-<version>-setup.exe (NSIS)
```

## macOS

Build on a Mac (cross-building a .dmg from Windows is not supported):

```bash
npm install
npm run dist:mac   # makes dist/leditor-<version>.dmg (universal: Intel + Apple Silicon)
```

Without a Mac: the *macOS build* workflow on GitHub Actions makes the same file
and tests the update with it.

## Linux

```bash
npm run dist:linux   # makes dist/leditor-<version>-amd64.deb and -x86_64.AppImage
```

The *Linux build* workflow on GitHub Actions makes the same files, installs the package
and tries out the app.

## Icons

App icons are generated from code: `npm run icons` rebuilds
`resources/icon.{png,ico,icns}`.

## Notices

`npm run notices` writes `THIRD-PARTY-NOTICES.txt` again. Run it when the dependencies change:
`npm test` fails while the file is out of date.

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
