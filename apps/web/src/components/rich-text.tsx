import { Fragment, type ReactNode } from 'react'

/**
 * The formatting the AI's replies and reports use: **bold**, [label](/app/path) links, bullet and numbered
 * lists, and small tables. Anything else shows as plain text. App paths open in the app; uploaded files and
 * outside links open in a new tab. Each paragraph, list and table takes its own direction, so an Arabic paragraph
 * under an English one reads right to left.
 */
export function Rich({ text, onLink }: { text: string; onLink: (href: string) => void }) {
  const blocks = toBlocks(text.split('\n'))
  return (
    <div className="flex flex-col gap-2">
      {blocks.map((block, i) => {
        const key = `${block.kind}-${i}`
        if (block.kind === 'table') return <Table key={key} rows={block.rows} onLink={onLink} />
        if (block.kind === 'list') {
          const List = block.ordered ? 'ol' : 'ul'
          return (
            <List
              key={key}
              dir="auto"
              className={`flex flex-col gap-1 ps-5 ${block.ordered ? 'list-decimal' : 'list-disc'}`}
            >
              {block.items.map((item, j) => (
                <li key={j}>{inline(item, onLink)}</li>
              ))}
            </List>
          )
        }
        return (
          <p key={key} dir="auto">
            {block.lines.map((line, j) => (
              <Fragment key={j}>
                {inline(line, onLink)}
                {j < block.lines.length - 1 && <br />}
              </Fragment>
            ))}
          </p>
        )
      })}
    </div>
  )
}

type Block =
  | { kind: 'text'; lines: string[] }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'table'; rows: string[][] }

const BULLET = /^\s*[-*•]\s+(.*)$/
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/
const isRow = (line: string) => /^\s*\|.*\|\s*$/.test(line)
const isDivider = (line: string) => /^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.includes('-')
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim())

function toBlocks(lines: string[]): Block[] {
  const blocks: Block[] = []
  for (const line of lines) {
    const prev = blocks.at(-1)
    if (isRow(line)) {
      if (isDivider(line)) continue
      if (prev?.kind === 'table') prev.rows.push(cells(line))
      else blocks.push({ kind: 'table', rows: [cells(line)] })
      continue
    }
    const bullet = line.match(BULLET)
    const numbered = bullet ? null : line.match(NUMBERED)
    if (bullet || numbered) {
      const ordered = Boolean(numbered)
      const item = (bullet?.[1] ?? numbered?.[1] ?? '').trim()
      if (prev?.kind === 'list' && prev.ordered === ordered) prev.items.push(item)
      else blocks.push({ kind: 'list', ordered, items: [item] })
      continue
    }
    if (!line.trim()) {
      if (prev?.kind === 'text') blocks.push({ kind: 'text', lines: [] })
      continue
    }
    if (prev?.kind === 'text') prev.lines.push(line)
    else blocks.push({ kind: 'text', lines: [line] })
  }
  return blocks.filter((b) => b.kind !== 'text' || b.lines.length > 0)
}

function Table({ rows, onLink }: { rows: string[][]; onLink: (href: string) => void }) {
  const [head, ...body] = rows
  return (
    <div dir="auto" className="overflow-x-auto rounded-lg border">
      <table className="w-full text-[12px]">
        <thead className="bg-muted/60 text-muted-foreground">
          <tr>
            {head?.map((cell, i) => (
              <th key={i} className="px-2.5 py-1.5 text-start font-medium whitespace-nowrap">
                {inline(cell, onLink)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, i) => (
            <tr key={i} className="border-t">
              {row.map((cell, j) => (
                <td key={j} className="px-2.5 py-1.5 tabular-nums">
                  {inline(cell, onLink)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const LINK = 'font-medium text-primary underline-offset-2 hover:underline'

/** **bold** and [label](href) within one line. */
function inline(line: string, onLink: (href: string) => void) {
  const parts: ReactNode[] = []
  const pattern = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g
  let last = 0
  for (const m of line.matchAll(pattern)) {
    if (m.index > last) parts.push(line.slice(last, m.index))
    if (m[1] && m[2]) {
      const href = m[2]
      parts.push(
        href.startsWith('/') && !href.startsWith('/uploads/') ? (
          <button key={m.index} type="button" onClick={() => onLink(href)} className={LINK}>
            {m[1]}
          </button>
        ) : (
          <a key={m.index} href={href} target="_blank" rel="noreferrer" className={LINK}>
            {m[1]}
          </a>
        ),
      )
    } else if (m[3]) parts.push(<strong key={m.index}>{m[3]}</strong>)
    last = m.index + m[0].length
  }
  parts.push(line.slice(last))
  return parts
}
