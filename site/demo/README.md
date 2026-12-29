# Browser demo

The real interface of Leditor and the real handlers of its main process, built
for a web page. `src/shims` stands in for Electron and for the few Node modules
the handlers use; files live in memory and are gone when the page is closed.

- `src/main.ts`: order of the start. `src/host.ts`: which handlers run, and the
  answers for what a page cannot do.
- `src/novel.json`: the book, as files of a project.
- The assistant is off and cannot be switched on: a demo must not ask for a key.
- `?lang=uk&theme=dark` chooses the language and the theme.

- What only a computer can do is marked `data-desktop` in the interface and is
  hidden here.
- In a sandboxed iframe it needs `allow-scripts allow-same-origin allow-downloads
  allow-modals allow-popups`.

`npm run demo:dev` to work on it, `npm run test:demo` to build and check it
(needs Chrome, or `DEMO_BROWSER=msedge`).

When main starts to use another function of `node:fs`, `node:crypto` or
`electron`, add it to the shim: `npm run typecheck:site` does not see that, the
build and the checks do.
