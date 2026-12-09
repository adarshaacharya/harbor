import type { TemplateComponent, TemplateParams } from '@harbor/shared'
import { ExternalLink, Image, Phone, Reply } from 'lucide-react'
import { cn } from '@/lib/utils'

/** {{1}} becomes the value, or a highlighted placeholder while it is still empty. */
function Filled({ text, values }: { text: string; values: string[] }) {
  return (
    <>
      {text.split(/(\{\{\d+\}\})/g).map((part, i) => {
        const n = /^\{\{(\d+)\}\}$/.exec(part)?.[1]
        const value = n ? values[Number(n) - 1] : undefined
        return (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: split parts of one fixed string
            key={i}
            className={cn(
              n && (value ? 'rounded-sm bg-success/15' : 'rounded-sm bg-warning/20 px-0.5 font-mono text-[12px]'),
            )}
          >
            {n ? value || part : part}
          </span>
        )
      })}
    </>
  )
}

const buttonIcon = { QUICK_REPLY: Reply, URL: ExternalLink, PHONE_NUMBER: Phone } as const

/** How the template looks on the customer's phone: a WhatsApp-style bubble with its buttons. */
export function TemplatePreview({
  components,
  params = { header: [], body: [] },
  className,
}: {
  components: TemplateComponent[]
  params?: TemplateParams
  className?: string
}) {
  const part = (type: string) => components.find((c) => c.type === type)
  const header = part('HEADER')
  const body = part('BODY')
  const footer = part('FOOTER')
  const buttons = part('BUTTONS')?.buttons ?? []

  return (
    <div className={cn('w-full max-w-80 text-[13px] leading-relaxed', className)}>
      <div className="rounded-xl rounded-tl-sm bg-background px-3 py-2 shadow-sm ring-1 ring-border">
        {header?.format && header.format !== 'TEXT' ? (
          <div className="mb-2 flex h-24 items-center justify-center gap-1.5 rounded-md bg-muted text-xs text-muted-foreground">
            <Image className="size-4" />
            {header.format.toLowerCase()} header
          </div>
        ) : header?.text ? (
          <p className="mb-1 font-semibold">
            <Filled text={header.text} values={params.header} />
          </p>
        ) : null}
        <p className="break-words whitespace-pre-wrap">
          <Filled text={body?.text ?? ''} values={params.body} />
        </p>
        {footer?.text && <p className="mt-1 text-xs text-muted-foreground">{footer.text}</p>}
      </div>
      {buttons.map((b) => {
        const Icon = buttonIcon[b.type as keyof typeof buttonIcon] ?? Reply
        return (
          <div
            key={`${b.type}-${b.text}`}
            className="mt-1 flex h-9 items-center justify-center gap-1.5 rounded-xl bg-background text-[13px] font-medium text-sky-600 shadow-sm ring-1 ring-border dark:text-sky-400"
          >
            <Icon className="size-3.5" />
            {b.text}
          </div>
        )
      })}
    </div>
  )
}

/** Meta's status names, in words a shop owner reads. */
export const templateStatus: Record<string, { label: string; tone: string }> = {
  APPROVED: { label: 'Approved', tone: 'bg-success/12 text-success-foreground' },
  PENDING: { label: 'In review', tone: 'bg-warning/15 text-warning-foreground' },
  REJECTED: { label: 'Rejected', tone: 'bg-destructive/10 text-destructive' },
  PAUSED: { label: 'Paused', tone: 'bg-muted text-muted-foreground' },
  DISABLED: { label: 'Disabled', tone: 'bg-muted text-muted-foreground' },
}
