import type { ApprovalStatus, Channel } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowLeft, Check } from 'lucide-react'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { approvalQuery } from '@/lib/api'
import { ApprovalCard } from './approval-bar'

const CHANNEL: Record<Channel, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
  email: 'Email',
  widget: 'Website chat',
}

const DECIDED: Record<ApprovalStatus, string> = {
  approved: 'Approved',
  rejected: 'Declined',
  expired: 'Expired',
  failed: 'Couldn’t be done',
  applying: 'Being done',
  pending: '',
}

/**
 * One held draft or action on its own, where a phone notification lands: what the customer said, what the AI wants
 * to do, and Approve / Edit / Discard. Already decided: who did it.
 */
export function ApprovePage({ approvalId }: { approvalId: string }) {
  const { data: item, isPending, error } = useQuery(approvalQuery(approvalId))
  const canDecide = useAbility().can('update', 'Conversation')

  if (isPending) return <Skeleton className="m-4 h-64 max-w-lg rounded-xl" />
  if (error || !item)
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-[13px] text-muted-foreground">
        This is gone. It may have been handled already.
      </div>
    )

  const who = item.contactName || 'Customer'
  const channel = item.channel ? CHANNEL[item.channel] : null
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <div className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 pt-4 pb-16">
        {item.conversationId && (
          <Link
            to="/inbox/$conversationId"
            params={{ conversationId: item.conversationId }}
            className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            Open the chat
          </Link>
        )}
        <div className="flex flex-col gap-0.5">
          <h1 className="text-lg font-semibold tracking-[-0.01em] text-foreground">{who}</h1>
          {channel && <p className="text-xs text-muted-foreground">{channel}</p>}
        </div>
        {item.lastMessage && (
          <Bubble variant="muted" className="max-w-[85%]">
            <BubbleContent>{item.lastMessage}</BubbleContent>
          </Bubble>
        )}
        {item.status === 'pending' ? (
          <ApprovalCard item={item} conversationId={item.conversationId} canDecide={canDecide} />
        ) : (
          <div className="flex items-center gap-2 rounded-lg border px-3 py-2.5 text-muted-foreground">
            <Check className="size-3.5" />
            {DECIDED[item.status]}
            {item.decidedBy ? ` by ${item.decidedBy}` : ''}
          </div>
        )}
      </div>
    </div>
  )
}
