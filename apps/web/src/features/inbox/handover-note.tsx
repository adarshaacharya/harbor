import { useQuery } from '@tanstack/react-query'
import { handoverNoteQuery } from '@/lib/api'

/**
 * What the AI left for whoever takes a chat it handed over: what it checked, what the customer wants, what to do now.
 * Shown above the reply box until a teammate replies or the AI takes the chat back.
 */
export function HandoverNoteCard({ conversationId }: { conversationId: string }) {
  const { data } = useQuery(handoverNoteQuery(conversationId))
  if (!data?.note) return null
  const lines = [
    ['Checked', data.note.checked],
    ['Wants', data.note.wants],
    ['Next', data.note.next],
  ] as const
  return (
    <section aria-label="Handover note" className="mx-auto mb-2 w-full max-w-3xl px-4">
      <dl className="grid grid-cols-[4rem_1fr] gap-x-3 gap-y-1 rounded-lg border bg-muted/30 px-3.5 py-2.5 text-[13px]">
        {lines.map(([label, text]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-foreground">{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
