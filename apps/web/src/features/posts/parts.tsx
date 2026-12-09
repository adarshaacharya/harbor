import type { Post, PostAccount } from '@harbor/shared'
import { Images, Type } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { CHANNEL_ICON, CHANNEL_TINT } from './composer'

export const POST_TABS = ['calendar', 'posts', 'comments', 'insights', 'accounts'] as const
export type PostTab = (typeof POST_TABS)[number]
export const POST_FILTERS = ['upcoming', 'approval', 'drafts', 'posted', 'failed'] as const
export type PostFilter = (typeof POST_FILTERS)[number]

export const at = (p: Post) => (p.scheduledAt ? new Date(p.scheduledAt) : null)

export const firstLine = (p: Post) =>
  p.caption
    .split('\n')
    .find((l) => l.trim())
    ?.trim() ||
  p.products[0]?.name ||
  'Photo post'

/** An AI draft with nowhere to go yet: an idea saved from chats or results. */
export const isIdea = (p: Post) => p.status === 'draft' && p.source === 'ai' && !p.scheduledAt

export const totals = (p: Post) =>
  p.results.reduce(
    (t, r) => ({ likes: t.likes + (r.stats?.likes ?? 0), comments: t.comments + (r.stats?.comments ?? 0) }),
    { likes: 0, comments: 0 },
  )

export function Thumb({ post, className }: { post: Post; className?: string }) {
  return post.images[0] ? (
    <span className={cn('relative shrink-0 overflow-hidden rounded-md bg-muted', className)}>
      <img src={post.images[0]} alt="" className="size-full object-cover" />
      {post.images.length > 1 && (
        <span className="absolute end-0.5 bottom-0.5 rounded bg-black/60 px-1 text-[9px] font-medium text-white tabular-nums">
          {post.images.length}
        </span>
      )}
    </span>
  ) : (
    <span
      className={cn('flex shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground', className)}
    >
      <Type className="size-4" />
    </span>
  )
}

export function AccountMarks({ post, accounts }: { post: Post; accounts: PostAccount[] }) {
  const channels = [
    ...new Set(post.accountIds.flatMap((id) => accounts.find((a) => a.accountId === id)?.channel ?? [])),
  ]
  return (
    <span className="flex shrink-0 items-center gap-1">
      {channels.map((c) => {
        const Icon = CHANNEL_ICON[c]
        return <Icon key={c} className={cn('size-3.5', CHANNEL_TINT[c])} />
      })}
    </span>
  )
}

const CHIP: Record<Post['status'], { label: string; className: string }> = {
  approval: { label: 'Needs your OK', className: 'bg-ai-soft text-ai' },
  failed: { label: 'Failed', className: 'bg-destructive/10 text-destructive' },
  scheduled: { label: 'Scheduled', className: 'bg-muted text-muted-foreground' },
  publishing: { label: 'Posting…', className: 'bg-muted text-muted-foreground' },
  draft: { label: 'Draft', className: 'bg-muted text-muted-foreground' },
  posted: { label: 'Posted', className: 'bg-success/15 text-success-foreground' },
}

export function StatusChip({ post }: { post: Post }) {
  const chip = isIdea(post) ? { label: 'Idea', className: 'bg-ai-soft text-ai' } : CHIP[post.status]
  return (
    <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xs font-medium', chip.className)}>{chip.label}</span>
  )
}

export function Empty({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="mx-4 my-1 flex flex-col items-center gap-4 rounded-[14px] border border-dashed px-6 pt-14 pb-12 text-center md:mx-6">
      <span className="flex size-12 items-center justify-center rounded-xl bg-muted">
        <Images className="size-6" />
      </span>
      <div className="flex max-w-100 flex-col gap-1.5">
        <span className="text-base font-semibold text-foreground">{title}</span>
        <span className="text-pretty text-muted-foreground">{text}</span>
      </div>
      {action}
    </div>
  )
}
