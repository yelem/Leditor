# Helping with Leditor

**A mistake in the program.** [Open an issue](https://github.com/yelem/Leditor/issues/new/choose)
and say what you did, what you expected and what happened. Do not attach your manuscript: a
few made-up lines that show the same are better.

**A mistake in a translation.** The texts are in `src/shared/i18n`, one file per language
(English, Ukrainian and Russian are together in `index.ts`). A corrected line is a welcome
pull request, and so is an issue with the better wording.

**An idea.** Open an issue before writing code, so the work is not wasted if it does not fit.

**Code.**

1. `npm install`, then `npm run dev`. See [docs/building.md](docs/building.md).
2. Keep a change to one thing. Text shown to people goes through `t('…')` in all 11 languages;
   say so if you are unsure of some.
3. `npm test` has to pass. If you touched saving, files or backups, run `npm run test:safety`
   too; for the look of a dialog, `npm run test:ui`.

Code written with an AI is fine if you have read it, tried it and can explain it.

By sending a change you agree that it is published under the [MIT licence](LICENSE).
