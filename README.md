# Leditor

A free program for writing books: chapters, notes, characters and the plan of the story
in one window, on your own computer.

![Leditor in 40 seconds: import, chapters side by side, the canvas, contradictions, the card board and export](docs/images/film-1-0-52.webp)

**[Try it in the browser](https://leditor.app/)** or **[download Leditor for Windows, macOS or Linux](../../releases/latest)**. With sound, 75 seconds:

https://github.com/user-attachments/assets/644d3e96-d4d0-49a0-b38b-57df617a045c

<sub>Music: "Porch Swing Days - slower" by Kevin MacLeod ([incompetech.com](https://incompetech.com)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Shortened, with sound effects added.</sub>

![A chapter open in the editor](docs/images/writing-a-chapter.png)

## Writing

- **Parts, chapters and scenes** in a tree you rearrange by dragging, with a trash.
- **A page made for prose**: first line indents, scene breaks, dialogue dashes, and
  quotation marks by the rules of your language. Typewriter mode, focus mode, page view.
- **Chapters side by side**, up to three, each with its own zoom.
- **Notes** beside every chapter.
- **Search and replace** in a chapter, or across the whole project.
- **The whole book on one page**, or only the parts you pick.
- **Spelling** in the languages you choose, with your own dictionary.
- **Statistics**: words, manuscript pages, writing history.

![Two chapters side by side](docs/images/two-chapters.png)

## Planning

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

## In and out

- **Import** Word (.docx, .doc), OpenDocument, RTF, EPUB, FB2, Markdown, HTML and plain
  text. Leditor finds the chapters and shows them before anything is added.
- **Export** to Word, EPUB and FB2: the whole project, each part, or single chapters.

| Import | Export |
| --- | --- |
| ![Importing a Word file: the chapters found in it](docs/images/import-from-word.png) | ![Export window](docs/images/export-to-word.png) |

| Statistics | Drawing on the canvas |
| --- | --- |
| ![Statistics](docs/images/statistics.png) | ![Drawing a map on the canvas](docs/images/drawing-a-map.png) |

In English, Deutsch, Español, Français, Italiano, Polski, Português (Brasil), Русский,
Українська, 日本語 and 简体中文.

## Your text

- A project is a folder with JSON files. You can copy it and read it without Leditor.
- Text is saved as you type. If the disk refuses, Leditor says so and keeps trying.
- **Backups** are made when you open and close a project and while you work: all of the last
  day, then one a day for a month and one a week for a year. A second set is kept outside
  the project folder. You can bring back the whole project or one chapter.
- No account, no telemetry. The app goes online only for updates, spelling dictionaries and
  the assistant. More on the [privacy page](https://leditor.app/privacy.html).

## The assistant

Optional: you are asked at the first start, and without it nothing of it is shown.

It discusses the story, finds mistakes and shows them as suggestions to accept or reject,
and collects the characters from a draft, each fact with a quote. It does not rewrite your
text. It works with models on your own computer (LM Studio, Ollama) and with Claude, ChatGPT,
Gemini and DeepSeek. [How to set it up](docs/assistant.md).

## Installing

Take the file from [Releases](../../releases/latest).

**Windows 10 and newer**: `setup.exe`. The program is not signed, so Windows may stop it:
click **More info**, then **Run anyway**.

**macOS 13 and newer**: `.dmg`. The program is not signed, so macOS stops it once. Open
*System Settings, Privacy & Security*, scroll down to the message about Leditor and choose
**Open Anyway** (on macOS 14 and older, right-click the app and choose **Open**). After an
update macOS may ask again for access to the folder of your book, and to the keychain if you
use the assistant: choose **Always Allow**.

**Linux, 64-bit**: `.deb` for Ubuntu, Debian and Mint, `.AppImage` for the rest; make it
executable. The assistant needs a system keyring (GNOME Keyring or KWallet) to remember an
API key.

There is no phone version and no working together on one text.

To build it yourself, see [docs/building.md](docs/building.md).

## Mistakes, ideas, support

About a mistake or an idea, [open an issue](../../issues/new/choose) or write to
[yehor.lem@proton.me](mailto:yehor.lem@proton.me). To help with the code or a translation, see
[CONTRIBUTING.md](CONTRIBUTING.md). Leditor is free and has no ads; you can
[support it on Donatello](https://donatello.to/yehor_lem).

[MIT license](LICENSE). The work of others inside it: [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
