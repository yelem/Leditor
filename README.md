# Leditor

A free program for writing books. Chapters, notes, characters and the plan of the story
stay together in one window and on your own computer. For Windows, macOS and Linux.

![Leditor in 40 seconds: import, chapters side by side, the canvas, contradictions, the card board and export](docs/images/demo-film.webp)

**[Try it in the browser](https://leditor.app/)** or **[download Leditor for Windows, macOS or Linux](../../releases/latest)**. Watch the full video with sound (75 seconds):

https://github.com/user-attachments/assets/bb0475ee-73c6-4a1d-afc3-70a8587cfb85

<sub>Music: "Porch Swing Days - slower" by Kevin MacLeod ([incompetech.com](https://incompetech.com)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Shortened, with sound effects added.</sub>

![A chapter open in the editor](docs/images/writing-a-chapter.png)

## What is in it

### Writing

- **Parts, chapters and scenes** in a tree you rearrange by dragging. What you delete goes
  to a trash you can restore from.
- **A page made for prose**: first line indents, scene breaks, dialogue dashes, and
  quotation marks by the rules of your language. Typewriter mode, focus mode, page view.
- **Chapters side by side**, up to three, each with its own zoom.
- **Notes for every chapter** in a panel beside it.
- **Search and replace** in a chapter, or across the whole project.
- **The whole book on one page**, or only the parts you pick, to read it through.
- **Spelling** in the languages you choose, with your own dictionary.
- **Statistics**: words, manuscript pages, a writing history and your streak of days.

![Two chapters side by side](docs/images/two-chapters.png)

### Planning

- **The canvas**: an endless sheet for every book. Characters joined with arrows, chapters
  in the order of the plot, a map drawn by hand.
- **Story cards** for people, places, things and events. Change a card once, and it
  changes on every canvas.
- **The card board**: every chapter as a card with its synopsis. Move a card and the
  chapter moves with it.

![The canvas: characters, relations, a hand-drawn map and the chapters of Part One](docs/images/story-map.png)

| Story cards | Card board |
| --- | --- |
| ![A character card with quotes from the chapters](docs/images/character-card.png) | ![Card board with a synopsis of every chapter](docs/images/board-of-chapters.png) |

### In and out

- **Import** Word (.docx and the old .doc), OpenDocument, RTF, EPUB, FB2, Markdown, HTML
  and plain text. Leditor finds the chapters and shows them before anything is added.
- **Export** to Word, EPUB and FB2: the whole project, each part, or single chapters, with
  the font, spacing and margins you set.

| Import | Export |
| --- | --- |
| ![Importing a Word file: the chapters found in it](docs/images/import-from-word.png) | ![Export window](docs/images/export-to-word.png) |

### Also

| Statistics and writing history | Drawing on the canvas, dark theme |
| --- | --- |
| ![Statistics](docs/images/statistics.png) | ![Drawing a map on the canvas](docs/images/drawing-a-map.png) |

- Light and dark themes, six accent colors, a command palette (Ctrl+P).
- 11 languages: English, Deutsch, Español, Français, Italiano, Polski, Português (Brasil),
  Русский, Українська, 日本語, 简体中文.

## Your text is safe

- A project is an ordinary folder with JSON files, so you can copy it and read it without
  Leditor.
- Text saves a moment after you stop typing. If the disk refuses, Leditor says so, keeps
  trying and does not let the window close without asking.
- **Backups** are made when you open and close a project and while you work, only when
  something changed. All copies of the last day are kept, then one a day for a month and
  one a week for a year. Copies you make yourself are never removed. A second set lives
  outside the project folder, in case the folder itself is lost.
- Bring back the whole project or one chapter. Before that the current state is copied too.
- A damaged chapter is shown as damaged and left as it is, never opened as an empty page.
  A chapter another program has changed is copied to the backups before it is saved over.

## Your text is private

There is no account, no telemetry and no analytics. The app goes to the internet for:

- **updates**: it asks GitHub about a new version when it starts. Turn it off in
  **Settings, Updates**;
- **spelling dictionaries**, on Windows and Linux: each is downloaded once from Google's
  servers when its language is added. Remove the languages in **Settings, Spelling** and
  nothing is downloaded;
- **the assistant**, if you turned it on: only what you send, only to the provider you chose.

More on the [privacy page](https://leditor.app/privacy.html).

## The assistant, if you want one

You are asked at the first start. Say no, and there is no trace of it in the app: every
feature above works without it.

It helps and does not write in your place. It corrects mistakes and clumsy phrases, and
declines to rewrite your text even when asked to.

With it you can discuss the story, have mistakes found and shown as suggestions to accept
or reject, and collect the characters from a finished draft, each fact with a quote from
the chapter. It works with models that run on your own computer (LM Studio, Ollama), and
with Claude, ChatGPT, Gemini and DeepSeek. [How to set it up](docs/assistant.md).

## Is it for you?

Leditor is young, and there are other good programs:

- **Scrivener** is paid and has far more settings for assembling the final book. It has no
  Linux version.
- **novelWriter** keeps chapters as plain text files with markup, which suits those who
  keep a book in Git.
- **Google Docs** or **Word** are better when an editor or a co-author works in the same text.

Leditor is for one person writing a long story who wants the text and the plan in one
place. There is no phone version and no working together.

## Installing

Take the file for your system from [Releases](../../releases/latest).

**Windows**: `setup.exe`. The program has no paid signature, so Windows may say it
protected your PC. Click **More info**, then **Run anyway**. A project is a folder ending in
`.bookproj`: open it from inside the app or drag it onto the window.

**Linux**: the `.deb` on Ubuntu, Debian and Mint. Elsewhere take the `.AppImage` and make it
executable. To save an API key the assistant needs a system keyring (GNOME Keyring or KWallet).

**First launch on macOS.** Leditor is not signed with an Apple Developer ID, so macOS
stops it once. Open *System Settings, Privacy & Security*, scroll down to the message
about Leditor and choose **Open Anyway** (on macOS 14 and older, right-click the app
and choose **Open**).

**After an update on macOS** the system treats the new version as a new app and may ask
again, once per version:

- for the password to the keychain, when you use the assistant: an API key or a ChatGPT
  sign-in saved by Leditor is encrypted with it. Choose **Always Allow**;
- for access to the folder or network drive your book is in.

To build it yourself, see [docs/building.md](docs/building.md).

## How it is made

One person decides what Leditor does and how it looks, and tries every version. The code is
written together with Claude, an AI model, which is why its name is on many commits. Each
change goes through several hundred automatic checks: a [suite of its own](tests/ui-behavior/README.md)
damages files, takes the disk away and closes the window in the middle of saving, to make
sure no text is lost.

Found a mistake? [Tell me](../../issues/new/choose). Want to help? See
[CONTRIBUTING.md](CONTRIBUTING.md).

## Support

Leditor is free and has no ads. If it helps you write, you can
[support it on Donatello](https://donatello.to/yehor_lem).

## License

[MIT](LICENSE). The work of others inside it is listed in
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
