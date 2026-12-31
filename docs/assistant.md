# The assistant

The assistant is optional. You are asked about it at the first start, and one switch in
**Settings, Appearance** removes it with all its buttons.

## Connecting a model

Open **Settings, Assistant, Add profile** and choose who answers:

- **On your own computer, free and offline**: LM Studio or Ollama.
- **With an API key**: Anthropic (Claude), OpenAI, DeepSeek, Gemini, or any server that
  speaks the OpenAI protocol.
- **With your ChatGPT plan**: see below.

You can keep several profiles and switch between them in the chat box. *Fast*, *Balanced*
and *Thorough* next to the model set how long it thinks. *Thorough* proofreads in smaller
pieces and checks every edit twice.

## What it does

- **Answers questions about the book.** It sees the open chapter and whatever else you
  tick: the canvas, story cards, other chapters in full or as short summaries. The panel
  shows how much text that is. Each book keeps its own conversation and instructions.
- **Corrects when asked.** "Fix the mistakes", "this phrase is clumsy". Corrections appear
  in the text as suggestions. You accept or reject each one, and nothing is applied silently.
- **Takes out extra spaces.** Double ones, at the end of a paragraph, before a comma. The app
  finds them itself, so none are missed, and shows them as suggested edits. A proofreading
  finds them too, along with a space missing after a comma or a full stop.
- **Does not rewrite.** The style is yours. Asked to rewrite a passage, the assistant
  declines and tells you in words what could be better. The app also drops a suggestion
  that replaces too many words. This cannot be switched off.
- **Checks a selection.** Select text, right-click, **Check for errors**.
- **Prepares cards and files.** A card for a character, or an export: you choose the
  format and the folder in the chat.

![Suggested edits in a chapter, the chat beside it](images/suggested-edits.png)

## Collecting the cast from a draft

1. Open **Cards, Collect…** and choose what to do: *Collect cards*, *Suggest
   relations* or *Find contradictions*.
2. Pick the chapters to read. The window shows how much text will be sent and in
   about how many requests.
3. Look through the results and keep what you need. If one person was found under
   two names, join them into one card.

The editor looks up every quote in the chapter itself, so a fact the model made up
does not pass as one from your book. Your own text in a card is never replaced.

The editor looks up every quote in the chapter itself, so a fact the model made up does
not pass as one from your book. Your own text in a card is never replaced.

| Characters with quotes | Contradictions between chapters |
| --- | --- |
| ![Collected characters with quotes](images/collected-cards.png) | ![Contradictions with both quotes](images/contradictions.png) |

## Using your ChatGPT plan

1. **Settings, Assistant, Add profile**, preset *ChatGPT — your plan (sign in)*.
2. Click **Continue with ChatGPT**. Your browser opens OpenAI's sign-in page.
   Sign in, name the app if asked, and allow it to use your ChatGPT plan.
   Leditor never sees your password.
3. Back in Leditor, click **Load models**, pick a model, optionally **Test**, and
   **Save**. The profile can now be chosen in the chat box like any other.

Good to know:
- Requests from this profile use your ChatGPT plan and may use available credits,
  according to your account settings. Review usage and limits in
  [ChatGPT settings, Usage](https://chatgpt.com/settings/usage). Leditor cannot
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

## What leaves your computer

Only the requests you make yourself, sent straight to the provider you chose: your
question and the text you ticked. API keys and sign-ins are encrypted with the keychain
of the system. A link in a reply shows its address before it opens, and pictures in
replies are not loaded.
