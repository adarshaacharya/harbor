import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMountEffect } from '@/hooks/use-mount-effect'
import { needsQuery, tasksQuery } from '@/lib/api'

/** Where a chat's work stands, for its mark in the chat list: something waits on you, or a job is working. */
export type ChatWork = 'needs' | 'running'

/** The chat a "needs you" item belongs to, when it waits in one of the owner's assistant chats. */
const CHAT_HREF = /^\/assistant\/([^/?#]+)$/

/**
 * Each of the teammate's chats with work in it: the jobs and hand-offs it started (running, or waiting on them), and
 * any ask from it on Home's "needs you" list, the same list Home and its badge count, so the marks agree with it.
 */
export function useChatWork(): Map<string, ChatWork> {
  const { data: tasks = [] } = useQuery(tasksQuery)
  const { data: needs = [] } = useQuery(needsQuery)
  const work = new Map<string, ChatWork>()
  for (const t of tasks) {
    if (!t.chatId || t.kind === 'routine') continue
    if (t.status === 'needs') work.set(t.chatId, 'needs')
    else if (t.status === 'running' && !work.has(t.chatId)) work.set(t.chatId, 'running')
  }
  for (const item of needs) {
    const chat = item.href && CHAT_HREF.exec(item.href)?.[1]
    if (chat) work.set(decodeURIComponent(chat), 'needs')
  }
  return work
}

/** While mounted, the marks change the moment a job starts, waits, ends or is stopped (polling covers a dropped feed). */
export function useChatWorkFeed() {
  const queryClient = useQueryClient()
  useMountEffect(() => {
    const events = new EventSource('/api/ai/tasks/stream')
    events.addEventListener('change', () => {
      void queryClient.invalidateQueries({ queryKey: tasksQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: needsQuery.queryKey })
    })
    return () => events.close()
  })
}
