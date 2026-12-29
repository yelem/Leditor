import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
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

const Block = memo(function Block({ text }: { text: string }): JSX.Element {
  return <ReactMarkdown rehypePlugins={PLUGINS}>{text}</ReactMarkdown>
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
    return <div className="chat__md">{content && <ReactMarkdown>{content}</ReactMarkdown>}</div>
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
