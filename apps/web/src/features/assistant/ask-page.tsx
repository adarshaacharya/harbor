import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { CircleAlert, CircleCheck, CircleSlash, LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { fetchAssistantChat, fetchAssistantJobs } from '@/lib/api'
import { ChatList, SavedChat, type Surface } from './assistant-sheet'
import { type Attachment, SharedFile, sharedFiles } from './files'

/**
 * "Ask your shop" on its own page (/ask/$chatId): for longer work, with a real address (Back, bookmarks, links from
 * the bell and Telegram open it). Your chats on the left, the chat in the middle, and on wide screens what this chat
 * produced on the right. Smaller goes back to the side panel, on the same chat.
 */
export function AskPage({ chatId, agent }: { chatId: string; agent?: string }) {
  const navigate = useNavigate()
  // The message box outlives a chat switch, like a draft.
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Attachment[]>([])
  const surface: Surface = {
    kind: 'page',
    agent: agent ?? 'assistant',
    show: (id, with_) =>
      void navigate({
        to: '/ask/$chatId',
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

const JOB_ICON = {
  running: LoaderCircle,
  pending: LoaderCircle,
  suspended: LoaderCircle,
  completed: CircleCheck,
  failed: CircleAlert,
  timed_out: CircleAlert,
  cancelled: CircleSlash,
  not_started: CircleSlash,
} as const

/**
 * What this chat produced, so it's easy to find again: its background jobs (click to jump to the card) and the files
 * it shared. Wide screens only, and only once there is something to show.
 */
function ThisChat({ chatId }: { chatId: string }) {
  // The same queries the chat uses, so this stays in step with it.
  const { data: jobs = [] } = useQuery({
    queryKey: ['assistant-jobs', chatId],
    queryFn: () => fetchAssistantJobs(chatId),
  })
  const { data: saved } = useQuery({
    queryKey: ['assistant-chat', chatId],
    queryFn: () => fetchAssistantChat(chatId).catch(() => null),
    gcTime: 0,
  })
  const shared = [...(saved?.messages ?? []).flatMap(sharedFiles), ...jobs.flatMap((j) => j.files)]
  const fileList = [...new Map(shared.map((f) => [f.url, f])).values()]
  if (jobs.length === 0 && fileList.length === 0) return null
  return (
    <aside aria-label="This chat" className="hidden w-72 shrink-0 flex-col border-s xl:flex">
      <div className="flex h-12 shrink-0 items-center border-b px-4 text-xs font-medium text-muted-foreground">
        This chat
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-3">
        {jobs.length > 0 && (
          <section className="flex flex-col gap-1">
            <h3 className="px-1 text-xs text-muted-foreground">Jobs</h3>
            {jobs.map((j) => {
              const Icon = JOB_ICON[j.status] ?? CircleCheck
              const running = j.status === 'running' || j.status === 'pending' || j.status === 'suspended'
              return (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => document.getElementById(`job-${j.toolCallId}`)?.scrollIntoView({ behavior: 'smooth' })}
                  className="flex items-start gap-2 rounded-md px-2 py-1.5 text-start text-[13px] hover:bg-accent"
                >
                  <Icon className={`mt-0.5 size-3.5 shrink-0 text-muted-foreground ${running ? 'animate-spin' : ''}`} />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-foreground">{j.job}</span>
                    {j.result && <span className="truncate text-xs text-muted-foreground">{j.result}</span>}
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
