import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { learningsQuery } from '@/lib/api'

/** Skills or knowledge the AI learned from chats and you approved, with the chat it came from. */
export function useLearned(key: 'playbookId' | 'knowledgeSourceId') {
  const { data: decided = [] } = useQuery(learningsQuery('decided'))
  return new Map(decided.flatMap((d) => (d[key] ? [[d[key], d.conversationIds[0] ?? null] as const] : [])))
}

export function LearnedTag({ chat }: { chat: string | null }) {
  const tag = 'Learned'
  const className =
    'flex shrink-0 items-center rounded-[5px] bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground'
  return chat ? (
    <Link
      to="/inbox/$conversationId"
      params={{ conversationId: chat }}
      title="Open the chat it learned from"
      className={`${className} hover:underline`}
    >
      {tag}
    </Link>
  ) : (
    <span className={className}>{tag}</span>
  )
}
