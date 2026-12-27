import { memo, useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import type { ProseMirrorNode } from '@shared/project-types'
import { type RichDoc, type RichItem, sanitizeRich } from '@shared/canvas-types'
import { inkColor, inkOn } from './ink'

const MARK_TAGS = { bold: 'strong', italic: 'em', underline: 'u', strike: 's' } as const

/** Rich text drawn from its nodes: no markup is ever put into the page. */
function nodes(list: ProseMirrorNode[] | undefined): ReactNode[] {
  return (list ?? []).map((n, i) => {
    switch (n.type) {
      case 'text':
        return (n.marks ?? []).reduce<ReactNode>(
          (inner, m) => {
            const Tag = MARK_TAGS[m.type as keyof typeof MARK_TAGS]
            return Tag ? <Tag key={i}>{inner}</Tag> : inner
          },
          <span key={i}>{n.text}</span>
        )
      case 'hardBreak':
        return <br key={i} />
      case 'bulletList':
        return <ul key={i}>{nodes(n.content)}</ul>
      case 'orderedList':
        return <ol key={i}>{nodes(n.content)}</ol>
      case 'listItem':
        return <li key={i}>{nodes(n.content)}</li>
      default:
        return <p key={i}>{n.content?.length ? nodes(n.content) : <br />}</p>
    }
  })
}

const RichView = memo(function RichView({ doc }: { doc: RichDoc }): JSX.Element {
  return <>{nodes(doc.content)}</>
})

const extensions = [
  StarterKit.configure({
    heading: false,
    blockquote: false,
    code: false,
    codeBlock: false,
    horizontalRule: false,
    link: false,
    trailingNode: false,
    listKeymap: false
  })
]

interface RichEditProps {
  doc: RichDoc
  onChange: (doc: RichDoc) => void
  onEditor: (editor: Editor | null) => void
  onDone: () => void
}

function RichEdit({ doc, onChange, onEditor, onDone }: RichEditProps): JSX.Element {
  const live = useRef({ onChange, onEditor, onDone })
  live.current = { onChange, onEditor, onDone }
  const editor = useEditor({
    extensions,
    content: doc,
    editorProps: {
      attributes: { class: 'cv-rich__edit', spellcheck: 'true' },
      handleKeyDown: (_view, e) => {
        if (e.key !== 'Escape' && !(e.key === 'Enter' && (e.ctrlKey || e.metaKey))) return false
        e.stopPropagation()
        live.current.onDone()
        return true
      }
    },
    onUpdate: ({ editor: ed }) => live.current.onChange(sanitizeRich(ed.getJSON())),
    shouldRerenderOnTransaction: false
  })
  useEffect(() => {
    if (!editor) return
    live.current.onEditor(editor)
    editor.commands.focus('end', { scrollIntoView: false })
    return () => live.current.onEditor(null)
  }, [editor])
  return <EditorContent editor={editor} />
}

interface RichBoxProps extends Omit<RichEditProps, 'doc'> {
  item: RichItem
  editing: boolean
  /** The height the text takes up, whenever it changes. */
  onHeight: (id: string, height: number) => void
}

/** The text of an item: shown, or being typed. Reports the height it needs. */
export function RichBox({ item, editing, onHeight, ...edit }: RichBoxProps): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const report = useRef(onHeight)
  report.current = onHeight
  const { id, w, h } = item
  // On a white shape white letters would not be seen. A pale one shows the sheet.
  const ink = 'fill' in item && !('opacity' in item && item.opacity < 0.5) ? inkOn(item.fill) : undefined

  // After every change that may move the lines, and while it is typed.
  useLayoutEffect(() => {
    if (ref.current) report.current(id, ref.current.offsetHeight)
  }, [id, w, h, item.doc, item.fontFamily, item.fontSize])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(() => report.current(id, el.offsetHeight))
    observer.observe(el)
    return () => observer.disconnect()
  }, [id])

  return (
    <div
      ref={ref}
      className="cv-rich"
      style={{
        ...(ink ? ({ '--cv-ink': ink } as CSSProperties) : {}),
        fontFamily: item.fontFamily || undefined,
        fontSize: item.fontSize,
        color: inkColor(item.color),
        textAlign: item.align
      }}
    >
      {editing ? <RichEdit doc={item.doc} {...edit} /> : <RichView doc={item.doc} />}
    </div>
  )
}
