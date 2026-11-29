import { Badge } from '@/components/ui/badge'

/** The one mark for anything the AI made or said: an order it placed, a reply, a draft. Same everywhere. */
export function AiTag({ className }: { className?: string }) {
  return (
    <Badge variant="ai" title="Done by the AI" className={className}>
      AI
    </Badge>
  )
}
