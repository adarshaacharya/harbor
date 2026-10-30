import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Sparkles } from 'lucide-react'
import { learningsQuery } from '@/lib/api'

/** Skills or knowledge the AI learned from chats and you approved, with the chat it came from. */
export function useLearned(key: 'playbookId' | 'knowledgeSourceId') {
  const { data: decided = [] } = useQuery(learningsQuery('decided'))
  return new Map(decided.flatMap((d) => (d[key] ? [[d[key], d.conversationIds[0] ?? null] as const] : [])))
}

export function LearnedTag({ chat }: { chat: string | null }) {
  const tag = (
    <>
      <Sparkles className="size-3" />
      Learned
    </>
  )
  const className =
    'flex shrink-0 items-center gap-1 rounded-full bg-ai-soft px-2 py-0.5 text-[11px] font-medium text-ai'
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
