import type { ApprovalCard } from '@harbor/shared'

const SHOWN_ROWS = 30
const LONG_VALUE = 32

/** What will happen: photos, short notes, and each change old → new; a plan lists its changes in order. */
export function CardBody({ card }: { card: ApprovalCard }) {
  const rows = card.rows ?? []
  return (
    <>
      {card.steps?.length ? (
        <ol className="flex max-h-80 flex-col gap-2.5 overflow-y-auto">
          {card.steps.map((step, i) => (
            <li key={i} className="flex gap-2">
              <span className="w-4 shrink-0 text-[13px] text-muted-foreground tabular-nums">{i + 1}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="text-[13px] font-medium text-foreground">
                  <PageLink href={step.link}>{step.title.replace(/\?$/, '')}</PageLink>
                </p>
                <CardBody card={step} />
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {card.images?.length ? (
        <div className="flex gap-1.5 overflow-x-auto">
          {card.images.map((src) => (
            <img key={src} src={src} alt="" className="size-16 shrink-0 rounded-md bg-muted object-cover" />
          ))}
        </div>
      ) : null}
      {rows.length > 0 && (
        <ul className="max-h-64 divide-y overflow-y-auto rounded-md border text-[13px]">
          {rows.slice(0, SHOWN_ROWS).map((r) =>
            // Words (an intro, a list of products) go under their label; short values stay on one line.
            r.to.length > LONG_VALUE || (r.from?.length ?? 0) > LONG_VALUE ? (
              <li key={r.name} className="flex flex-col gap-0.5 px-2.5 py-1.5">
                <span className="text-xs text-muted-foreground">
                  <PageLink href={r.link}>{r.name}</PageLink>
                </span>
                {r.from && <span className="text-muted-foreground line-through">{r.from}</span>}
                <span className="text-foreground">{r.to}</span>
              </li>
            ) : (
              <li key={r.name} className="flex items-baseline gap-2 px-2.5 py-1.5">
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  <PageLink href={r.link}>{r.name}</PageLink>
                </span>
                {/* A value with nothing before it (a new item's field) reads as itself, not "— → value". */}
                {r.from !== undefined && (
                  <>
                    <span className="text-muted-foreground tabular-nums">{r.from || '—'}</span>
                    <span aria-hidden className="text-faint-foreground">
                      →
                    </span>
                  </>
                )}
                <span className="font-medium text-foreground tabular-nums">{r.to}</span>
              </li>
            ),
          )}
          {rows.length > SHOWN_ROWS && (
            <li className="px-2.5 py-1.5 text-muted-foreground">and {rows.length - SHOWN_ROWS} more</li>
          )}
        </ul>
      )}
      {card.notes?.map((note) => (
        <p key={note} className="text-[13px] whitespace-pre-line text-muted-foreground">
          {note}
        </p>
      ))}
    </>
  )
}

/** Opens the page in a new tab, so the card stays here while the owner looks. */
export function PageLink({ href, children }: { href?: string; children: React.ReactNode }) {
  if (!href) return children
  return (
    <a href={href} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
      {children}
    </a>
  )
}
