# UI audit

`npm run test:ui` builds the app, opens every dialog, popover and panel (in the
dark and the light theme, Russian UI: the longest strings) and checks what is
rendered for slips that are easy to miss by eye:

| Check | Finds |
|---|---|
| `row-heights`, `row-font-sizes` | Buttons, selects, inputs and steppers side by side in one row that differ in height or text size (e.g. "Close" and "Export" in a footer). |
| `stray-separator` | A list's row separator (a neutral top/bottom border) leaking onto the parts of a single row. |
| `overlap` | Text, controls and icons on the same layer running into each other (menus and popovers float on purpose and are skipped). |
| `text-cut`, `select-cut` | Text clipped without an ellipsis; a select too narrow for its value. |
| `wrapped` | Button or tab labels breaking onto a second line. |
| `radius` | Corner radii off the scale (4/6/8/12 px, or fully round). |

Screenshots of every state, and `findings.json`, go to
`<tmp>/leditor-ui-audit/`. The exit code is 1 when anything is found.

- Only some states: `node tests/ui-audit/audit.mjs "export|settings"` (after `npm run build`).
- One theme: `UI_THEMES=dark`.
- Intentional exceptions go in `ALLOW` in `audit.mjs`; keep it short.
- To check that a check still works, reintroduce a slip:
  `AUDIT_INJECT_CSS=".export__footer .btn:first-child { height: 28px }"`.
