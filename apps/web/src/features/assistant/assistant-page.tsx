import type { AssistantJob, TaskStatus } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { CircleAlert, CircleCheck, CircleDot, CircleSlash, LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { assistantChatQuery, fetchAssistantJobs, tasksQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ChatList, SavedChat, type Surface } from './assistant-sheet'
import { type Attachment, SharedFile, sharedFiles } from './files'

/**
 * The assistant on its own page (/assistant/$chatId): for longer work, with a real address (Back, bookmarks, links from
 * the bell and Telegram open it). Your chats on the left (marked while a job works in one or something in it waits on
 * you), the chat in the middle, and on wide screens what this chat produced on the right. The jobs a chat starts live
 * in it; there is no separate list of them. "Open in side panel" goes back to the panel, on the same chat.
 */
export function AssistantPage({ chatId, agent, draft }: { chatId: string; agent?: string; draft?: string }) {
  const navigate = useNavigate()
  // The message box outlives a chat switch, like a draft; a link can start it with a question.
  const [text, setText] = useState(draft ?? '')
  const [files, setFiles] = useState<Attachment[]>([])
  const surface: Surface = {
    kind: 'page',
    agent: agent ?? 'assistant',
    show: (id, with_) =>
      void navigate({
        to: '/assistant/$chatId',
        params: { chatId: id },
        search: with_ && with_ !== 'assistant' ? { agent: with_ } : {},
      }),
    resize: (id) => void navigate({ to: '/inbox', search: { ask: id } }),
  }
  return (
    <div className="flex min-h-0 flex-1">
      <ChatList current={chatId} onOpen={(id) => surface.show(id)} onNew={() => surface.show(crypto.randomUUID())} />
      <div className="flex min-w-0 flex-1 flex-col">
        <SavedChat
          key={chatId}
          id={chatId}
          surface={surface}
          text={text}
          setText={setText}
          files={files}
          setFiles={setFiles}
        />
      </div>
      <ThisChat chatId={chatId} />
    </div>
  )
}

/** A row in "This chat": a job or a hand-off to a teammate agent, where it stands, and its card in the chat. */
type Work = { id: string; title: string; line: string | null; status: TaskStatus; problem: boolean; anchor: string }

const WORK_ICON: Record<TaskStatus, { icon: typeof CircleCheck; className: string }> = {
  running: { icon: LoaderCircle, className: 'animate-spin text-muted-foreground' },
  needs: { icon: CircleDot, className: 'text-primary' },
  done: { icon: CircleCheck, className: 'text-success' },
  stopped: { icon: CircleSlash, className: 'text-muted-foreground' },
}

const jobState = (status: AssistantJob['status']): TaskStatus =>
  status === 'pending' || status === 'running'
    ? 'running'
    : status === 'suspended'
      ? 'needs'
      : status === 'completed'
        ? 'done'
        : 'stopped'

/**
 * What this chat produced, so it's easy to find again: its background jobs and hand-offs (working, waiting on you or
 * done; click to jump to the card) and the files it shared. Wide screens only, and only once there is something to
 * show.
 */
function ThisChat({ chatId }: { chatId: string }) {
  // The same queries the chat uses, so this stays in step with it.
  const { data: jobs = [] } = useQuery({
    queryKey: ['assistant-jobs', chatId],
    queryFn: () => fetchAssistantJobs(chatId),
  })
  const { data: tasks = [] } = useQuery(tasksQuery)
  const { data: saved } = useQuery(assistantChatQuery(chatId))
  const shared = [...(saved?.messages ?? []).flatMap(sharedFiles), ...jobs.flatMap((j) => j.files)]
  const fileList = [...new Map(shared.map((f) => [f.url, f])).values()]
  const work: Work[] = [
    ...jobs.map((j) => {
      const status = jobState(j.status)
      return {
        id: j.id,
        title: j.job,
        line: status === 'needs' ? 'Waiting for your OK' : j.result,
        status,
        problem: j.status === 'failed' || j.status === 'timed_out',
        anchor: j.toolCallId,
      }
    }),
    ...tasks
      .filter((t) => t.kind === 'team' && t.chatId === chatId)
      .map((t) => ({
        id: t.id,
        title: t.title,
        line: t.line,
        status: t.status,
        problem: t.problem,
        anchor: t.toolCallId ?? '',
      })),
  ]
  if (work.length === 0 && fileList.length === 0) return null
  return (
    <aside aria-label="This chat" className="hidden w-72 shrink-0 flex-col border-s xl:flex">
      <div className="flex h-12 shrink-0 items-center border-b px-4 text-xs font-medium text-muted-foreground">
        This chat
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-3">
        {work.length > 0 && (
          <section className="flex flex-col gap-1">
            <h3 className="px-1 text-xs text-muted-foreground">Jobs</h3>
            {work.map((w) => {
              const { icon: Icon, className } = w.problem
                ? { icon: CircleAlert, className: 'text-destructive' }
                : WORK_ICON[w.status]
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => document.getElementById(`job-${w.anchor}`)?.scrollIntoView({ behavior: 'smooth' })}
                  className="flex items-start gap-2 rounded-md px-2 py-1.5 text-start text-[13px] hover:bg-accent"
                >
                  <Icon className={cn('mt-0.5 size-3.5 shrink-0', className)} />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-foreground">{w.title}</span>
                    {w.line && (
                      <span
                        className={cn(
                          'truncate text-xs text-muted-foreground',
                          w.status === 'needs' && 'font-medium text-primary',
                        )}
                      >
                        {w.line}
                      </span>
                    )}
                  </span>
                </button>
              )
            })}
          </section>
        )}
        {fileList.length > 0 && (
          <section className="flex flex-col gap-1.5">
            <h3 className="px-1 text-xs text-muted-foreground">Files</h3>
            {fileList.map((f) => (
              <SharedFile key={f.url} file={f} />
            ))}
          </section>
        )}
      </div>
    </aside>
  )
}
