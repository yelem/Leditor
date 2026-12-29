# UI behavior checks

`npm run test:behavior` builds the app and checks how the editor *feels* —
things a screenshot cannot show. Each case asserts; the exit code is 1 when
any fails. Every case runs in three layouts: plain, page view, typewriter mode.

| Cases | Checks |
|---|---|
| `drag-*-desk`, `drag-over-*-panel`, `drag-out-of-window-left` | A mouse selection dragged off the side of the page (the desk, the side panels, outside the window) keeps following the pointer's line. |
| `drag-hold-above/below`, `drag-out-bottom-left` | Holding the pointer above/below the text scrolls and extends the selection. |
| `shift-arrows-by-lines` | Shift+↓ and Shift+End grow the selection by lines from many starting points (in page view also across page gaps). |
| `arrows-across-page-gap` | Page view: ↓ from a page's last line lands on the next page's first line; ↑ comes back to the same place. |
| `return-<selection>-<switch>-via-<chapter>` | A chapter left and reopened (by the tree, the Ctrl+O palette, Ctrl+PgDn) comes back with the same selection and scroll offset, without the view moving while it loads, and with the selection visible (greyed out while the focus is elsewhere). |
| `return-then-shift-click` | After coming back, Shift+click extends from the remembered caret and the view does not jump. |

Usage (after `npm run build`):

- `node tests/ui-behavior/behavior.mjs` — everything;
- `node tests/ui-behavior/behavior.mjs "drag|return-mouse"` — cases whose `layout/name` matches;
- `UI_MODES=pages node tests/ui-behavior/behavior.mjs` — one layout.

Results and screenshots of the "coming back" states go to
`<tmp>/leditor-ui-behavior/`.

The test window takes real focus: don't click into it while it runs (cases
check where the keyboard focus is).

# Nothing written may get lost

`npm run test:safety` (`safety.mjs`): every case starts a program of its own and makes
something go wrong. Chapters, notes and the project file are damaged, missing or from the
future; the disk refuses to write; the window is closed, the project left or another chapter
opened in the middle of it; another program changes an open chapter; a copy is restored whole
or for one chapter; a project with a damaged main file is recovered.

# Canvas checks

`npm run test:canvas` (`canvas.mjs`) drives the canvas and the story cards of the
built app: drawing, erasing, undo, text, arrows, copying, going to a chapter and
back, cards, and collecting them with a fake model server on localhost.

# Project tree checks

`npm run test:tree` (`tree.mjs`) works in the contents of a long book: dragging one
row or several, scrolling near the edges under a drag, closed folders opening under
it, "Move to…", and dropping several chapters onto the canvas.

# Importing books

`node tests/ui-behavior/import.mjs` (after `npm run build`): the import dialog and what ends up
in the project. `tests/import-fixtures/word.*` is one document saved by Microsoft Word
in five formats, `calibre.*` the same converted by Calibre; the app's own exports are
imported back and compared. Finding chapters and encodings has unit tests
(`tests/ai-unit/import.test.ts`).

# Chapters side by side

`npm run test:panes` (`panes.mjs`): chapters dropped onto the text and closed, edits
of each saved apart, zoom with the wheel and the keys, the page view and pictures
under zoom, the trash at the bottom of the side, the "what is new" dialogs.
Pictures of each step go to `<tmp>/leditor-ui-panes/`.

`npm run test:first` (`first-start.mjs`): the questions of the first start in every
language, asked once; the app without the assistant (no word of it in the window,
the palette, the dialogs, the canvas and its menus) and with it again; the support
links. Pictures go to `<tmp>/leditor-ui-first-start/`.
