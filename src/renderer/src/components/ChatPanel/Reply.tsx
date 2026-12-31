import { type ReactNode, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ReactMarkdown, { type Components, type Options } from 'react-markdown'
import type { Processor } from 'unified'
import { gfmTable } from 'micromark-extension-gfm-table'
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table'
import { ConfirmDialog } from '@renderer/components/common/ConfirmDialog'
import { useT } from '@renderer/lib/i18n'
import { advance, closeMarks, splitBlocks, wholeWords } from './reply-text'

/** The last words are still appearing when the reply is whole (chat-panel.css). */
const FADE_MS = 350

const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * A reply as written out so far. A model sends its text in pieces of any size,
 * now and then; here it comes at an even pace. One that was there before (an
 * older message, or the panel was opened anew) is shown at once.
 */
function useWritten(content: string, streaming: boolean): { text: string; writing: boolean } {
  const [shown, setShown] = useState(content.length)
  const [fading, setFading] = useState(false)
  const before = useRef(content)
  const position = useRef(content.length)
  /** Time of the last step; null when it stands still. */
  const last = useRef<number | null>(null)

  // Not a longer text but another one: an error in the reply's place.
  if (before.current !== content) {
    if (!content.startsWith(before.current)) position.current = content.length
    before.current = content
  }
  const written = position.current >= content.length

  useEffect(() => {
    if (position.current >= content.length) return
    if (calm()) {
      position.current = content.length
      setShown(content.length)
      return
    }
    setFading(true)
    let frame = requestAnimationFrame(function step(now: number) {
      // The window was hidden for a while: not all at once then.
      const dt = last.current === null ? 1 / 60 : Math.min(0.1, Math.max(0, now - last.current) / 1000)
      position.current = advance(position.current, content.length, dt, !streaming)
      setShown(position.current)
      const more = position.current < content.length
      last.current = more ? now : null
      if (more) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [content, streaming])

  useEffect(() => {
    if (streaming || !written || !fading) return
    const timer = window.setTimeout(() => setFading(false), FADE_MS)
    return () => window.clearTimeout(timer)
  }, [streaming, written, fading, shown])

  const writing = streaming || !written || fading
  return {
    text: writing ? wholeWords(content, Math.max(shown, written ? content.length : 0), !streaming) : content,
    writing
  }
}

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

/** Each word in an element of its own: a new one appears softly. */
function wordsApart() {
  const walk = (node: HastNode): void => {
    if (!node.children || node.tagName === 'code' || node.tagName === 'pre') return
    node.children = node.children.flatMap((child): HastNode[] => {
      if (child.type !== 'text') {
        walk(child)
        return [child]
      }
      if (!child.value?.trim()) return [child]
      return (child.value.match(/\s+|\S+/g) ?? []).map((value) =>
        value.trim()
          ? { type: 'element', tagName: 'span', properties: { className: ['chat__word'] }, children: [{ type: 'text', value }] }
          : { type: 'text', value }
      )
    })
  }
  return walk
}

const PLUGINS = [wordsApart]

/**
 * Tables, which plain markdown has not. Not the whole of GitHub's markdown: it
 * would also make a link of an address that is still being written.
 */
function tables(this: Processor): void {
  const data = this.data() as { micromarkExtensions?: unknown[]; fromMarkdownExtensions?: unknown[] }
  data.micromarkExtensions = [...(data.micromarkExtensions ?? []), gfmTable()]
  data.fromMarkdownExtensions = [...(data.fromMarkdownExtensions ?? []), gfmTableFromMarkdown()]
}

const MARKUP: Options['remarkPlugins'] = [tables]

/**
 * A link written by the model. Its text may say one thing and its address
 * another, or carry words of the book away: the address is shown first.
 */
function ReplyLink({ href, children }: { href?: string; children?: ReactNode }): JSX.Element {
  const t = useT()
  const [asked, setAsked] = useState(false)
  const cancel = useCallback(() => setAsked(false), [])
  if (!href) return <span>{children}</span>
  return (
    <>
      <a
        href={href}
        title={href}
        onClick={(e) => {
          e.preventDefault()
          setAsked(true)
        }}
      >
        {children}
      </a>
      {asked &&
        createPortal(
          <ConfirmDialog
            title={t('chat.openLink')}
            message={href}
            confirmLabel={t('chat.openLinkGo')}
            onCancel={cancel}
            onConfirm={() => {
              setAsked(false)
              window.open(href, '_blank', 'noreferrer')
            }}
          />,
          document.body
        )}
    </>
  )
}

/** Pictures are not loaded: asking for one would tell its server. */
const COMPONENTS: Components = {
  a: ({ href, children }) => <ReplyLink href={href}>{children}</ReplyLink>,
  img: ({ alt }) => <span>{alt}</span>,
  // A table wider than the chat is scrolled in its own place.
  table: ({ children }) => (
    <div className="chat__table">
      <table>{children}</table>
    </div>
  )
}

const Block = memo(function Block({ text }: { text: string }): JSX.Element {
  return <ReactMarkdown remarkPlugins={MARKUP} rehypePlugins={PLUGINS} components={COMPONENTS}>{text}</ReactMarkdown>
})

interface ReplyProps {
  content: string
  streaming: boolean
  /** The text is over, and something else of the reply is still being written. */
  busy: boolean
  /** What the model is busy with; null: nothing is known, only that it works. */
  status: string | null
  /** More of the reply is on screen. */
  onGrow: () => void
}

/** A reply of the assistant, formatted from its first word on. */
export function Reply({ content, streaming, busy, status, onGrow }: ReplyProps): JSX.Element {
  const { text, writing } = useWritten(content, streaming)
  useLayoutEffect(() => {
    if (writing) onGrow()
  }, [text, writing, busy, onGrow])

  if (!writing) {
    return <div className="chat__md">{content && <ReactMarkdown remarkPlugins={MARKUP} components={COMPONENTS}>{content}</ReactMarkdown>}</div>
  }
  const pending = (
    <span className="chat__pending">
      <span className="chat__dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {status}
    </span>
  )
  if (!text.trim()) return pending
  const blocks = splitBlocks(text)
  return (
    <div className="chat__md is-writing">
      {blocks.map((b, i) => (
        <Block key={i} text={i === blocks.length - 1 ? closeMarks(b) : b} />
      ))}
      {busy && pending}
    </div>
  )
}
