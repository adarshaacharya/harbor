import type { UIMessage } from 'ai'
import { Download, FileSpreadsheet, FileText, ImageIcon, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { isToolPart, toolName } from './chat-parts'

export type Attachment = { path: string; name: string; mediaType: string }

const iconFor = (name: string) =>
  /\.(png|jpe?g|webp|gif)$/i.test(name) ? ImageIcon : /\.(xlsx?|csv)$/i.test(name) ? FileSpreadsheet : FileText

/** A file chip: on a message it's sent with, or in the composer before sending (removable). */
export function FileChip({ name, onRemove, className }: { name: string; onRemove?: () => void; className?: string }) {
  const Icon = iconFor(name)
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-lg border bg-background px-2 py-1 text-xs text-foreground',
        className,
      )}
    >
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{name}</span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${name}`}
          className="-me-0.5 rounded p-0.5 text-muted-foreground hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  )
}

/** The files a user message carried. */
export const sentFiles = (message: UIMessage) =>
  message.parts.flatMap((p) => (p.type === 'file' ? [{ name: p.filename ?? 'file', url: p.url }] : []))

type Shared = { url: string; name: string; image: boolean }

/** Files the assistant made in its sandbox and shared this turn. */
export function sharedFiles(message: UIMessage): Shared[] {
  return message.parts.flatMap((p) => {
    if (!isToolPart(p) || toolName(p) !== 'shareSandboxFile' || p.state !== 'output-available') return []
    const out = p.output as { ok?: boolean } & Partial<Shared>
    return out?.ok && out.url && out.name ? [{ url: out.url, name: out.name, image: Boolean(out.image) }] : []
  })
}

/** A finished file: an image shown whole (click to open), anything else as a row to download. */
export function SharedFile({ file }: { file: Shared }) {
  if (file.image) {
    return (
      <a href={file.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border bg-card">
        <img src={file.url} alt={file.name} className="w-full" />
        <span className="flex items-center gap-1.5 border-t px-3 py-2 text-xs text-muted-foreground">
          <ImageIcon className="size-3.5" />
          {file.name}
        </span>
      </a>
    )
  }
  const Icon = iconFor(file.name)
  return (
    <a
      href={file.url}
      download={file.name}
      className="flex items-center gap-3 rounded-xl border bg-card px-3 py-2.5 transition-colors hover:bg-accent"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
        <Icon className="size-4 text-muted-foreground" />
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{file.name}</span>
      <Download className="size-4 shrink-0 text-muted-foreground" />
    </a>
  )
}
