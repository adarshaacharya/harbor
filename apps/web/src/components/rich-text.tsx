import { Fragment, type ReactNode } from 'react'

/** **bold** and [label](/app/path) links: the only formatting the AI's replies and reports use. */
export function Rich({ text, onLink }: { text: string; onLink: (href: string) => void }) {
  const lines = text.split('\n')
  return (
    <>
      {lines.map((line, i) => {
        const parts: ReactNode[] = []
        const pattern = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g
        let last = 0
        for (const m of line.matchAll(pattern)) {
          if (m.index > last) parts.push(line.slice(last, m.index))
          if (m[1] && m[2]) {
            const href = m[2]
            parts.push(
              href.startsWith('/') ? (
                <button
                  key={m.index}
                  type="button"
                  onClick={() => onLink(href)}
                  className="font-medium text-primary underline-offset-2 hover:underline"
                >
                  {m[1]}
                </button>
              ) : (
                <a
                  key={m.index}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-primary underline-offset-2 hover:underline"
                >
                  {m[1]}
                </a>
              ),
            )
          } else if (m[3]) parts.push(<strong key={m.index}>{m[3]}</strong>)
          last = m.index + m[0].length
        }
        parts.push(line.slice(last))
        return (
          <Fragment key={i}>
            {parts}
            {i < lines.length - 1 && <br />}
          </Fragment>
        )
      })}
    </>
  )
}
