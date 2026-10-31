import { Placeholder } from '@tiptap/extensions'
import { Markdown } from '@tiptap/markdown'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Bold, Heading2, Italic, List, ListOrdered } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'

/** The editor's Markdown, minus escapes the AI would read literally, e.g. `customer\_name` inside a word. */
const markdownOf = (editor: { getMarkdown: () => string }) => editor.getMarkdown().replace(/(\w)\\_(?=\w)/g, '$1_')

/**
 * A small rich editor that reads and writes Markdown (Tiptap with its official Markdown extension), for
 * instructions the AI reads. Only what helps a brief: bold, italic, bullet and numbered lists. No headings, links,
 * code or images; section headings only where `headings` is set. The value in and out is plain Markdown, so nothing else in the app changes.
 */
export function MarkdownEditor({
  id,
  value,
  onChange,
  onBlur,
  placeholder,
  minRows = 6,
  headings = false,
  invalid,
  disabled,
}: {
  id?: string
  value: string
  onChange: (markdown: string) => void
  onBlur?: () => void
  placeholder?: string
  /** Rough height before it grows with the text. */
  minRows?: number
  /** Allow section headings (for notes such as an agent's memory); instructions stay without them. */
  headings?: boolean
  invalid?: boolean
  disabled?: boolean
}) {
  // What the editor last showed, as Markdown, so loading or resetting the text isn't taken for an edit.
  const shown = useRef('')
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: headings ? { levels: [2, 3] } : false,
        blockquote: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        strike: false,
        underline: false,
        link: false,
      }),
      Markdown,
      Placeholder.configure({ placeholder: placeholder ?? '' }),
    ],
    content: value,
    contentType: 'markdown',
    editable: !disabled,
    shouldRerenderOnTransaction: false,
    // The editor's own rendering of the text it was given isn't an edit: only report real changes.
    onCreate: ({ editor }) => {
      shown.current = markdownOf(editor)
    },
    onUpdate: ({ editor }) => {
      const markdown = markdownOf(editor)
      if (markdown === shown.current) return
      shown.current = markdown
      onChange(markdown)
    },
    onBlur: () => onBlur?.(),
    editorProps: {
      attributes: {
        ...(id ? { id } : {}),
        'aria-multiline': 'true',
        ...(invalid ? { 'aria-invalid': 'true' } : {}),
        class: cn(
          'markdown-editor px-3 py-2.5 text-[13px] leading-6 text-foreground outline-none',
          '[&_ol]:list-decimal [&_ol]:ps-5 [&_ul]:list-disc [&_ul]:ps-5 [&_li]:my-0.5 [&_p]:my-1 first:[&_p]:mt-0',
          '[&_strong]:font-semibold [&_h2]:mt-4 [&_h2]:mb-1 [&_h2]:text-[15px] [&_h2]:font-semibold [&_h2]:tracking-[-0.01em] first:[&_h2]:mt-0 [&_h3]:font-semibold',
        ),
        style: `min-height: ${minRows * 1.5 + 1.25}rem`,
      },
    },
  })

  // Outside changes (a reset, an inserted {order}) replace the text without echoing back as an edit.
  useEffect(() => {
    if (editor && value !== markdownOf(editor)) {
      editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false })
      shown.current = markdownOf(editor)
    }
  }, [editor, value])
  useEffect(() => {
    editor?.setEditable(!disabled)
  }, [editor, disabled])

  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e?.isActive('bold') ?? false,
      italic: e?.isActive('italic') ?? false,
      bullets: e?.isActive('bulletList') ?? false,
      heading: e?.isActive('heading') ?? false,
      numbers: e?.isActive('orderedList') ?? false,
    }),
  })

  const tool = (label: string, Icon: typeof Bold, on: boolean | undefined, run: () => void) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={Boolean(on)}
      disabled={disabled || !editor}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
      className={cn(
        'flex size-7 items-center justify-center rounded-md transition-colors disabled:opacity-40',
        on ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      <Icon className="size-3.5" />
    </button>
  )

  return (
    <div
      className={cn(
        'overflow-hidden rounded-md border bg-transparent shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50',
        invalid && 'border-destructive focus-within:ring-destructive/20',
        disabled && 'opacity-60',
      )}
    >
      <div className="flex items-center gap-0.5 border-b bg-muted/30 px-1.5 py-1">
        {headings &&
          tool('Heading', Heading2, active?.heading, () => editor?.chain().focus().toggleHeading({ level: 2 }).run())}
        {tool('Bold (⌘B)', Bold, active?.bold, () => editor?.chain().focus().toggleBold().run())}
        {tool('Italic (⌘I)', Italic, active?.italic, () => editor?.chain().focus().toggleItalic().run())}
        <span className="mx-1 h-4 w-px bg-border" aria-hidden />
        {tool('Bullet list', List, active?.bullets, () => editor?.chain().focus().toggleBulletList().run())}
        {tool('Numbered list', ListOrdered, active?.numbers, () => editor?.chain().focus().toggleOrderedList().run())}
      </div>
      <EditorContent editor={editor} className="max-h-[60vh] overflow-y-auto" />
    </div>
  )
}
