# UI audit

`npm run test:ui` builds the app, opens every dialog, popover and panel (in the
dark and the light theme, Russian UI: the longest strings) and checks what is
rendered for slips that are easy to miss by eye:

| Check | Finds |
|---|---|
| `row-heights`, `row-font-sizes` | Buttons, selects, inputs and steppers side by side in one row that differ in height or text size (e.g. "Close" and "Export" in a footer). |
| `stray-separator` | A list's row separator (a neutral top/bottom border) leaking onto the parts of a single row. |
| `overlap` | Text, controls and icons on the same layer running into each other (menus and popovers float on purpose and are skipped). |
| `list` | Every select is opened: its list is drawn by the page, inside the window, in the look of the menus, and Escape closes it alone. |
| `toggle` | Every button with `aria-expanded` is pressed twice: it opens, then closes. A menu that closes on any press outside, its own button included, opens again. |
| `text-cut`, `select-cut` | Text clipped without an ellipsis; a select too narrow for its value. |
| `word-cut` | The app's own words (any text of the dictionary) ending in an ellipsis: a translation longer than its place. |
| `wrapped` | Button or tab labels breaking onto a second line. |
| `radius` | Corner radii off the scale (4/6/8/12 px, or fully round). |
| `clipped` | Text sliced off by an ancestor that hides its overflow (not a scrolling area). |
| `contrast` | Text under 3:1 against what is behind it. (`contrast-aa`, a warning: under the WCAG AA level, 4.5:1 or 3:1 for large text.) |
| `row-icons` | Icon buttons side by side with icons of different sizes. (`icon-size`, a warning: an icon off the 10/12/14/16/18/20/24 scale.) |
| `offscreen` | Controls cut by the window's edge. |
| `focus-ring`, `focus-escape` | In dialogs, walked with Tab: a stop with no visible focus mark; Tab leaving the dialog. |
| `variant-drift` | One kind of button (same class list) looking different in two places. |
| `console-error` | Errors in the console (exceptions, failed loads, CSP blocks) while a state is open. |

Everything runs in both themes at 1280×800, and once more (dark) in a small
1000×680 window (`UI_NARROW=0` skips that). Warnings are listed but do not
fail the run.

`npm run test:css` (part of `npm run test:ui`, no build needed) checks the
CSS source itself: colors only through theme variables, font sizes on the
type scale, z-index on the stacking layers, radii through the radius
variables. A deliberate exception: `/* lint-allow: <rule> — why */` on the line.

Screenshots of every state, and `findings.json`, go to
`<tmp>/leditor-ui-audit/`. The exit code is 1 when anything is found.

- Only some states: `node tests/ui-audit/audit.mjs "export|settings"` (after `npm run build`).
- One theme: `UI_THEMES=dark`.
- Another interface language: `UI_LANG=de` (any of `src/shared/i18n`).
- Intentional exceptions go in `ALLOW` in `audit.mjs`; keep it short.
- To check that a check still works, reintroduce a slip:
  `AUDIT_INJECT_CSS=".export__footer .btn:first-child { height: 28px }"`.
