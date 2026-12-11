import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { History } from 'lucide-react'
import { contactChatsQuery } from '@/lib/api'
import { channelMeta, shortTime } from './channel'

/**
 * The customer's other chats with the AI's summary of each, the same memory the AI reads when they write again.
 * Hidden when there are none.
 */
export function PastChats({ contactId, exceptId }: { contactId: string; exceptId?: string }) {
  const { data: chats = [] } = useQuery(contactChatsQuery(contactId))
  const others = chats.filter((c) => c.id !== exceptId)
  if (others.length === 0) return null

  return (
    <section className="flex flex-col gap-3 p-4" aria-labelledby="past-chats">
      <h3 id="past-chats" className="flex items-center gap-1.5 text-[13px] font-semibold">
        <History className="size-3.5 text-muted-foreground" />
        {exceptId ? 'Earlier chats' : 'Chats'}
        <span className="font-normal text-faint-foreground">{others.length}</span>
      </h3>
      <ul className="flex flex-col gap-1">
        {others.map((chat) => {
          const meta = channelMeta[chat.channel]
          return (
            <li key={chat.id}>
              <Link
                to="/inbox/$conversationId"
                params={{ conversationId: chat.id }}
                className="-mx-2 flex flex-col gap-1 rounded-md px-2 py-1.5 hover:bg-accent"
              >
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <meta.icon className="size-3" />
                  {meta.label}
                  {chat.lastMessageAt && (
                    <span className="ms-auto text-faint-foreground">{shortTime(String(chat.lastMessageAt))}</span>
                  )}
                </span>
                <span dir="auto" className="line-clamp-3 text-[13px] whitespace-pre-line">
                  {chat.summary || <span className="text-muted-foreground">Not summarised yet.</span>}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
